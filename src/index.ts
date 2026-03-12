import {
  buildAssetHeaders,
  fetchR2Asset,
  getR2AssetKey,
  getR2AssetObject,
  makeR2AssetResponse,
  makeR2AssetResponseFromBytes,
  readR2ObjectBytes,
} from "./r2-asset-helpers";
import {
  buildCompressionCacheKey,
  isDictionaryEligibleAsset,
  parseStableId,
  validateDictionaryId,
} from "./dictionary-negotiation";
import {
  buildDczFrame,
  computeSha256,
  formatDictionaryHash,
} from "./delta-compression";
import { compressWithCDict } from "./zstd-interface";
import {
  createTextResponse,
  makePassthroughResponse,
  setVary,
} from "./http-responses";
import type { Env, ResolvedConfig } from "./types";

export { computeSha256Base64 } from "./delta-compression";

const DEFAULT_ELIGIBLE_PREFIX = "/assets-experimental/";
const DEFAULT_ELIGIBLE_EXTENSIONS = [".js"];
const DEFAULT_COMPRESSION_LEVEL = 9;
const DEFAULT_MAX_COMPRESSION_BYTES = 5 * 1024 * 1024;

const COMPRESSED_RESPONSE_CACHE_TTL_SECONDS = 604800;

function resolveConfig(env: Env): ResolvedConfig {
  const eligiblePrefix = env.DICTIONARY_ELIGIBLE_PREFIX || DEFAULT_ELIGIBLE_PREFIX;
  const eligibleExtensions = env.DICTIONARY_ELIGIBLE_EXTENSIONS
    ? env.DICTIONARY_ELIGIBLE_EXTENSIONS.split(",").map((e) => e.trim())
    : DEFAULT_ELIGIBLE_EXTENSIONS;
  const compressionLevel = env.COMPRESSION_LEVEL
    ? parseInt(env.COMPRESSION_LEVEL, 10)
    : DEFAULT_COMPRESSION_LEVEL;
  const maxCompressionBytes = env.MAX_COMPRESSION_BYTES
    ? parseInt(env.MAX_COMPRESSION_BYTES, 10)
    : DEFAULT_MAX_COMPRESSION_BYTES;

  return { eligiblePrefix, eligibleExtensions, compressionLevel, maxCompressionBytes };
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const config = resolveConfig(env);
    const url = new URL(request.url);
    const pathname = url.pathname;
    const assetKey = getR2AssetKey(pathname);

    const headers = new Headers();
    headers.set("x-delta-worker", "hit");
    headers.set("x-delta-storage", "r2");

    if (request.method !== "GET" && request.method !== "HEAD") {
      return createTextResponse("Method not allowed", 405);
    }

    const isEligibleAsset = isDictionaryEligibleAsset(pathname, config.eligiblePrefix, config.eligibleExtensions);
    const stableId = parseStableId(pathname, config.eligibleExtensions);
    const availableDictionary = request.headers.get("available-dictionary")?.trim() ?? null;
    const dictId = request.headers.get("dictionary-id");
    const validatedDictionaryId = dictId && stableId
      ? validateDictionaryId(dictId, stableId, config.eligiblePrefix, config.eligibleExtensions)
      : null;

    const acceptEncoding = request.headers.get("accept-encoding") ?? "";
    const clientSupportsDcz = acceptEncoding.split(",").some((t) => t.trim().split(";")[0].trim() === "dcz");

    if (!isEligibleAsset || !stableId || !availableDictionary || !dictId || !validatedDictionaryId || !clientSupportsDcz) {
      const assetResponse = await fetchR2Asset(request, env.ASSETS_BUCKET, assetKey);
      return makePassthroughResponse(assetResponse, headers, pathname, stableId);
    }

    if (request.method !== "GET") {
      const assetResponse = await fetchR2Asset(request, env.ASSETS_BUCKET, assetKey);
      return makePassthroughResponse(assetResponse, headers, pathname, stableId);
    }

    const compressionCache = caches.default;
    const compressionCacheKey = buildCompressionCacheKey(url, availableDictionary);
    const cachedResponse = await compressionCache.match(compressionCacheKey);

    if (cachedResponse) {
      const response = new Response(cachedResponse.body, cachedResponse);
      response.headers.set("x-delta-cache", "hit");
      return response;
    }

    headers.set("x-delta-cache", "miss");

    // Everything below this point can fail — compression errors must never
    // return a 500. If anything goes wrong, fall back to the uncompressed asset.
    try {
      const { dictionaryKey } = validatedDictionaryId;

      const [assetObject, dictionaryObject] = await Promise.all([
        getR2AssetObject(env.ASSETS_BUCKET, assetKey),
        getR2AssetObject(env.ASSETS_BUCKET, dictionaryKey),
      ]);

      if (!assetObject) {
        return createTextResponse("Not found", 404);
      }

      if (!dictionaryObject) {
        // Stream the asset directly from R2 — no need to buffer into memory.
        const fallbackAssetResponse = makeR2AssetResponse(request, assetObject);
        headers.set("x-delta-passthrough-reason", "dictionary-not-found");
        return makePassthroughResponse(fallbackAssetResponse, headers, pathname, stableId);
      }

      if (assetObject.size > config.maxCompressionBytes || dictionaryObject.size > config.maxCompressionBytes) {
        // Stream the asset directly from R2 — no need to buffer into memory.
        // Cancel the dictionary body stream since we won't use it.
        dictionaryObject.body?.cancel();
        const fallbackAssetResponse = makeR2AssetResponse(request, assetObject);
        headers.set("x-delta-passthrough-reason", "exceeds-size-limit");
        return makePassthroughResponse(fallbackAssetResponse, headers, pathname, stableId);
      }

      const [assetU8, dictU8] = await Promise.all([
        readR2ObjectBytes(assetObject),
        readR2ObjectBytes(dictionaryObject),
      ]);

      const dictionaryHash = await computeSha256(dictU8);
      const computedDictionaryHash = formatDictionaryHash(dictionaryHash);

      if (computedDictionaryHash !== availableDictionary) {
        const fallbackAssetResponse = makeR2AssetResponseFromBytes(assetU8, assetObject);
        headers.set("x-delta-passthrough-reason", "hash-mismatch");
        return makePassthroughResponse(fallbackAssetResponse, headers, pathname, stableId);
      }

      const compressedPayload = await compressWithCDict(assetU8, dictU8, config.compressionLevel);
      const dczBody = buildDczFrame(dictionaryHash, compressedPayload);

      const responseHeaders = buildAssetHeaders(assetObject);
      for (const [key, value] of headers.entries()) {
        responseHeaders.set(key, value);
      }

      responseHeaders.set("content-encoding", "dcz");
      responseHeaders.set("content-length", String(dczBody.byteLength));
      responseHeaders.set("x-delta-original-size", String(assetU8.byteLength));
      responseHeaders.set("x-delta-response-size", String(dczBody.byteLength));
      responseHeaders.set(
        "cache-control",
        `public, max-age=31536000, immutable, no-transform, s-maxage=${COMPRESSED_RESPONSE_CACHE_TTL_SECONDS}`,
      );
      responseHeaders.delete("etag");
      responseHeaders.set("etag", `W/"dcz-${computedDictionaryHash}-${dczBody.byteLength}"`);
      setVary(responseHeaders, "Accept-Encoding");
      setVary(responseHeaders, "Available-Dictionary");

      const response = new Response(dczBody as unknown as BodyInit, {
        status: 200,
        headers: responseHeaders,
      });

      ctx.waitUntil(compressionCache.put(compressionCacheKey, response.clone()));
      return response;
    } catch (error) {
      // Compression failed — fall back to the uncompressed asset rather than
      // returning a 500. The user gets correct content; they just don't get
      // the delta compression benefit on this request.
      console.error("Delta compression failed:", error);
      const assetResponse = await fetchR2Asset(request, env.ASSETS_BUCKET, assetKey);
      headers.set("x-delta-passthrough-reason", "compression-error");
      return makePassthroughResponse(assetResponse, headers, pathname, stableId);
    }
  },
} satisfies ExportedHandler<Env>;

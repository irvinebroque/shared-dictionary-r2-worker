import type { ValidatedDictionaryId } from "./types";

const COMPRESSION_CACHE_KEY_PREFIX = "/__delta_cache";

export function parseStableId(pathname: string, eligibleExtensions: string[]): string | null {
  const extPattern = eligibleExtensions.map((e) => escapeRegExp(e)).join("|");
  const re = new RegExp(`\\/([^/]+)-[A-Za-z0-9_-]{8,}(?:${extPattern})$`);
  const match = pathname.match(re);
  return match && match[1] ? match[1] : null;
}

export function isDictionaryEligibleAsset(
  pathname: string,
  eligiblePrefix: string,
  eligibleExtensions: string[],
): boolean {
  return (
    pathname.startsWith(eligiblePrefix) &&
    eligibleExtensions.some((ext) => pathname.endsWith(ext))
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateDictionaryId(
  value: string,
  stableId: string,
  eligiblePrefix: string,
  eligibleExtensions: string[],
): ValidatedDictionaryId | null {
  let pathname = value.trim();

  if (
    (pathname.startsWith('"') && pathname.endsWith('"')) ||
    (pathname.startsWith("'") && pathname.endsWith("'"))
  ) {
    pathname = pathname.slice(1, -1);
  }

  if (!pathname.startsWith("/")) {
    return null;
  }

  if (pathname.includes("?") || pathname.includes("#") || pathname.includes("\\")) {
    return null;
  }

  const pathSegments = pathname.split("/").filter(Boolean);
  if (pathSegments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }

  if (!pathname.startsWith(eligiblePrefix)) {
    return null;
  }

  const extPattern = eligibleExtensions.map((e) => escapeRegExp(e)).join("|");
  const expectedPattern = new RegExp(
    `^${escapeRegExp(eligiblePrefix)}${escapeRegExp(stableId)}-[A-Za-z0-9_-]{8,}(?:${extPattern})$`,
  );
  if (!expectedPattern.test(pathname)) {
    return null;
  }

  return {
    pathname,
    dictionaryKey: pathname.replace(/^\/+/, ""),
  };
}

export function buildUseAsDictionaryHeader(pathname: string, stableId: string | null): string | null {
  if (!stableId) {
    return null;
  }

  const lastSlash = pathname.lastIndexOf("/");
  const directory = lastSlash === -1 ? "/" : pathname.slice(0, lastSlash + 1);
  const ext = pathname.slice(pathname.lastIndexOf("."));
  const matchDest = ext === ".css" ? "style" : "script";
  return `match="${directory}${stableId}-*${ext}", id="${pathname}", match-dest=("${matchDest}")`;
}

export function buildCompressionCacheKey(url: URL, availableDictionary: string): Request {
  // Only use pathname + dictionary hash. Query params don't affect R2 content
  // (getR2AssetKey derives the key from pathname only), so including them would
  // let an attacker fragment the cache with arbitrary ?junk= values.
  const cacheUrl = new URL(`${COMPRESSION_CACHE_KEY_PREFIX}${url.pathname}`, url.origin);
  cacheUrl.searchParams.set("ad", availableDictionary);

  return new Request(cacheUrl.toString(), { method: "GET" });
}

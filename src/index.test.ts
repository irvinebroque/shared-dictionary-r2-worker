import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeSha256Base64 } from "./delta-compression";
import type { Env } from "./types";

// Mock the zstd WASM module — it cannot load in Node/Vitest.
// Return a fake "compressed" payload so we can verify the dcz framing.
vi.mock("./zstd-interface", () => ({
  compressWithCDict: async (bytes: Uint8Array, _dict: Uint8Array, _level: number) => {
    // Return a deterministic "compressed" result: just the first 4 bytes + a marker
    const marker = new Uint8Array([0xDE, 0xAD]);
    const result = new Uint8Array(bytes.length + marker.length);
    result.set(bytes);
    result.set(marker, bytes.length);
    return result;
  },
}));

// ---------------------------------------------------------------------------
// Mock R2 bucket
// ---------------------------------------------------------------------------
function makeR2Object(key: string, bytes: Uint8Array): R2ObjectBody {
  return {
    key,
    size: bytes.byteLength,
    etag: `"${key}-etag"`,
    httpEtag: `"${key}-etag"`,
    writeHttpMetadata: (headers: Headers) => {
      headers.set("content-type", "application/javascript; charset=utf-8");
    },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    text: async () => new TextDecoder().decode(bytes),
  };
}

function makeMockBucket(objects: Record<string, Uint8Array>): R2Bucket {
  return {
    get: async (key: string) => {
      const bytes = objects[key];
      return bytes ? makeR2Object(key, bytes) : null;
    },
  };
}

// ---------------------------------------------------------------------------
// Mock Cache API
// ---------------------------------------------------------------------------
function makeMockCache(): Cache {
  const store = new Map<string, Response>();
  return {
    match: async (req: RequestInfo) => {
      const url = typeof req === "string" ? req : (req as Request).url;
      const cached = store.get(url);
      return cached ? cached.clone() : undefined;
    },
    put: async (req: RequestInfo, response: Response) => {
      const url = typeof req === "string" ? req : (req as Request).url;
      store.set(url, response.clone());
    },
    delete: async () => false,
  } as unknown as Cache;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const encoder = new TextEncoder();

function makeEnv(objects: Record<string, Uint8Array>, overrides: Partial<Env> = {}): Env {
  return {
    ASSETS_BUCKET: makeMockBucket(objects),
    ...overrides,
  };
}

function makeCtx(): ExecutionContext {
  const promises: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => { promises.push(p); },
    passThroughOnException: () => {},
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("Worker integration", () => {
  let mockCache: Cache;

  beforeEach(() => {
    mockCache = makeMockCache();
    // @ts-expect-error - mock global caches
    globalThis.caches = { default: mockCache };
  });

  it("returns 405 for POST requests", async () => {
    const handler = (await import("./index")).default;
    const request = new Request("https://example.com/assets-experimental/app-abc12345.js", {
      method: "POST",
    });
    const response = await handler.fetch(request, makeEnv({}), makeCtx());
    expect(response.status).toBe(405);
  });

  it("serves full asset from R2 with Use-As-Dictionary header for eligible path", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("console.log('hello');");
    const env = makeEnv({
      "assets-experimental/app-abc12345.js": assetBytes,
    });

    const request = new Request("https://example.com/assets-experimental/app-abc12345.js");
    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("x-delta-passthrough")).toBe("true");
    expect(response.headers.get("use-as-dictionary")).toContain("match=");
    expect(response.headers.get("x-delta-worker")).toBe("hit");
  });

  it("returns 404 when the asset does not exist in R2", async () => {
    const handler = (await import("./index")).default;
    const env = makeEnv({});

    const request = new Request("https://example.com/assets-experimental/missing-abc12345.js");
    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(404);
  });

  it("falls back to passthrough when dictionary is missing from R2", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("new version content");
    const dictBytes = encoder.encode("old version content");
    const dictHash = await computeSha256Base64(dictBytes);

    const env = makeEnv({
      "assets-experimental/app-newHash1.js": assetBytes,
      // Note: the dictionary file is NOT in R2
    });

    const request = new Request("https://example.com/assets-experimental/app-newHash1.js", {
      headers: {
        "available-dictionary": dictHash,
        "dictionary-id": '"/assets-experimental/app-oldHash1.js"',
        "accept-encoding": "gzip, br, dcz",
      },
    });

    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("x-delta-passthrough")).toBe("true");
    expect(response.headers.get("x-delta-passthrough-reason")).toBe("dictionary-not-found");
  });

  it("falls back to passthrough when dictionary hash does not match", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("new version content");
    const dictBytes = encoder.encode("old version content");

    const env = makeEnv({
      "assets-experimental/app-newHash1.js": assetBytes,
      "assets-experimental/app-oldHash1.js": dictBytes,
    });

    const request = new Request("https://example.com/assets-experimental/app-newHash1.js", {
      headers: {
        "available-dictionary": ":AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=:",
        "dictionary-id": '"/assets-experimental/app-oldHash1.js"',
        "accept-encoding": "gzip, br, dcz",
      },
    });

    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("x-delta-passthrough")).toBe("true");
    expect(response.headers.get("x-delta-passthrough-reason")).toBe("hash-mismatch");
  });

  it("serves passthrough when client does not advertise dcz", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("content");

    const env = makeEnv({
      "assets-experimental/app-abc12345.js": assetBytes,
    });

    const request = new Request("https://example.com/assets-experimental/app-abc12345.js", {
      headers: {
        "available-dictionary": ":somehash:",
        "dictionary-id": '"/assets-experimental/app-old12345.js"',
        "accept-encoding": "gzip, br",
      },
    });

    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("x-delta-passthrough")).toBe("true");
  });

  it("respects custom DICTIONARY_ELIGIBLE_PREFIX", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("content");

    const env = makeEnv(
      { "static/js/app-abc12345.js": assetBytes },
      { DICTIONARY_ELIGIBLE_PREFIX: "/static/js/" },
    );

    const request = new Request("https://example.com/static/js/app-abc12345.js");
    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("use-as-dictionary")).toContain("match=");
  });

  it("respects custom DICTIONARY_ELIGIBLE_EXTENSIONS", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("body { color: red; }");

    const env = makeEnv(
      { "assets-experimental/theme-abc12345.css": assetBytes },
      { DICTIONARY_ELIGIBLE_EXTENSIONS: ".js,.css" },
    );

    const request = new Request("https://example.com/assets-experimental/theme-abc12345.css");
    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("use-as-dictionary")).toContain('match-dest=("style")');
  });

  it("returns dcz-compressed response when all negotiation succeeds", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("new version of the bundle");
    const dictBytes = encoder.encode("old version of the bundle");
    const dictHash = await computeSha256Base64(dictBytes);

    const env = makeEnv({
      "assets-experimental/app-newHash1.js": assetBytes,
      "assets-experimental/app-oldHash1.js": dictBytes,
    });

    const request = new Request("https://example.com/assets-experimental/app-newHash1.js", {
      headers: {
        "available-dictionary": dictHash,
        "dictionary-id": '"/assets-experimental/app-oldHash1.js"',
        "accept-encoding": "gzip, br, dcz",
      },
    });

    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-encoding")).toBe("dcz");
    expect(response.headers.get("x-delta-cache")).toBe("miss");
    expect(response.headers.get("x-delta-original-size")).toBe(String(assetBytes.byteLength));
    expect(response.headers.get("x-delta-passthrough")).toBeNull();
    expect(response.headers.get("vary")).toContain("Accept-Encoding");
    expect(response.headers.get("vary")).toContain("Available-Dictionary");

    // Verify dcz frame structure: 8-byte magic + 32-byte hash + payload
    const body = new Uint8Array(await response.arrayBuffer());
    expect(body.length).toBeGreaterThan(40);
    // DCZ magic bytes
    expect(body.slice(0, 8)).toEqual(new Uint8Array([0x5e, 0x2a, 0x4d, 0x18, 0x20, 0x00, 0x00, 0x00]));
  });

  it("returns cached dcz response on second request", async () => {
    const handler = (await import("./index")).default;
    const assetBytes = encoder.encode("new version");
    const dictBytes = encoder.encode("old version");
    const dictHash = await computeSha256Base64(dictBytes);

    const env = makeEnv({
      "assets-experimental/app-newHash1.js": assetBytes,
      "assets-experimental/app-oldHash1.js": dictBytes,
    });

    const makeRequest = () =>
      new Request("https://example.com/assets-experimental/app-newHash1.js", {
        headers: {
          "available-dictionary": dictHash,
          "dictionary-id": '"/assets-experimental/app-oldHash1.js"',
          "accept-encoding": "gzip, br, dcz",
        },
      });

    const ctx = makeCtx();

    // First request — cache miss, triggers compression
    const first = await handler.fetch(makeRequest(), env, ctx);
    expect(first.headers.get("x-delta-cache")).toBe("miss");
    expect(first.headers.get("content-encoding")).toBe("dcz");

    // Let waitUntil cache write complete
    await Promise.resolve();

    // Second request — should hit variant cache
    const second = await handler.fetch(makeRequest(), env, ctx);
    expect(second.headers.get("x-delta-cache")).toBe("hit");
  });

  it("falls back to passthrough on size limit", async () => {
    const handler = (await import("./index")).default;
    const bigAsset = new Uint8Array(100).fill(0x41); // "small" asset
    const dictBytes = new Uint8Array(100).fill(0x42);
    const dictHash = await computeSha256Base64(dictBytes);

    const env = makeEnv(
      {
        "assets-experimental/app-newHash1.js": bigAsset,
        "assets-experimental/app-oldHash1.js": dictBytes,
      },
      { MAX_COMPRESSION_BYTES: "50" }, // limit to 50 bytes
    );

    const request = new Request("https://example.com/assets-experimental/app-newHash1.js", {
      headers: {
        "available-dictionary": dictHash,
        "dictionary-id": '"/assets-experimental/app-oldHash1.js"',
        "accept-encoding": "gzip, br, dcz",
      },
    });

    const response = await handler.fetch(request, env, makeCtx());

    expect(response.status).toBe(200);
    expect(response.headers.get("x-delta-passthrough")).toBe("true");
    expect(response.headers.get("x-delta-passthrough-reason")).toBe("exceeds-size-limit");
  });
});

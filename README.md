# Shared Dictionary Compression with R2 and Workers

Ship [shared dictionary compression](https://developer.chrome.com/blog/shared-dictionary-compression) today on Cloudflare Workers, without waiting for native edge support.

When you deploy two versions of the same JavaScript bundle, the browser already has the old version cached. This Worker uses the old version as a zstd dictionary to compress the new version, cutting transfer size by **~99%** for typical asset updates.

## How it works

```mermaid
flowchart TD
    A["Browser requests<br/>/assets-experimental/dashboard-v2.js"] --> B{"Headers include<br/>Available-Dictionary<br/>+ Dictionary-ID?"}

    B -- No --> C["Serve full asset from R2<br/>+ set Use-As-Dictionary header"]
    C --> D["Browser caches asset<br/>and registers it as a dictionary"]

    B -- Yes --> E["Check variant cache<br/>(caches.default)"]
    E -- Hit --> F["Return cached dcz response"]

    E -- Miss --> G["Fetch new asset + old asset<br/>from R2 in parallel"]
    G --> H{"SHA-256 of old asset<br/>matches Available-Dictionary?"}

    H -- No --> I["Fall back to full asset"]
    H -- Yes --> J["Compress new asset<br/>with old asset as zstd dictionary"]
    J --> K["Build RFC 9842 dcz frame<br/>(magic bytes + hash + payload)"]
    K --> L["Return dcz response +<br/>cache variant for next request"]

    style A fill:#f0f0f0,stroke:#333
    style F fill:#d4edda,stroke:#333
    style L fill:#d4edda,stroke:#333
    style I fill:#fff3cd,stroke:#333
```

### Request flow

1. **First visit (Release 1)** — The browser requests a fingerprinted JS file. The Worker serves it from R2 and adds a `Use-As-Dictionary` header that tells the browser: "cache this file and use it as a compression dictionary for future versions matching the same filename pattern."

2. **Second visit (Release 2)** — The browser requests the updated JS file and includes two headers:
   - `Available-Dictionary` — the SHA-256 hash of the old file it has cached
   - `Dictionary-ID` — the path of the old file

3. **Negotiation** — The Worker validates that:
   - The requested path matches the configured prefix and file extension
   - A stable ID can be parsed from the filename (e.g., `dashboard` from `dashboard-abc123.js`, or `my-component` from `my-component-abc123.js`)
   - The `Dictionary-ID` path belongs to the same asset family
   - The SHA-256 hash of the old file in R2 matches `Available-Dictionary`

4. **Compression** — The Worker fetches both the new and old assets from R2 in parallel, compresses the new asset using the old asset as a zstd dictionary, wraps the result in an [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842) `dcz` frame (8-byte magic + 32-byte hash + compressed payload), and returns it with `Content-Encoding: dcz`.

5. **Variant caching** — The compressed response is stored in `caches.default` under a synthetic key that includes both the asset URL and the dictionary hash. The next request with the same dictionary skips compression entirely and returns the cached variant.

### Architecture

```mermaid
graph LR
    subgraph Browser
        B1[Request with<br/>Available-Dictionary]
    end

    subgraph Cloudflare Worker
        W0[index.ts<br/>Entry point + handler]
        W5[dictionary-negotiation.ts<br/>Header validation + cache keys]
        W6[delta-compression.ts<br/>SHA-256 + dcz framing]
        W2[r2-asset-helpers.ts<br/>R2 read + response]
        W3[zstd-interface.ts<br/>WASM zstd compression]
        W7[http-responses.ts<br/>Response builders]
    end

    subgraph Storage
        R2[(R2 Bucket)]
        Cache[(Cache API<br/>caches.default)]
    end

    B1 --> W0
    W0 --> W5
    W0 --> W6
    W0 --> W7
    W0 --> Cache
    W0 --> W2
    W2 --> R2
    W0 --> W3
    W0 --> B1
```

| Component | File | Role |
|-----------|------|------|
| Entry point + handler | `src/index.ts` | Orchestrates the full flow: config resolution, header parsing, cache lookup, R2 reads, compression, variant caching |
| Dictionary negotiation | `src/dictionary-negotiation.ts` | Validates `Available-Dictionary` and `Dictionary-ID`, checks eligible paths, builds cache keys and `Use-As-Dictionary` headers |
| Delta compression | `src/delta-compression.ts` | SHA-256 hashing, base64 encoding, dcz frame construction |
| HTTP responses | `src/http-responses.ts` | Builds passthrough and debug responses, sets `Vary` headers |
| Types | `src/types.ts` | Shared type definitions (`Env`, `ValidatedDictionaryId`, `ResolvedConfig`) |
| R2 helpers | `src/r2-asset-helpers.ts` | Maps URL paths to R2 keys, reads objects, builds responses with correct `Content-Type` and `Cache-Control` |
| Zstd wrapper | `src/zstd-interface.ts` | Loads `zstd.wasm` once per isolate, exposes `compressWithCDict()` for dictionary compression |
| Fixture builder | `scripts/build-fixtures.ts` | Generates two large JS bundles that differ slightly, plus HTML pages for the demo |
| Uploader | `scripts/upload-fixtures.ts` | Seeds the R2 bucket with sample assets via `wrangler r2 object put` |

### Cache key design

The variant cache key is a synthetic URL:

```
/__delta_cache/assets-experimental/dashboard-3de76ae3.js?ad=:YzLYLp0m2/...=:
```

This gives you:
- One cache namespace (`/__delta_cache`) for all compressed variants
- One entry per asset URL
- One compressed variant per dictionary hash (the `ad` query parameter)

If a browser sends a different dictionary hash, the Worker computes and caches a separate variant.

### Passthrough cases

The Worker serves the full uncompressed asset when any of these are true:

- The path does not match the configured prefix or file extensions
- No stable ID can be parsed from the filename
- The browser did not send `Available-Dictionary` or `Dictionary-ID`
- The `Dictionary-ID` does not match the expected asset family
- The SHA-256 hash of the dictionary in R2 does not match `Available-Dictionary`
- The dictionary object does not exist in R2
- Either file exceeds the configured size limit
- Compression fails (graceful fallback — never returns a 500)

In all passthrough cases, the response still includes `Use-As-Dictionary` so the browser can register the current asset for future delta requests. The `x-delta-passthrough-reason` header explains why compression was skipped.

### Workers-specific details

**WASM instantiation** — Workers does not allow `WebAssembly.instantiate()` from raw bytes. `src/zstd-interface.ts` imports the precompiled `zstd.wasm` module at bundle time and uses `new WebAssembly.Instance(module, imports)` directly.

## Configuration

All settings are configurable via environment variables in `wrangler.jsonc`:

| Variable | Default | Description |
|----------|---------|-------------|
| `DICTIONARY_ELIGIBLE_PREFIX` | `/assets-experimental/` | URL path prefix for dictionary-eligible assets |
| `DICTIONARY_ELIGIBLE_EXTENSIONS` | `.js` | Comma-separated file extensions (e.g., `.js,.css`) |
| `COMPRESSION_LEVEL` | `9` | Zstd compression level (1-22) |
| `MAX_COMPRESSION_BYTES` | `5242880` | Maximum file size in bytes for compression (5 MiB) |

Example `wrangler.jsonc` for a production deployment:

```jsonc
{
  "vars": {
    "DICTIONARY_ELIGIBLE_PREFIX": "/static/",
    "DICTIONARY_ELIGIBLE_EXTENSIONS": ".js,.css",
    "COMPRESSION_LEVEL": "12",
    "MAX_COMPRESSION_BYTES": "10485760"
  }
}
```

## Quick start

### Local

```sh
npm install
npm run build:fixtures
npm run seed:local
npm run dev
```

Open `http://127.0.0.1:8787/`

### Remote

```sh
npx wrangler r2 bucket create compression-demo
npm run build:fixtures
npm run seed -- compression-demo --remote
npm run deploy
```

## Demo walkthrough

The generated sample data produces two ~1 MB JavaScript bundles that differ by a small amount of text — simulating a typical release update.

| Path | Description |
|------|-------------|
| `/` | Home page with links to both releases |
| `/releases/v1/` | Loads the v1 bundle and advertises it as a dictionary |
| `/releases/v2/` | Loads the v2 bundle and shows compression stats |
| `/assets-experimental/dashboard-*.js` | The fingerprinted JS bundles |

**Steps:**

1. Open `/releases/v1/`. The Worker serves the v1 JS bundle from R2 and adds `Use-As-Dictionary`.
2. Open `/releases/v2/`. The page sends `Available-Dictionary` and `Dictionary-ID` when requesting the v2 bundle. The Worker compresses it and returns `Content-Encoding: dcz`.
3. Reload `/releases/v2/`. The Worker returns the cached variant with `x-delta-cache: hit`.

## Manual verification with curl

Request the v1 asset and check the dictionary advertisement:

```sh
curl -I http://127.0.0.1:8787/assets-experimental/dashboard-6332d82e.js
```

Then request the v2 asset with the v1 dictionary:

```sh
curl -i \
  -H 'Available-Dictionary: :YzLYLp0m2/PpUfixxNqA3JHoxw7ehRcCx79J9FdT6es=:' \
  -H 'Dictionary-ID: "/assets-experimental/dashboard-6332d82e.js"' \
  http://127.0.0.1:8787/assets-experimental/dashboard-3de76ae3.js
```

First request returns:

```
Content-Encoding: dcz
x-delta-cache: miss
x-delta-storage: r2
```

Second identical request returns:

```
Content-Encoding: dcz
x-delta-cache: hit
```

## Response headers

| Header | Value | When |
|--------|-------|------|
| `Use-As-Dictionary` | `match=".../*.js", id="...", match-dest=("script")` | Every eligible asset response |
| `Content-Encoding` | `dcz` | Dictionary-compressed responses |
| `x-delta-cache` | `hit` or `miss` | Dictionary-compressed responses |
| `x-delta-passthrough` | `true` | Full asset responses (no compression) |
| `x-delta-passthrough-reason` | e.g., `hash-mismatch`, `dictionary-not-found`, `exceeds-size-limit`, `compression-error` | Passthrough responses where compression was attempted but skipped |
| `x-delta-worker` | `hit` | All responses |
| `x-delta-storage` | `r2` | All responses |
| `x-delta-original-size` | Bytes | Compressed responses |
| `x-delta-response-size` | Bytes | Compressed responses |

## Project structure

```
├── src/
│   ├── index.ts                  # Entry point + request handler
│   ├── dictionary-negotiation.ts # Header validation, eligible-path checks, cache key builder
│   ├── delta-compression.ts      # SHA-256, base64, dcz frame construction
│   ├── http-responses.ts         # Passthrough and debug response builders, Vary helpers
│   ├── types.ts                  # Shared type definitions (Env, ValidatedDictionaryId, ResolvedConfig)
│   ├── r2-asset-helpers.ts       # R2 object reads, content-type guessing, response builders
│   ├── zstd-interface.ts         # WASM zstd dictionary compression
│   ├── cloudflare.d.ts           # Type declarations for Workers runtime APIs
│   ├── wasm-module.d.ts          # Type declaration for .wasm imports
│   ├── dictionary-negotiation.test.ts # Unit tests for negotiation logic
│   ├── delta-compression.test.ts # Unit tests for SHA-256 and dcz framing
│   └── index.test.ts             # Integration tests for the full request pipeline
├── scripts/
│   ├── build-fixtures.ts         # Generates sample HTML, CSS, and JS assets
│   └── upload-fixtures.ts        # Seeds R2 bucket via wrangler CLI
├── sample-assets/                # Generated demo files (HTML pages, JS bundles, manifest)
├── wrangler.jsonc                # Worker config (R2 binding, environment variables)
└── package.json
```

## Testing

```sh
npm test        # Run all tests
npm run typecheck  # Type-check without emitting
```

The test suite covers:
- **Dictionary negotiation** — path validation, stable ID parsing, cache key construction, `Use-As-Dictionary` header building
- **Delta compression** — SHA-256 hashing, base64 encoding, dcz frame structure (magic bytes, hash placement, payload)
- **Full request pipeline** — passthrough cases, dcz compression, variant caching, graceful error fallback, configurable env vars

## Production notes

If you adapt this for production, consider:

- The [RFC 9842 Section 9.3.3](https://www.rfc-editor.org/rfc/rfc9842#section-9.3.3) cross-origin safety checks if you serve cross-origin script or style requests
- Rate limiting on uncached compression paths — zstd dictionary compression is CPU-intensive
- Both the asset and dictionary are fully buffered into memory before compression. At the default 5 MiB limit, peak memory usage is ~10 MiB per request

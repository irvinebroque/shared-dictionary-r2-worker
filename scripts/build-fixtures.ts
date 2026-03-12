import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const OUTPUT_DIR = resolve(ROOT, "sample-assets");
const RELEASE_DIR = resolve(OUTPUT_DIR, "releases");
const ASSET_DIR = resolve(OUTPUT_DIR, "assets");
const EXPERIMENTAL_DIR = resolve(OUTPUT_DIR, "assets-experimental");
const STABLE_ID = "dashboard";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function formatDictionaryHash(value: string): string {
  const digest = createHash("sha256").update(value).digest("base64");
  return `:${digest}:`;
}

function hashFilename(source: string): string {
  return sha256Hex(source).slice(0, 8);
}

function buildDataset(version: "v1" | "v2"): string {
  const markets = ["Austin", "Chicago", "Denver", "Seattle", "Boston", "Atlanta", "Miami", "Portland"];
  const channels = ["Storefront", "Mobile", "Wholesale", "Partner"];
  const lines: string[] = [];

  for (let index = 0; index < 2200; index += 1) {
    const market = markets[index % markets.length];
    const channel = channels[index % channels.length];
    const openOrders = 120 + (index % 34);
    const avgBasketUsd = 48 + (index % 19);
    const returnRate = version === "v1" ? 1.8 : 1.7;
    const note =
      version === "v1"
        ? "Delivery window confirmed for weekend pickup."
        : index % 37 === 0
          ? "Delivery window updated after stock landed this morning."
          : "Delivery window confirmed for weekend pickup.";

    lines.push(`
  {
    id: ${10000 + index},
    market: "${market}",
    channel: "${channel}",
    openOrders: ${openOrders},
    avgBasketUsd: ${avgBasketUsd},
    returnRate: ${returnRate},
    note: "${note}",
    summary: "Customers expect saved carts, clear delivery dates, and a checkout flow that stays short on every screen.",
    details: "This row keeps the bundle large and repetitive while still looking like ordinary storefront data. Most text stays the same between releases and only a small amount changes."
  }`);
  }

  return `[${lines.join(",\n")}
]`;
}

function buildBundle(version: "v1" | "v2"): string {
  const dataset = buildDataset(version);

  return `const rows = ${dataset};

function render() {
  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = '';
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', render, { once: true });
} else {
  render();
}
`;
}

function buildStyles(): string {
  return `
body {
  margin: 24px;
  font-family: serif;
  line-height: 1.5;
  background: white;
  color: black;
}

main {
  max-width: 720px;
}

nav {
  margin-bottom: 16px;
}

section {
  margin-bottom: 16px;
}

h1,
h2,
h3 {
  margin: 0 0 12px;
}

p,
ul,
ol,
dl {
  margin: 0 0 16px;
}

dt {
  font-weight: 600;
}

dd {
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}

a {
  color: inherit;
}

code {
  font-family: monospace;
}

.facts {
  display: block;
}

.fact {
  margin-bottom: 8px;
}
`;
}

function buildReleaseHtml({
  version,
  scriptName,
  assetPath,
  assetSizeBytes,
  expectedDictionaryId,
  dictionaryHash,
  peerPage,
}: {
  version: "v1" | "v2";
  scriptName: string;
  assetPath: string;
  assetSizeBytes: number;
  expectedDictionaryId: string;
  dictionaryHash: string;
  peerPage: string;
}): string {
  const title = version === "v1" ? "Release 1" : "Release 2";
  const intro =
    version === "v1"
      ? "Open this page first."
      : "Open this page after Release 1.";
  const nextStep =
    version === "v1"
      ? "After this page loads, open Release 2 so a supporting browser can reuse this asset as a dictionary."
      : "If the browser sends shared-dictionary headers for this asset, the Worker should compress it, then cache the result for the next matching request.";
  const compressionImpactSection = version === "v2"
    ? `<h2>Compression impact</h2>
      <dl class="facts">
        <div class="fact"><dt>Full asset size</dt><dd id="full-asset-size">${assetSizeBytes.toLocaleString()} bytes</dd></div>
        <div class="fact"><dt>Delta response size</dt><dd id="delta-response-size">Loading...</dd></div>
        <div class="fact"><dt>Bytes saved</dt><dd id="bytes-saved">Loading...</dd></div>
        <div class="fact"><dt>Reduction</dt><dd id="reduction-percent">Loading...</dd></div>
        <div class="fact"><dt>Encoding</dt><dd id="delta-encoding">Loading...</dd></div>
        <div class="fact"><dt>Cache result</dt><dd id="delta-cache-result">Loading...</dd></div>
      </dl>`
    : "";
  const compressionImpactScript = version === "v2"
    ? `<script>
      (async () => {
        const fullBytes = ${assetSizeBytes};
        const url = new URL(${JSON.stringify(assetPath)}, window.location.origin);
        url.searchParams.set("demo_page_request", "1");

        try {
          const response = await fetch(url.toString(), {
            headers: {
              "Available-Dictionary": ${JSON.stringify(dictionaryHash)},
              "Dictionary-ID": ${JSON.stringify(`"${expectedDictionaryId}"`)},
            },
          });

          const deltaHeader = response.headers.get("x-delta-response-size") || response.headers.get("content-length");
          const deltaBytes = deltaHeader ? Number(deltaHeader) : null;
          const bytesSaved = deltaBytes === null ? null : fullBytes - deltaBytes;
          const reductionPercent = deltaBytes === null || fullBytes === 0
            ? null
            : ((bytesSaved / fullBytes) * 100).toFixed(2);

          document.getElementById("delta-response-size").textContent = deltaBytes === null
            ? "Unavailable"
            : deltaBytes.toLocaleString() + " bytes";
          document.getElementById("bytes-saved").textContent = bytesSaved === null
            ? "Unavailable"
            : bytesSaved.toLocaleString() + " bytes";
          document.getElementById("reduction-percent").textContent = reductionPercent === null
            ? "Unavailable"
            : reductionPercent + "% smaller";
          document.getElementById("delta-encoding").textContent = response.headers.get("content-encoding") || "none";
          document.getElementById("delta-cache-result").textContent = response.headers.get("x-delta-cache") || "none";
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          document.getElementById("delta-response-size").textContent = "Error";
          document.getElementById("bytes-saved").textContent = "Error";
          document.getElementById("reduction-percent").textContent = message;
          document.getElementById("delta-encoding").textContent = "Error";
          document.getElementById("delta-cache-result").textContent = "Error";
        }
      })();
    </script>`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <link rel="stylesheet" href="/assets/site.css">
  </head>
  <body>
    <main>
      <nav>
        <a href="/">Home</a>
        <a href="${peerPage}">Open the other release</a>
      </nav>
      <h1>${title}</h1>
      <p>${intro}</p>
      <p>${nextStep}</p>
      <h2>Request details</h2>
      <dl class="facts">
        <div class="fact"><dt>Loaded asset</dt><dd><code>${assetPath}</code></dd></div>
        <div class="fact"><dt>Dictionary ID</dt><dd><code>${expectedDictionaryId}</code></dd></div>
        <div class="fact"><dt>Dictionary hash</dt><dd><code>${dictionaryHash}</code></dd></div>
      </dl>
      ${compressionImpactSection}
      <div id="app"></div>
    </main>
    ${compressionImpactScript}
    <script src="/assets-experimental/${scriptName}"></script>
  </body>
</html>
`;
}

function buildIndexHtml(manifest: DemoManifest): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Shared dictionary R2 Worker</title>
    <link rel="stylesheet" href="/assets/site.css">
  </head>
  <body>
    <main>
      <nav>
        <a href="${manifest.releases.v1.page}">Open Release 1</a>
        <a href="${manifest.releases.v2.page}">Open Release 2</a>
      </nav>
      <h1>Shared dictionary compression</h1>
      <p>This demo keeps two similar JavaScript bundles in R2. Release 2 shows the byte savings from dictionary compression.</p>
      <h2>What to do</h2>
      <ol>
        <li>Open <a href="${manifest.releases.v1.page}">Release 1</a>. It loads <code>${manifest.releases.v1.asset}</code> and advertises that asset with <code>Use-As-Dictionary</code>.</li>
        <li>Open <a href="${manifest.releases.v2.page}">Release 2</a>. A supporting browser can request <code>${manifest.releases.v2.asset}</code> with <code>Available-Dictionary</code> and <code>Dictionary-ID</code>.</li>
        <li>Repeat the same Release 2 request. The Worker should return <code>x-delta-cache: hit</code>.</li>
      </ol>
      <h2>Key values</h2>
      <dl class="facts">
        <div class="fact"><dt>Seed asset</dt><dd><code>${manifest.releases.v1.asset}</code></dd></div>
        <div class="fact"><dt>Delta asset</dt><dd><code>${manifest.releases.v2.asset}</code></dd></div>
        <div class="fact"><dt>Dictionary ID</dt><dd><code>${manifest.releases.v2.expectedDictionaryId}</code></dd></div>
        <div class="fact"><dt>Dictionary hash</dt><dd><code>${manifest.releases.v2.expectedDictionaryHash}</code></dd></div>
      </dl>
    </main>
  </body>
</html>
`;
}

type DemoManifest = {
  stableId: string;
  releases: {
    v1: {
      page: string;
      asset: string;
      assetSizeBytes: number;
      dictionaryHash: string;
    };
    v2: {
      page: string;
      asset: string;
      assetSizeBytes: number;
      expectedDictionaryId: string;
      expectedDictionaryHash: string;
    };
  };
};

function ensureDirectories() {
  rmSync(OUTPUT_DIR, { force: true, recursive: true });
  mkdirSync(OUTPUT_DIR, { recursive: true });
  mkdirSync(ASSET_DIR, { recursive: true });
  mkdirSync(EXPERIMENTAL_DIR, { recursive: true });
  mkdirSync(resolve(RELEASE_DIR, "v1"), { recursive: true });
  mkdirSync(resolve(RELEASE_DIR, "v2"), { recursive: true });
}

function main() {
  ensureDirectories();

  const styles = buildStyles();
  const v1Bundle = buildBundle("v1");
  const v2Bundle = buildBundle("v2");
  const v1Hash = hashFilename(v1Bundle);
  const v2Hash = hashFilename(v2Bundle);
  const v1Script = `${STABLE_ID}-${v1Hash}.js`;
  const v2Script = `${STABLE_ID}-${v2Hash}.js`;
  const v1AssetPath = `/assets-experimental/${v1Script}`;
  const v2AssetPath = `/assets-experimental/${v2Script}`;
  const v1AssetSizeBytes = Buffer.byteLength(v1Bundle, "utf8");
  const v2AssetSizeBytes = Buffer.byteLength(v2Bundle, "utf8");
  const v1DictionaryHash = formatDictionaryHash(v1Bundle);

  writeFileSync(resolve(ASSET_DIR, "site.css"), styles);
  writeFileSync(resolve(EXPERIMENTAL_DIR, v1Script), v1Bundle);
  writeFileSync(resolve(EXPERIMENTAL_DIR, v2Script), v2Bundle);
  writeFileSync(
    resolve(RELEASE_DIR, "v1", "index.html"),
    buildReleaseHtml({
      version: "v1",
      scriptName: v1Script,
      assetPath: v1AssetPath,
      assetSizeBytes: v1AssetSizeBytes,
      expectedDictionaryId: v1AssetPath,
      dictionaryHash: v1DictionaryHash,
      peerPage: "/releases/v2/",
    }),
  );
  writeFileSync(
    resolve(RELEASE_DIR, "v2", "index.html"),
    buildReleaseHtml({
      version: "v2",
      scriptName: v2Script,
      assetPath: v2AssetPath,
      assetSizeBytes: v2AssetSizeBytes,
      expectedDictionaryId: v1AssetPath,
      dictionaryHash: v1DictionaryHash,
      peerPage: "/releases/v1/",
    }),
  );

  const manifest: DemoManifest = {
    stableId: STABLE_ID,
    releases: {
      v1: {
        page: "/releases/v1/",
        asset: v1AssetPath,
        assetSizeBytes: v1AssetSizeBytes,
        dictionaryHash: v1DictionaryHash,
      },
      v2: {
        page: "/releases/v2/",
        asset: v2AssetPath,
        assetSizeBytes: v2AssetSizeBytes,
        expectedDictionaryId: v1AssetPath,
        expectedDictionaryHash: v1DictionaryHash,
      },
    },
  };

  writeFileSync(resolve(OUTPUT_DIR, "index.html"), buildIndexHtml(manifest));
  writeFileSync(resolve(OUTPUT_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(`Wrote sample assets to ${OUTPUT_DIR}`);
  console.log(`v1 asset: ${manifest.releases.v1.asset}`);
  console.log(`v2 asset: ${manifest.releases.v2.asset}`);
  console.log(`dictionary hash: ${manifest.releases.v1.dictionaryHash}`);
}

main();

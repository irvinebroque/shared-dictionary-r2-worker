import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const FIXTURES_DIR = resolve(ROOT, "sample-assets");

function walk(dir: string): string[] {
  const entries = readdirSync(dir).sort();
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = resolve(dir, entry);
    const stats = statSync(fullPath);

    if (stats.isDirectory()) {
      files.push(...walk(fullPath));
      continue;
    }

    files.push(fullPath);
  }

  return files;
}

function guessContentType(filePath: string): string {
  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }

  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }

  if (filePath.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }

  if (filePath.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }

  if (filePath.endsWith(".wasm")) {
    return "application/wasm";
  }

  return "application/octet-stream";
}

const IMMUTABLE_ASSET_RE = /-[A-Za-z0-9_-]{8,}\.(?:js|css)$/;

function guessCacheControl(key: string): string {
  if (key.endsWith(".html") || key.endsWith(".json")) {
    return "public, max-age=60, no-transform";
  }

  if (IMMUTABLE_ASSET_RE.test(key)) {
    return "public, max-age=31536000, immutable, no-transform";
  }

  // Non-fingerprinted static assets: cache for 5 minutes so updates propagate
  return "public, max-age=300, no-transform";
}

function runWrangler(args: string[]) {
  const result = spawnSync("npx", ["wrangler", ...args], {
    cwd: ROOT,
    stdio: "inherit",
    env: process.env,
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const [, , bucketArg, ...extraArgs] = process.argv;
  const bucketName = bucketArg ?? process.env.R2_BUCKET_NAME;

  if (!bucketName) {
    console.error("Pass a bucket name as the first argument or set R2_BUCKET_NAME.");
    process.exit(1);
  }

  if (!existsSync(FIXTURES_DIR)) {
    console.error("Build the sample assets first with `npm run build:fixtures`.");
    process.exit(1);
  }

  for (const filePath of walk(FIXTURES_DIR)) {
    const key = relative(FIXTURES_DIR, filePath).replaceAll("\\", "/");

    // Skip manifest.json — it is used at build time only, not served at runtime
    if (key === "manifest.json") {
      console.log(`Skipping ${key} (build metadata)`);
      continue;
    }

    console.log(`Uploading ${key}`);

    runWrangler([
      "r2",
      "object",
      "put",
      `${bucketName}/${key}`,
      "--file",
      filePath,
      "--content-type",
      guessContentType(filePath),
      "--cache-control",
      guessCacheControl(key),
      ...extraArgs,
    ]);
  }
}

main();

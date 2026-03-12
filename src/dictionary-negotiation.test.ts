import { describe, it, expect } from "vitest";

import {
  validateDictionaryId,
  isDictionaryEligibleAsset,
  parseStableId,
  buildCompressionCacheKey,
  buildUseAsDictionaryHeader,
} from "./dictionary-negotiation";
import type { ValidatedDictionaryId } from "./types";

const PREFIX = "/assets-experimental/";
const EXTENSIONS = [".js"];
const MULTI_EXTENSIONS = [".js", ".css"];

// ---------------------------------------------------------------------------
// validateDictionaryId
// ---------------------------------------------------------------------------
describe("validateDictionaryId", () => {
  it("returns validated result for a valid dictionary ID", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/assets-experimental/dashboard-abc12345.js",
      dictionaryKey: "assets-experimental/dashboard-abc12345.js",
    } satisfies ValidatedDictionaryId);
  });

  it("strips surrounding double quotes and validates", () => {
    const result = validateDictionaryId(
      '"/assets-experimental/dashboard-abc12345.js"',
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/assets-experimental/dashboard-abc12345.js",
      dictionaryKey: "assets-experimental/dashboard-abc12345.js",
    });
  });

  it("strips surrounding single quotes and validates", () => {
    const result = validateDictionaryId(
      "'/assets-experimental/dashboard-abc12345.js'",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/assets-experimental/dashboard-abc12345.js",
      dictionaryKey: "assets-experimental/dashboard-abc12345.js",
    });
  });

  it("rejects path traversal with .. segments", () => {
    const result = validateDictionaryId(
      "/assets-experimental/../../secrets/key.json",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects non-absolute paths", () => {
    const result = validateDictionaryId(
      "assets-experimental/dashboard-abc12345.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects paths outside the eligible prefix", () => {
    const result = validateDictionaryId(
      "/other/dashboard-abc12345.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects paths containing a query string", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.js?foo=bar",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects paths containing a hash fragment", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.js#section",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects paths containing a backslash", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.js\\extra",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects when stableId does not match", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.js",
      "widget",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects when the hash portion is shorter than 8 characters", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects paths with a single-dot segment", () => {
    const result = validateDictionaryId(
      "/assets-experimental/./dashboard-abc12345.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("rejects paths with a double-dot segment", () => {
    const result = validateDictionaryId(
      "/assets-experimental/../assets-experimental/dashboard-abc12345.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("trims whitespace before processing", () => {
    const result = validateDictionaryId(
      "  /assets-experimental/dashboard-abc12345.js  ",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/assets-experimental/dashboard-abc12345.js",
      dictionaryKey: "assets-experimental/dashboard-abc12345.js",
    });
  });

  it("rejects a .css file when only .js is eligible", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.css",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toBeNull();
  });

  it("accepts a .css file when .css is in eligible extensions", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-abc12345.css",
      "dashboard",
      PREFIX,
      MULTI_EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/assets-experimental/dashboard-abc12345.css",
      dictionaryKey: "assets-experimental/dashboard-abc12345.css",
    });
  });

  it("accepts hash with underscores and hyphens", () => {
    const result = validateDictionaryId(
      "/assets-experimental/dashboard-ab_c-1234.js",
      "dashboard",
      PREFIX,
      EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/assets-experimental/dashboard-ab_c-1234.js",
      dictionaryKey: "assets-experimental/dashboard-ab_c-1234.js",
    });
  });

  it("works with a custom prefix", () => {
    const result = validateDictionaryId(
      "/static/js/app-abc12345.js",
      "app",
      "/static/js/",
      EXTENSIONS,
    );
    expect(result).toEqual({
      pathname: "/static/js/app-abc12345.js",
      dictionaryKey: "static/js/app-abc12345.js",
    });
  });
});

// ---------------------------------------------------------------------------
// isDictionaryEligibleAsset
// ---------------------------------------------------------------------------
describe("isDictionaryEligibleAsset", () => {
  it("returns true for a .js file under the eligible prefix", () => {
    expect(isDictionaryEligibleAsset("/assets-experimental/app-abc12345.js", PREFIX, EXTENSIONS)).toBe(true);
  });

  it("returns false for a .js file outside the eligible prefix", () => {
    expect(isDictionaryEligibleAsset("/other/app-abc12345.js", PREFIX, EXTENSIONS)).toBe(false);
  });

  it("returns false for a non-.js file when only .js is eligible", () => {
    expect(isDictionaryEligibleAsset("/assets-experimental/styles-abc12345.css", PREFIX, EXTENSIONS)).toBe(false);
  });

  it("returns true for a .css file when .css is in eligible extensions", () => {
    expect(isDictionaryEligibleAsset("/assets-experimental/styles-abc12345.css", PREFIX, MULTI_EXTENSIONS)).toBe(true);
  });

  it("returns false for the prefix directory itself", () => {
    expect(isDictionaryEligibleAsset("/assets-experimental/", PREFIX, EXTENSIONS)).toBe(false);
  });

  it("returns true for deeply nested .js under the prefix", () => {
    expect(isDictionaryEligibleAsset("/assets-experimental/sub/dir/chunk-abc12345.js", PREFIX, EXTENSIONS)).toBe(true);
  });

  it("returns false for an empty string", () => {
    expect(isDictionaryEligibleAsset("", PREFIX, EXTENSIONS)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// parseStableId
// ---------------------------------------------------------------------------
describe("parseStableId", () => {
  it("extracts the stable ID from a standard asset path", () => {
    expect(parseStableId("/assets-experimental/dashboard-abc12345.js", EXTENSIONS)).toBe("dashboard");
  });

  it("returns null when there is no fingerprint hash", () => {
    expect(parseStableId("/assets-experimental/dashboard.js", EXTENSIONS)).toBeNull();
  });

  it("returns null for a directory path with no filename", () => {
    expect(parseStableId("/assets-experimental/", EXTENSIONS)).toBeNull();
  });

  it("extracts the full stable ID when there are multiple hyphens", () => {
    expect(parseStableId("/assets-experimental/my-component-abc12345.js", EXTENSIONS)).toBe("my-component");
  });

  it("handles three hyphens in the name", () => {
    expect(parseStableId("/assets-experimental/my-cool-component-abc12345.js", EXTENSIONS)).toBe("my-cool-component");
  });

  it("returns null for a non-.js file when only .js is eligible", () => {
    expect(parseStableId("/assets-experimental/dashboard-abc12345.css", EXTENSIONS)).toBeNull();
  });

  it("extracts stable ID from a .css file when .css is eligible", () => {
    expect(parseStableId("/assets-experimental/theme-abc12345.css", MULTI_EXTENSIONS)).toBe("theme");
  });

  it("extracts the stable ID from a deeply nested path", () => {
    expect(parseStableId("/assets-experimental/sub/dir/chunk-abc12345.js", EXTENSIONS)).toBe("chunk");
  });

  it("returns null for an empty string", () => {
    expect(parseStableId("", EXTENSIONS)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildUseAsDictionaryHeader
// ---------------------------------------------------------------------------
describe("buildUseAsDictionaryHeader", () => {
  it("builds a match pattern for a JS asset", () => {
    const result = buildUseAsDictionaryHeader("/assets-experimental/dashboard-abc12345.js", "dashboard");
    expect(result).toBe(
      'match="/assets-experimental/dashboard-*.js", id="/assets-experimental/dashboard-abc12345.js", match-dest=("script")',
    );
  });

  it("builds a match pattern for a CSS asset", () => {
    const result = buildUseAsDictionaryHeader("/assets-experimental/theme-abc12345.css", "theme");
    expect(result).toBe(
      'match="/assets-experimental/theme-*.css", id="/assets-experimental/theme-abc12345.css", match-dest=("style")',
    );
  });

  it("returns null when stableId is null", () => {
    expect(buildUseAsDictionaryHeader("/assets-experimental/dashboard-abc12345.js", null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildCompressionCacheKey
// ---------------------------------------------------------------------------
describe("buildCompressionCacheKey", () => {
  it("builds a cache key with the dictionary hash as the 'ad' param", () => {
    const url = new URL("https://example.com/assets-experimental/dashboard-abc12345.js");
    const result = buildCompressionCacheKey(url, ":hash-abc123:");

    expect(result).toBeInstanceOf(Request);
    const resultUrl = new URL(result.url);
    expect(resultUrl.pathname).toBe("/__delta_cache/assets-experimental/dashboard-abc12345.js");
    expect(resultUrl.searchParams.get("ad")).toBe(":hash-abc123:");
  });

  it("strips query params to prevent cache fragmentation", () => {
    const url = new URL(
      "https://example.com/assets-experimental/app-abc12345.js?foo=bar&baz=qux",
    );
    const result = buildCompressionCacheKey(url, ":dict:");

    const resultUrl = new URL(result.url);
    expect(resultUrl.searchParams.get("foo")).toBeNull();
    expect(resultUrl.searchParams.get("baz")).toBeNull();
    expect(resultUrl.searchParams.get("ad")).toBe(":dict:");
    expect(Array.from(resultUrl.searchParams.keys())).toEqual(["ad"]);
  });

  it("creates a GET request", () => {
    const url = new URL("https://example.com/assets-experimental/dashboard-abc12345.js");
    const result = buildCompressionCacheKey(url, ":hash:");
    expect(result.method).toBe("GET");
  });

  it("uses the same origin as the input URL", () => {
    const url = new URL("https://my-app.example.com/assets-experimental/dashboard-abc12345.js");
    const result = buildCompressionCacheKey(url, ":hash:");
    const resultUrl = new URL(result.url);
    expect(resultUrl.origin).toBe("https://my-app.example.com");
  });

  it("handles a URL with no existing query params", () => {
    const url = new URL("https://example.com/assets-experimental/dashboard-abc12345.js");
    const result = buildCompressionCacheKey(url, ":dict-hash:");

    const resultUrl = new URL(result.url);
    expect(Array.from(resultUrl.searchParams.keys())).toEqual(["ad"]);
    expect(resultUrl.searchParams.get("ad")).toBe(":dict-hash:");
  });
});

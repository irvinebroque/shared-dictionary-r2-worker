import { describe, it, expect } from "vitest";

import {
  base64Encode,
  computeSha256,
  computeSha256Base64,
  formatDictionaryHash,
  buildDczFrame,
} from "./delta-compression";

const DCZ_MAGIC = new Uint8Array([0x5e, 0x2a, 0x4d, 0x18, 0x20, 0x00, 0x00, 0x00]);

describe("base64Encode", () => {
  it("encodes an empty array", () => {
    expect(base64Encode(new Uint8Array([]))).toBe("");
  });

  it("encodes known bytes to base64", () => {
    // "Hello" = [72, 101, 108, 108, 111]
    expect(base64Encode(new Uint8Array([72, 101, 108, 108, 111]))).toBe("SGVsbG8=");
  });
});

describe("computeSha256", () => {
  it("returns a 32-byte Uint8Array", async () => {
    const result = await computeSha256(new Uint8Array([1, 2, 3]));
    expect(result).toBeInstanceOf(Uint8Array);
    expect(result.length).toBe(32);
  });

  it("produces a deterministic hash", async () => {
    const a = await computeSha256(new Uint8Array([1, 2, 3]));
    const b = await computeSha256(new Uint8Array([1, 2, 3]));
    expect(a).toEqual(b);
  });

  it("produces different hashes for different inputs", async () => {
    const a = await computeSha256(new Uint8Array([1, 2, 3]));
    const b = await computeSha256(new Uint8Array([4, 5, 6]));
    expect(a).not.toEqual(b);
  });
});

describe("computeSha256Base64", () => {
  it("wraps the hash in RFC structured field byte sequence format", async () => {
    const result = await computeSha256Base64(new Uint8Array([1, 2, 3]));
    expect(result).toMatch(/^:.+:$/);
  });

  it("is deterministic", async () => {
    const a = await computeSha256Base64(new Uint8Array([99]));
    const b = await computeSha256Base64(new Uint8Array([99]));
    expect(a).toBe(b);
  });
});

describe("formatDictionaryHash", () => {
  it("wraps raw hash bytes in structured field format", () => {
    const hash = new Uint8Array(32).fill(0);
    const result = formatDictionaryHash(hash);
    expect(result).toMatch(/^:.+:$/);
    // base64 of 32 zero bytes
    expect(result).toBe(`:${btoa(String.fromCharCode(...hash))}:`);
  });
});

describe("buildDczFrame", () => {
  it("starts with the 8-byte DCZ magic", () => {
    const hash = new Uint8Array(32).fill(0xab);
    const payload = new Uint8Array([1, 2, 3]);
    const frame = buildDczFrame(hash, payload);

    expect(frame.slice(0, 8)).toEqual(DCZ_MAGIC);
  });

  it("places the dictionary hash at bytes 8-39", () => {
    const hash = new Uint8Array(32).fill(0xcd);
    const payload = new Uint8Array([10, 20]);
    const frame = buildDczFrame(hash, payload);

    expect(frame.slice(8, 40)).toEqual(hash);
  });

  it("places the compressed payload after the hash", () => {
    const hash = new Uint8Array(32).fill(0);
    const payload = new Uint8Array([0xfe, 0xed]);
    const frame = buildDczFrame(hash, payload);

    expect(frame.slice(40)).toEqual(payload);
  });

  it("has the correct total length", () => {
    const hash = new Uint8Array(32).fill(0);
    const payload = new Uint8Array(100).fill(0x42);
    const frame = buildDczFrame(hash, payload);

    expect(frame.length).toBe(8 + 32 + 100);
  });

  it("handles an empty payload", () => {
    const hash = new Uint8Array(32).fill(0);
    const payload = new Uint8Array(0);
    const frame = buildDczFrame(hash, payload);

    expect(frame.length).toBe(8 + 32);
    expect(frame.slice(0, 8)).toEqual(DCZ_MAGIC);
    expect(frame.slice(8, 40)).toEqual(hash);
  });
});

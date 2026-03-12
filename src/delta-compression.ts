const DCZ_MAGIC = new Uint8Array([0x5e, 0x2a, 0x4d, 0x18, 0x20, 0x00, 0x00, 0x00]);

export function base64Encode(bytes: Uint8Array): string {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

export async function computeSha256(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as ArrayBufferView<ArrayBuffer>);
  return new Uint8Array(digest);
}

export async function computeSha256Base64(bytes: Uint8Array): Promise<string> {
  const digest = await computeSha256(bytes);
  return `:${base64Encode(digest)}:`;
}

export function formatDictionaryHash(hashBytes: Uint8Array): string {
  return `:${base64Encode(hashBytes)}:`;
}

export function buildDczFrame(dictionaryHash: Uint8Array, compressedPayload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(DCZ_MAGIC.length + dictionaryHash.length + compressedPayload.length);

  frame.set(DCZ_MAGIC, 0);
  frame.set(dictionaryHash, DCZ_MAGIC.length);
  frame.set(compressedPayload, DCZ_MAGIC.length + dictionaryHash.length);

  return frame;
}



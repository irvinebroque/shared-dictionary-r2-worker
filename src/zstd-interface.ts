import { Module, waitInitialized } from "../node_modules/@bokuweb/zstd-wasm/dist/web/module.js";
import {
  compressUsingDict,
  createCCtx,
  freeCCtx,
} from "../node_modules/@bokuweb/zstd-wasm/dist/web/simple/compress_using_dict.js";
import zstdModule from "../node_modules/@bokuweb/zstd-wasm/dist/web/zstd.wasm";

let initialized: Promise<void> | undefined;

async function ensureInitialized(): Promise<void> {
  if (!initialized) {
    initialized = initializeFromModule();
  }

  await initialized;
}

async function initializeFromModule(): Promise<void> {
  Module.instantiateWasm = (imports: WebAssembly.Imports, receiveInstance: (instance: WebAssembly.Instance) => void) => {
    const instance = new WebAssembly.Instance(zstdModule, imports);
    receiveInstance(instance);
    return instance.exports;
  };

  Module.init();
  await waitInitialized();
}

export async function compressWithCDict(
  bytes: Uint8Array,
  dictionary: Uint8Array,
  compressionLevel: number,
): Promise<Uint8Array> {
  await ensureInitialized();

  const context = createCCtx();

  try {
    return compressUsingDict(context, bytes, dictionary, compressionLevel);
  } finally {
    freeCCtx(context);
  }
}

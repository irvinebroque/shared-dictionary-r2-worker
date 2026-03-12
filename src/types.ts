export type Env = {
  ASSETS_BUCKET: R2Bucket;

  /** Path prefix for dictionary-eligible assets. Default: "/assets-experimental/" */
  DICTIONARY_ELIGIBLE_PREFIX?: string;

  /** Comma-separated file extensions eligible for dictionary compression. Default: ".js" */
  DICTIONARY_ELIGIBLE_EXTENSIONS?: string;

  /** Zstd compression level (1-22). Default: 9 */
  COMPRESSION_LEVEL?: string;

  /** Maximum file size in bytes for compression. Default: 5242880 (5 MiB) */
  MAX_COMPRESSION_BYTES?: string;
};

export type ValidatedDictionaryId = {
  pathname: string;
  dictionaryKey: string;
};

export type ResolvedConfig = {
  eligiblePrefix: string;
  eligibleExtensions: string[];
  compressionLevel: number;
  maxCompressionBytes: number;
};

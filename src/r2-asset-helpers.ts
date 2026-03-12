const IMMUTABLE_ASSET_RE = /-[A-Za-z0-9_-]{8,}\.(?:js|css)$/;

export function getR2AssetKey(pathname: string): string {
  const trimmed = pathname.replace(/^\/+/, "");

  if (!trimmed) {
    return "index.html";
  } else if (trimmed.endsWith("/")) {
    return `${trimmed}index.html`;
  } else {
    return trimmed;
  }
}

export async function getR2AssetObject(bucket: R2Bucket, key: string): Promise<R2ObjectBody | null> {
  return await bucket.get(key);
}

export async function fetchR2Asset(request: Request, bucket: R2Bucket, key: string): Promise<Response> {
  const object = await getR2AssetObject(bucket, key);

  if (!object) {
    return new Response("Not found", { status: 404 });
  }

  return makeR2AssetResponse(request, object);
}

export async function readR2ObjectBytes(object: R2ObjectBody): Promise<Uint8Array> {
  const buffer = await object.arrayBuffer();
  return new Uint8Array(buffer);
}

export function makeR2AssetResponse(request: Request, object: R2ObjectBody): Response {
  return new Response(request.method === "HEAD" ? null : object.body, {
    status: 200,
    headers: buildAssetHeaders(object),
  });
}

export function makeR2AssetResponseFromBytes(bytes: Uint8Array, object: R2ObjectBody): Response {
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: buildAssetHeaders(object),
  });
}

export function buildAssetHeaders(object: R2ObjectBody): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);

  if (!headers.has("content-type")) {
    headers.set("content-type", guessContentType(object.key));
  }

  if (!headers.has("cache-control")) {
    headers.set("cache-control", guessCacheControl(object.key));
  }

  headers.set("etag", object.httpEtag);

  return headers;
}

function guessContentType(key: string): string {
  if (key.endsWith(".html")) {
    return "text/html; charset=utf-8";
  } else if (key.endsWith(".css")) {
    return "text/css; charset=utf-8";
  } else if (key.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  } else if (key.endsWith(".json")) {
    return "application/json; charset=utf-8";
  } else if (key.endsWith(".svg")) {
    return "image/svg+xml";
  } else if (key.endsWith(".wasm")) {
    return "application/wasm";
  }

  return "application/octet-stream";
}

function guessCacheControl(key: string): string {
  if (key.endsWith(".html") || key.endsWith(".json")) {
    return "public, max-age=60, no-transform";
  } else if (IMMUTABLE_ASSET_RE.test(key)) {
    return "public, max-age=31536000, immutable, no-transform";
  } else if (key.endsWith(".css") || key.endsWith(".js") || key.endsWith(".svg") || key.endsWith(".wasm")) {
    // Non-fingerprinted static assets: cache for 5 minutes so updates propagate
    return "public, max-age=300, no-transform";
  }

  return "public, max-age=300, no-transform";
}

import { buildUseAsDictionaryHeader } from "./dictionary-negotiation";

export function createTextResponse(body: string, status: number): Response {
  return new Response(body, { status });
}

export function setDebugHeaders(response: Response, headers: Headers): Response {
  const next = new Response(response.body, response);

  for (const [key, value] of headers.entries()) {
    next.headers.set(key, value);
  }

  return next;
}

export function makePassthroughResponse(
  assetResponse: Response,
  headers: Headers,
  pathname: string,
  stableId: string | null,
): Response {
  const response = setDebugHeaders(assetResponse, headers);
  const useAsDictionary = assetResponse.ok ? buildUseAsDictionaryHeader(pathname, stableId) : null;

  if (useAsDictionary) {
    response.headers.set("use-as-dictionary", useAsDictionary);
  }

  response.headers.set("x-delta-passthrough", "true");
  setVary(response.headers, "Accept-Encoding");
  setVary(response.headers, "Available-Dictionary");

  return response;
}

export function setVary(headers: Headers, value: string) {
  const existing = headers.get("vary");

  if (!existing) {
    headers.set("vary", value);
    return;
  }

  const parts = existing
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  if (!parts.includes(value.toLowerCase())) {
    headers.set("vary", `${existing}, ${value}`);
  }
}



import { HttpError } from './standard/http.js';

// shared-ai's service API with this app's token (AI_SERVICE_TOKEN). The token goes only in the Authorization header.

const TIMEOUT_MS = 15_000;

/** One call: the JSON answer. An answer that is not a success is an HttpError with its status. */
export type AiService = (path: string, body: object) => Promise<unknown>;

export function createAiService(options: {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}): AiService {
  const { token, fetchImpl = fetch } = options;
  const base = `${options.url.replace(/\/+$/, '')}/api/service`;
  return async (path, body) => {
    const response = await fetchImpl(`${base}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok)
      throw new HttpError(response.status, `shared-ai answered ${response.status} for ${path}`);
    return response.json();
  };
}

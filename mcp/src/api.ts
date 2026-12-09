/**
 * Thin client for the Cosy Studio API (/api/v1) over the COSY_API Service Binding. Every call
 * carries the key the user pasted at consent, so the API's own auth, scopes, rate limits,
 * validation and audit log apply exactly as they do for direct API calls.
 */

export type ApiScope = 'read' | 'write';

export interface ApiFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiSuccess<T = unknown> {
  ok: true;
  status: number;
  data: T;
}

export type ApiOutcome<T = unknown> = ApiSuccess<T> | ApiFailure;

export type QueryValue = string | number | boolean | string[] | undefined | null;

export interface ApiFetcher {
  fetch(input: Request): Promise<Response>;
}

/** Host is cosmetic: a Service Binding delivers the request straight to the main Worker. */
const API_ORIGIN = 'https://cosycanvasco.com';

export function buildPath(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else {
      params.set(key, String(value));
    }
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

export class CosyApi {
  constructor(
    private readonly fetcher: ApiFetcher,
    private readonly apiKey: string,
  ) {}

  async request<T = unknown>(method: 'GET' | 'POST' | 'PATCH', path: string, options: { query?: Record<string, QueryValue>; body?: unknown } = {}): Promise<ApiOutcome<T>> {
    const headers = new Headers({ Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' });
    let body: string | undefined;
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.body);
    }
    let response: Response;
    try {
      response = await this.fetcher.fetch(new Request(`${API_ORIGIN}${buildPath(path, options.query)}`, { method, headers, body }));
    } catch {
      return { ok: false, status: 502, code: 'api_unreachable', message: 'Could not reach the Cosy Studio API.' };
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      /* non-JSON error page */
    }
    if (response.ok) return { ok: true, status: response.status, data: payload as T };
    const error = (payload as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    return {
      ok: false,
      status: response.status,
      code: error?.code ?? `http_${response.status}`,
      message: error?.message ?? `The API answered ${response.status}.`,
      details: error?.details,
    };
  }

  get<T = unknown>(path: string, query?: Record<string, QueryValue>) {
    return this.request<T>('GET', path, { query });
  }

  post<T = unknown>(path: string, body: unknown) {
    return this.request<T>('POST', path, { body });
  }

  patch<T = unknown>(path: string, body: unknown) {
    return this.request<T>('PATCH', path, { body });
  }
}

/** Check a pasted key against the API. Null when it is not a valid, unrevoked key. */
export async function identifyKey(fetcher: ApiFetcher, apiKey: string): Promise<{ keyId: string; scope: ApiScope } | null> {
  const outcome = await new CosyApi(fetcher, apiKey).get<{ data?: { key_id?: unknown; scope?: unknown } }>('/api/v1/whoami');
  if (!outcome.ok) {
    if (outcome.status === 401 || outcome.status === 403) return null;
    throw new Error(outcome.message);
  }
  const keyId = outcome.data?.data?.key_id;
  const scope = outcome.data?.data?.scope;
  if (typeof keyId !== 'string' || (scope !== 'read' && scope !== 'write')) return null;
  return { keyId, scope };
}

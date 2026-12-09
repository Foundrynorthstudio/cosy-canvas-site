import { FakeKV } from '../../../tests/helpers/fake-kv';

export interface RecordedCall {
  method: string;
  path: string;
  query: Record<string, string>;
  auth: string | null;
  body: unknown;
}

/** Stand-in for the main site behind the COSY_API Service Binding. */
export class FakeCosyApi {
  calls: RecordedCall[] = [];
  keys = new Map<string, { keyId: string; scope: 'read' | 'write' }>();
  respond: (call: RecordedCall) => { status: number; body: unknown } = () => ({ status: 200, body: { data: [] } });

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const text = request.method === 'GET' ? '' : await request.text();
    const call: RecordedCall = {
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      auth: request.headers.get('authorization'),
      body: text ? JSON.parse(text) : undefined,
    };
    this.calls.push(call);
    const key = (call.auth || '').replace(/^Bearer /, '');
    const principal = this.keys.get(key);
    if (!principal) return Response.json({ error: { code: 'unauthorised', message: 'Invalid or revoked API key.' } }, { status: 401 });
    if (url.pathname === '/api/v1/whoami') return Response.json({ data: { key_id: principal.keyId, scope: principal.scope } });
    const { status, body } = this.respond(call);
    return Response.json(body, { status });
  }
}

export const env = {
  ISSUER: 'https://cosy-studio-mcp.test',
  MCP_SERVER_URL: 'https://cosy-studio-mcp.test/mcp',
  OAUTH_KV: new FakeKV(),
  COSY_API: new FakeCosyApi(),
  CONSENT_LIMITER: undefined as undefined | { limit(options: { key: string }): Promise<{ success: boolean }> },
};

export class WorkerEntrypoint {}

import { beforeEach, describe, expect, it } from 'vitest';
import { worker } from '../src/server';
import { env } from './helpers/cloudflare-workers';

const ORIGIN = env.ISSUER;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const WRITE_KEY = 'write-key-0123456789abcdefghijkl';
const READ_KEY = 'read-key-0123456789abcdefghijklm';
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

const send = (path: string, init?: RequestInit) => worker.fetch(new Request(`${ORIGIN}${path}`, init), env as unknown as Env, ctx);

async function pkce() {
  const verifier = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { verifier, challenge };
}

async function registerClient(): Promise<string> {
  const res = await send('/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude <test>', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

async function openConsent(clientId: string, challenge: string) {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'state-123',
    resource: env.MCP_SERVER_URL,
    scope: 'studio:read',
  });
  const res = await send(`/authorize?${query}`);
  expect(res.status).toBe(200);
  const html = await res.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)![1];
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return { html, handle, cookie, headers: res.headers };
}

function submit(cookie: string, fields: Record<string, string>) {
  return send('/authorize', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.5' },
    body: new URLSearchParams(fields).toString(),
  });
}

async function connect(apiKey: string) {
  const clientId = await registerClient();
  const { verifier, challenge } = await pkce();
  const { handle, cookie } = await openConsent(clientId, challenge);
  const approved = await submit(cookie, { handle, action: 'approve', api_key: apiKey });
  expect(approved.status).toBe(302);
  const location = new URL(approved.headers.get('location')!);
  expect(location.origin + location.pathname).toBe(REDIRECT);
  expect(location.searchParams.get('state')).toBe('state-123');
  const tokenRes = await send('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: location.searchParams.get('code')!,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: env.MCP_SERVER_URL,
    }).toString(),
  });
  expect(tokenRes.status).toBe(200);
  return (await tokenRes.json()) as { access_token: string; scope: string };
}

let rpcId = 0;
async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const res = await send('/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  const text = await res.text();
  const json = text.trim().startsWith('{') ? text : text.split('\n').find((line) => line.startsWith('data: '))!.slice(6);
  return { status: res.status, message: JSON.parse(json) };
}

async function initialize(token: string) {
  return rpc(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
}

beforeEach(() => {
  env.OAUTH_KV.data.clear();
  env.COSY_API.calls = [];
  env.COSY_API.keys = new Map([
    [WRITE_KEY, { keyId: 'trystan', scope: 'write' }],
    [READ_KEY, { keyId: 'spare-read', scope: 'read' }],
  ]);
  env.COSY_API.respond = (call) => ({ status: 200, body: { data: [{ id: 'job-1', path: call.path }], next_cursor: null, total: 1 } });
  env.CONSENT_LIMITER = undefined;
});

describe('discovery and challenges', () => {
  it('challenges an MCP request without a token, pointing at the resource metadata', async () => {
    const res = await send('/mcp', { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
  });

  it('publishes resource and authorization server metadata', async () => {
    const resource = await (await send('/.well-known/oauth-protected-resource/mcp')).json();
    expect(resource).toMatchObject({ resource: env.MCP_SERVER_URL, authorization_servers: [ORIGIN] });
    const server = await (await send('/.well-known/oauth-authorization-server')).json();
    expect(server).toMatchObject({ issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/authorize`, registration_endpoint: `${ORIGIN}/oauth/register` });
  });

  it('rejects a made-up bearer token', async () => {
    const res = await send('/mcp', { method: 'POST', headers: { authorization: 'Bearer nope:nope:nope', 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
  });
});

describe('consent page', () => {
  it('escapes the client name and is not frameable', async () => {
    const { html, headers } = await openConsent(await registerClient(), (await pkce()).challenge);
    expect(html).toContain('Claude &lt;test&gt;');
    expect(html).not.toContain('Claude <test>');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('shows an error for a wrong key and lets the user try again', async () => {
    const { handle, cookie } = await openConsent(await registerClient(), (await pkce()).challenge);
    const wrong = await submit(cookie, { handle, action: 'approve', api_key: 'not-a-key' });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toMatch(/not recognised, or has been revoked/);
    const right = await submit(cookie, { handle, action: 'approve', api_key: WRITE_KEY });
    expect(right.status).toBe(302);
  });

  it('refuses a submission without the browser binding cookie', async () => {
    const { handle } = await openConsent(await registerClient(), (await pkce()).challenge);
    const res = await submit('other=1', { handle, action: 'approve', api_key: WRITE_KEY });
    expect(res.status).toBe(400);
  });

  it('sends the user back with access_denied when they cancel', async () => {
    const { handle, cookie } = await openConsent(await registerClient(), (await pkce()).challenge);
    const res = await submit(cookie, { handle, action: 'deny' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toMatch(/error=access_denied/);
  });

  it('rate limits key attempts per IP', async () => {
    env.CONSENT_LIMITER = { limit: async () => ({ success: false }) };
    const { handle, cookie } = await openConsent(await registerClient(), (await pkce()).challenge);
    expect((await submit(cookie, { handle, action: 'approve', api_key: WRITE_KEY })).status).toBe(429);
  });
});

describe('connected MCP session', () => {
  it('a read-write key gets all fifteen tools and the write scope', async () => {
    const token = await connect(WRITE_KEY);
    expect(token.scope.split(' ')).toEqual(expect.arrayContaining(['studio:read', 'studio:write']));
    await initialize(token.access_token);
    const { message } = await rpc(token.access_token, 'tools/list');
    expect(message.result.tools).toHaveLength(15);
    const update = message.result.tools.find((tool: { name: string }) => tool.name === 'update_booking');
    expect(update.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(update.inputSchema.required).toEqual(expect.arrayContaining(['id', 'reason']));
  });

  it('a read-only key only sees the read tools', async () => {
    const token = await connect(READ_KEY);
    expect(token.scope.split(' ')).not.toContain('studio:write');
    const { message } = await rpc(token.access_token, 'tools/list');
    expect(message.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(
      ['event_capacity', 'get_booking', 'kit_availability', 'list_bookings', 'list_enquiries', 'list_feature_requests', 'list_payments'],
    );
  });

  it('tool calls go to the API with the pasted key', async () => {
    const token = await connect(WRITE_KEY);
    env.COSY_API.calls = [];
    const { message } = await rpc(token.access_token, 'tools/call', { name: 'list_bookings', arguments: { status: ['confirmed'] } });
    expect(message.result.isError).toBeFalsy();
    expect(JSON.parse(message.result.content[0].text).data[0].id).toBe('job-1');
    expect(env.COSY_API.calls).toEqual([expect.objectContaining({ method: 'GET', path: '/api/v1/bookings', query: { status: 'confirmed' }, auth: `Bearer ${WRITE_KEY}` })]);
  });

  it('write tool input is validated before reaching the API', async () => {
    const token = await connect(WRITE_KEY);
    env.COSY_API.calls = [];
    const { message } = await rpc(token.access_token, 'tools/call', { name: 'update_booking', arguments: { id: 'job-1', price: 1, reason: 'x' } });
    expect(message.error ?? message.result.isError).toBeTruthy();
    expect(env.COSY_API.calls).toHaveLength(0);
  });

  it('revoking the key in Cloudflare cuts off an existing connection', async () => {
    const token = await connect(WRITE_KEY);
    env.COSY_API.keys.delete(WRITE_KEY);
    const { message } = await rpc(token.access_token, 'tools/call', { name: 'list_bookings', arguments: {} });
    expect(message.result.isError).toBe(true);
    expect(message.result.content[0].text).toMatch(/revoked/);
  });

  it('never stores the API key in plain text in KV', async () => {
    await connect(WRITE_KEY);
    for (const value of env.OAUTH_KV.data.values()) expect(value).not.toContain(WRITE_KEY);
  });
});

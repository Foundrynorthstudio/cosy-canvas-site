import {
  AuthorizationError,
  OAuthAuthorizationServer,
  OAuthResourceServer,
  insufficientScope,
  type ConsentDescription,
} from '@cloudflare/workers-oauth-provider';
import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler, getMcpAuthContext } from 'agents/mcp/server';
import { env as workerEnv } from 'cloudflare:workers';
import { CosyApi, identifyKey, type ApiScope } from './api';
import { renderConsentPage } from './consent';
import { registerTools } from './tools';

export const READ_SCOPE = 'studio:read';
export const WRITE_SCOPE = 'studio:write';
const SCOPES = [READ_SCOPE, WRITE_SCOPE, 'offline_access'];

/** Stored encrypted with each grant and handed back with every MCP request. Never log or return it. */
export interface GrantProps {
  keyId: string;
  scope: ApiScope;
  apiKey: string;
}

export const authorizationServer = new OAuthAuthorizationServer<Env>({
  issuer: workerEnv.ISSUER,
  resources: [workerEnv.MCP_SERVER_URL],
  scopesSupported: SCOPES,
  clientIdMetadataDocumentEnabled: true,
  clientRegistrationEndpoint: '/oauth/register',
  accessTokenTTL: 60 * 60,
  refreshTokenTTL: 30 * 24 * 60 * 60,
});

export function createServer(): McpServer {
  const server = new McpServer({ name: 'cosy-studio', version: '1.0.0' });
  const props = getMcpAuthContext()?.props as Partial<GrantProps> | undefined;
  if (!props?.apiKey || (props.scope !== 'read' && props.scope !== 'write')) return server;
  registerTools(server, new CosyApi(workerEnv.COSY_API, props.apiKey), props.scope);
  return server;
}

const mcpHandler = createMcpHandler(createServer, { route: '/mcp' });

export const resourceServer = new OAuthResourceServer<Env, GrantProps>({
  resourceMetadata: {
    resource: workerEnv.MCP_SERVER_URL,
    authorization_servers: [workerEnv.ISSUER],
    resource_name: 'Cosy Studio',
  },
  requiredScopes: [READ_SCOPE],
  validateToken: (env) => (resource, token) => authorizationServer.validateToken<GrantProps>(resource, token, env),
  handler: {
    fetch(request, env, ctx) {
      if (!ctx.auth.scope.includes(READ_SCOPE)) return insufficientScope(ctx.auth, [READ_SCOPE]);
      return mcpHandler(request, env, ctx);
    },
  },
});

// ---------- /authorize: consent page where the user pastes their Cosy API key ----------

const VIEW_TTL_SECONDS = 600;

async function viewKey(handle: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(handle));
  return `consent-view:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function html(body: string, headers: Headers, status = 200): Response {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(body, { status, headers });
}

function plain(message: string, status: number): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export function grantedScopes(keyScope: ApiScope, requested: string[]): string[] {
  const scopes = [READ_SCOPE];
  if (keyScope === 'write') scopes.push(WRITE_SCOPE);
  if (requested.includes('offline_access')) scopes.push('offline_access');
  return scopes;
}

async function showConsent(request: Request, env: Env): Promise<Response> {
  const oauth = authorizationServer.getOAuthApi(env);
  try {
    const authRequest = await oauth.parseAuthRequest(request);
    const description = await oauth.describeConsent(authRequest);
    const { handle, headers } = await oauth.beginConsent(authRequest);
    await env.OAUTH_KV.put(await viewKey(handle), JSON.stringify(description), { expirationTtl: VIEW_TTL_SECONDS });
    return html(renderConsentPage({ handle, description }), headers);
  } catch (error) {
    if (!(error instanceof AuthorizationError)) throw error;
    if (error.redirectTo) return Response.redirect(error.redirectTo, 302);
    return plain(error.description || 'Invalid authorization request.', 400);
  }
}

async function submitConsent(request: Request, env: Env): Promise<Response> {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (env.CONSENT_LIMITER) {
    const { success } = await env.CONSENT_LIMITER.limit({ key: ip });
    if (!success) return plain('Too many attempts. Wait a minute and try again.', 429);
  }

  const form = await request.formData();
  const handle = String(form.get('handle') || '');
  const action = String(form.get('action') || '');
  const apiKey = String(form.get('api_key') || '').trim();
  const oauth = authorizationServer.getOAuthApi(env);

  try {
    if (action === 'deny') {
      const denied = await oauth.denyConsent(request, handle);
      await env.OAUTH_KV.delete(await viewKey(handle));
      return new Response(null, { status: 302, headers: denied.headers });
    }
    if (action !== 'approve') return plain('Unknown action.', 400);

    const storedView = handle ? await env.OAUTH_KV.get(await viewKey(handle)) : null;
    if (!storedView) return plain('This sign-in page has expired. Start connecting again from Claude.', 400);
    const description = JSON.parse(storedView) as ConsentDescription;
    const retry = (error: string, status: number) => html(renderConsentPage({ handle, description, error }), new Headers(), status);

    if (!apiKey) return retry('Paste your API key to connect.', 400);
    let identity: Awaited<ReturnType<typeof identifyKey>>;
    try {
      identity = await identifyKey(env.COSY_API, apiKey);
    } catch {
      return retry('Could not check the key right now. Try again in a minute.', 503);
    }
    if (!identity) return retry('That API key was not recognised, or has been revoked.', 401);

    const approved = await oauth.approveConsent(request, handle, { scope: grantedScopes(identity.scope, description.scope) });
    await env.OAUTH_KV.delete(await viewKey(handle));
    const props: GrantProps = { keyId: identity.keyId, scope: identity.scope, apiKey };
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: identity.keyId,
      metadata: { keyId: identity.keyId, scope: identity.scope },
      scope: approved.request.scope,
      props,
    });
    const headers = new Headers(approved.headers);
    headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    if (!(error instanceof AuthorizationError)) throw error;
    return plain('This sign-in page has expired or was already used. Start connecting again from Claude.', 400);
  }
}

const LANDING = `Cosy Studio MCP server.

Add ${workerEnv.MCP_SERVER_URL} to Claude as a custom connector and paste your Cosy Studio API key when asked.`;

export const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/authorize') {
      if (request.method === 'GET') return showConsent(request, env);
      if (request.method === 'POST') return submitConsent(request, env);
      return plain('Method not allowed.', 405);
    }
    if (pathname === '/mcp' || pathname.startsWith('/mcp/') || pathname.startsWith('/.well-known/oauth-protected-resource')) {
      return resourceServer.fetch(request, env, ctx);
    }
    if (pathname === '/' && request.method === 'GET') return plain(LANDING, 200);
    return authorizationServer.fetch(request, env, ctx);
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await authorizationServer.purgeExpiredData(env);
  },
} satisfies ExportedHandler<Env>;

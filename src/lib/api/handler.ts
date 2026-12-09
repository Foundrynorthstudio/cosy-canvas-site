import type { APIRoute } from 'astro';
import type { z } from 'zod';
import { runAsSource } from '../outbound-guard';
import { authenticate, requireScope, type ApiPrincipal, type ApiScope } from './auth';
import { ApiError, badRequest, errorResponse, json } from './errors';
import { enforceRateLimit, READ_LIMITER, WRITE_LIMITER } from './rate-limit';

export interface ApiContext<Q = Record<string, string>, B = undefined> {
  principal: ApiPrincipal;
  params: Record<string, string | undefined>;
  query: Q;
  body: B;
  request: Request;
}

export interface ApiResult {
  status?: number;
  body: unknown;
}

interface RouteSpec<Q, B> {
  scope: ApiScope;
  query?: z.ZodType<Q>;
  body?: z.ZodType<B>;
  handle: (ctx: ApiContext<Q, B>) => Promise<ApiResult> | ApiResult;
}

const MAX_BODY_BYTES = 64 * 1024;

export function issues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({ path: issue.path.join('.') || '(root)', message: issue.message }));
}

async function readBody(request: Request): Promise<unknown> {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().includes('application/json')) throw badRequest('Send a JSON body with Content-Type: application/json.');
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new ApiError(413, 'too_large', 'Request body is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('Body is not valid JSON.');
  }
}

/**
 * Build an Astro route for /api/v1: authenticate, rate limit, validate, then run the operation as
 * source `claude` so nothing inside it can send email, call Stripe or fire tracking.
 */
export function apiRoute<Q = Record<string, string>, B = undefined>(spec: RouteSpec<Q, B>): APIRoute {
  // Never destructure clientAddress: its getter throws for Service Binding requests (the MCP Worker).
  return async (context) => {
    const { request, params } = context;
    try {
      let principal: ApiPrincipal;
      try {
        principal = await authenticate(request);
      } catch (error) {
        let ip = request.headers.get('cf-connecting-ip') || 'unknown';
        if (ip === 'unknown') {
          try {
            ip = context.clientAddress || 'unknown';
          } catch {
            /* clientAddress throws when the adapter cannot provide it */
          }
        }
        await enforceRateLimit(READ_LIMITER, `anon:${ip}`);
        throw error;
      }
      requireScope(principal, spec.scope);
      await enforceRateLimit(spec.scope === 'write' ? WRITE_LIMITER : READ_LIMITER, principal.keyId);

      const url = new URL(request.url);
      const rawQuery = Object.fromEntries(url.searchParams.entries());
      let query = rawQuery as unknown as Q;
      if (spec.query) {
        const parsed = spec.query.safeParse(rawQuery);
        if (!parsed.success) throw badRequest('Invalid query parameters.', issues(parsed.error));
        query = parsed.data;
      } else if (Object.keys(rawQuery).length) {
        throw badRequest('This endpoint takes no query parameters.');
      }

      let body = undefined as B;
      if (spec.body) {
        const parsed = spec.body.safeParse(await readBody(request));
        if (!parsed.success) throw badRequest('Invalid request body.', issues(parsed.error));
        body = parsed.data;
      }

      const result = await runAsSource('claude', () =>
        spec.handle({ principal, params: params as Record<string, string | undefined>, query, body, request }),
      );
      return json(result.body, result.status ?? 200);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** Catch-all for methods a route does not define, including DELETE, which /api/v1 never supports. */
export const methodNotAllowed: APIRoute = ({ request }) =>
  json(
    {
      error: {
        code: 'method_not_allowed',
        message:
          request.method === 'DELETE'
            ? 'Deleting is not supported by this API. Cancel by changing status instead.'
            : `${request.method} is not supported on this endpoint.`,
      },
    },
    405,
  );

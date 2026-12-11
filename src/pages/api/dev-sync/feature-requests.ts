import type { APIRoute } from 'astro';
import { bearerToken } from '../../../lib/api/auth';
import { runtimeSecret } from '../../../lib/cloud-kv';
import {
  createFeatureRequestFromStudio,
  getFeatureRequests,
  updateFeatureRequestFromStudio,
  type StudioCreateFeatureRequestInput,
  type StudioFeatureRequestUpdate,
} from '../../../lib/feature-request-store';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

async function authorize(request: Request): Promise<boolean> {
  const expected = (await runtimeSecret('DEV_DASHBOARD_SYNC_KEY')).trim();
  if (expected.length < 24) return false;
  const supplied = bearerToken(request);
  if (!supplied) return false;
  const [a, b] = await Promise.all([digest(expected), digest(supplied)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export const GET: APIRoute = async ({ request }) => {
  if (!(await authorize(request))) return json({ error: 'Unauthorised.' }, 401);
  return json({ requests: await getFeatureRequests() });
};

export const POST: APIRoute = async ({ request }) => {
  if (!(await authorize(request))) return json({ error: 'Unauthorised.' }, 401);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON.' }, 400);
  }

  if (body.action === 'create' && body.input && typeof body.input === 'object') {
    const created = await createFeatureRequestFromStudio(body.input as StudioCreateFeatureRequestInput);
    return json({ request: created }, 201);
  }

  if (body.action === 'update' && typeof body.id === 'string' && body.update && typeof body.update === 'object') {
    const by = typeof body.by === 'string' && body.by.trim() ? body.by.trim() : 'Jeremie';
    const updated = await updateFeatureRequestFromStudio(body.id, by, body.update as StudioFeatureRequestUpdate);
    if (!updated) return json({ error: 'Not found.' }, 404);
    return json({ request: updated });
  }

  return json({ error: 'Unsupported action.' }, 400);
};

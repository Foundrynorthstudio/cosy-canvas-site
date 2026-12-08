import { OpsError } from './ops-store';

export function opsJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

export function opsFailure(error: unknown): Response {
  if (error instanceof OpsError) return opsJson({ error: error.message }, error.status);
  console.error('[ops]', error);
  const message = error instanceof Error && error.message ? error.message : 'Something went wrong.';
  return opsJson({ error: message }, 500);
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const data = await request.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    throw new OpsError('Expected a JSON body.');
  }
}

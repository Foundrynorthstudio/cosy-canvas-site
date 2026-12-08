import type { APIRoute } from 'astro';
import { parseStudioSession, STUDIO_COOKIE } from '../../../../../../lib/journal-auth';
import { runJobAction } from '../../../../../../lib/ops-actions';
import { opsFailure, opsJson, readJsonBody } from '../../../../../../lib/ops-api';

export const POST: APIRoute = async ({ params, request, cookies }) => {
  const id = params.id || '';
  try {
    const data = await readJsonBody(request);
    const actor = parseStudioSession(cookies.get(STUDIO_COOKIE)?.value)?.name || '';
    const result = await runJobAction(id, String(data.action || ''), actor);
    return opsJson(result);
  } catch (error) {
    return opsFailure(error);
  }
};

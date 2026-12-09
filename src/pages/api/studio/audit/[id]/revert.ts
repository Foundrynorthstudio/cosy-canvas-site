import type { APIRoute } from 'astro';
import { errorResponse, json } from '../../../../../lib/api/errors';
import { revertAuditEntry } from '../../../../../lib/api/revert';
import { sessionFromCookies } from '../../../../../lib/studio-access';

/** Studio-session only (enforced by middleware); API keys can never reach this. */
export const POST: APIRoute = async ({ params, cookies }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  try {
    const result = await revertAuditEntry(params.id || '', session.name || session.email || 'Studio');
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
};

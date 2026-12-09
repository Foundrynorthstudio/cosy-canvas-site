import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../lib/api/errors';
import { FEATURE_REQUEST_STATUSES, updateFeatureRequestFromStudio } from '../../../../lib/feature-request-store';
import { sessionFromCookies } from '../../../../lib/studio-access';

const body = z
  .strictObject({
    status: z.enum(FEATURE_REQUEST_STATUSES).optional(),
    note: z.string().trim().max(500).optional(),
    comment: z.string().trim().max(2000).optional(),
  })
  .refine((value) => value.status || value.comment, { error: 'Change the status or add a comment.' });

/** Studio-session only (enforced by middleware, crew refused there); API keys can never reach this. */
export const POST: APIRoute = async ({ params, cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Invalid request.' } }, 400);
  }
  const updated = await updateFeatureRequestFromStudio(params.id || '', session.name || session.email || 'Studio', {
    ...parsed.data,
    comment: parsed.data.comment || undefined,
  });
  if (!updated) return json({ error: { code: 'not_found', message: 'Feature request not found.' } }, 404);
  return json({ data: updated });
};

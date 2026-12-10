import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../../lib/api/errors';
import { ENQUIRY_STATUSES, setEnquiryStatus } from '../../../../../lib/enquiry-store';
import { sessionFromCookies } from '../../../../../lib/studio-access';

const body = z.strictObject({ status: z.enum(ENQUIRY_STATUSES) });

export const POST: APIRoute = async ({ params, cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: { code: 'invalid_request', message: 'Invalid status.' } }, 400);
  const updated = await setEnquiryStatus(params.id || '', parsed.data.status, session.name || session.email || 'Studio');
  if (!updated) return json({ error: { code: 'not_found', message: 'Enquiry not found.' } }, 404);
  return json({ data: updated });
};

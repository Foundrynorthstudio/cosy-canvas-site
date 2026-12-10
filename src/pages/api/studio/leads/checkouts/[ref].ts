import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../../lib/api/errors';
import { setCheckoutStatus } from '../../../../../lib/started-checkouts';
import { sessionFromCookies } from '../../../../../lib/studio-access';

const body = z.strictObject({ action: z.enum(['nudged', 'dismissed', 'reopen']) });

/** "nudged" records that Trystan sent the follow-up himself. Nothing is sent from here. */
export const POST: APIRoute = async ({ params, cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: { code: 'invalid_request', message: 'Invalid action.' } }, 400);
  const updated = await setCheckoutStatus(params.ref || '', parsed.data.action);
  if (!updated) return json({ error: { code: 'not_found', message: 'Checkout not found.' } }, 404);
  return json({ data: updated });
};

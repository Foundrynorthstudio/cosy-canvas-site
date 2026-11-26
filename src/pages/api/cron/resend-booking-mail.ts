import type { APIRoute } from 'astro';
import { isMailType, type MailType } from '../../../lib/booking-mail';
import { sendBookingMail } from '../../../lib/booking-mail-send';
import { getBookingByRef } from '../../../lib/booking-store';
import { runtimeSecret } from '../../../lib/cloud-kv';

/**
 * Ops resend for guest booking emails (confirmation / welcome / etc).
 * POST /api/cron/resend-booking-mail
 * Authorization: Bearer $BOOKING_CRON_SECRET
 * Body: { refs: string[], types?: MailType[] }
 */
export const POST: APIRoute = async ({ request, url }) => {
  const cronSecret = await runtimeSecret('BOOKING_CRON_SECRET');
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!cronSecret || token !== cronSecret) {
    return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const refs = Array.isArray(body.refs) ? body.refs.map(String) : [];
  const typesRaw = Array.isArray(body.types) ? body.types.map(String) : ['confirmation', 'welcome'];
  const types = typesRaw.filter(isMailType) as MailType[];

  if (!refs.length || !types.length) {
    return new Response(JSON.stringify({ error: 'refs and types required' }), { status: 400 });
  }

  const results: { ref: string; type: MailType; ok: boolean; mocked?: boolean; error?: string; id?: string }[] =
    [];

  for (const ref of refs) {
    const booking = await getBookingByRef(ref);
    if (!booking) {
      for (const type of types) {
        results.push({ ref, type, ok: false, error: 'Booking not found' });
      }
      continue;
    }
    for (const type of types) {
      const result = await sendBookingMail({ booking, type, origin: url.origin });
      results.push({
        ref,
        type,
        ok: result.ok,
        mocked: result.mocked,
        error: result.error,
        id: result.id,
      });
    }
  }

  return new Response(JSON.stringify({ ok: results.every((r) => r.ok && !r.mocked), results }), {
    headers: { 'Content-Type': 'application/json' },
  });
};

import { runtimeSecret } from './cloud-kv';
import type { BookingRecord } from './booking';
import { assertOutboundAllowed } from './outbound-guard';

export const DEFAULT_META_PIXEL_ID = '2216588765472915';

/** Shared event_id between browser Meta Pixel and server Conversions API for deduplication. */
export function metaPurchaseEventId(bookingRef: string): string {
  return `purchase_${bookingRef}`;
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function splitName(fullName: string): { first?: string; last?: string } {
  const parts = fullName.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};
  if (parts.length === 1) return { first: parts[0] };
  return { first: parts[0], last: parts[parts.length - 1] };
}

/**
 * Send a server-side Purchase event to Meta Conversions API from the Stripe webhook.
 * Uses the same event_id (`purchase_<bookingRef>`) as the browser pixel on /booking/success
 * so Meta deduplicates browser + server events cleanly.
 * No-ops quietly if META_CAPI_ACCESS_TOKEN is not configured; never throws.
 */
export async function sendMetaCapiPurchase(
  booking: BookingRecord,
  options?: { origin?: string; eventTime?: number },
): Promise<boolean> {
  assertOutboundAllowed('Meta Conversions API');
  try {
    const accessToken = await runtimeSecret('META_CAPI_ACCESS_TOKEN');
    if (!accessToken) return false;

    const pixelId = (await runtimeSecret('PUBLIC_META_PIXEL_ID')) || DEFAULT_META_PIXEL_ID;
    const testEventCode = await runtimeSecret('META_CAPI_TEST_EVENT_CODE');

    const userData: Record<string, unknown> = {
      country: [await sha256Hex('gb')],
    };

    const email = booking.customerEmail?.trim().toLowerCase();
    if (email) userData.em = [await sha256Hex(email)];

    const phoneDigits = booking.customerPhone?.replace(/\D+/g, '');
    if (phoneDigits) userData.ph = [await sha256Hex(phoneDigits)];

    const { first, last } = splitName(booking.customerName || '');
    if (first) userData.fn = [await sha256Hex(first)];
    if (last) userData.ln = [await sha256Hex(last)];

    const eventTime =
      options?.eventTime && Number.isFinite(options.eventTime)
        ? Math.floor(options.eventTime)
        : Math.floor(Date.now() / 1000);

    const origin = (options?.origin || 'https://cosycanvasco.com').replace(/\/$/, '');

    const payload: Record<string, unknown> = {
      data: [
        {
          event_name: 'Purchase',
          event_time: eventTime,
          event_id: metaPurchaseEventId(booking.bookingRef),
          action_source: 'website',
          event_source_url: `${origin}/booking/success`,
          user_data: userData,
          custom_data: {
            currency: 'GBP',
            value: Number(booking.totalRentalPrice) || 0,
            order_id: booking.bookingRef,
            content_name: booking.tentType || 'Bell tent booking',
            content_type: 'product',
          },
        },
      ],
    };

    if (testEventCode) {
      payload.test_event_code = testEventCode;
    }

    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`[Meta CAPI] HTTP ${res.status} for ${booking.bookingRef}:`, body.slice(0, 300));
      return false;
    }

    return true;
  } catch (error) {
    console.error(`[Meta CAPI] Failed for ${booking.bookingRef}`, error);
    return false;
  }
}

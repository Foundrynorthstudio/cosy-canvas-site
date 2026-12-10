import type { APIRoute } from 'astro';
import { calculateNearestBaseTravel, type BookingMode, type TentSize } from '../../lib/booking-pricing';
import { getPricingSettings } from '../../lib/pricing-settings';

const UK_POSTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

export const GET: APIRoute = async ({ url }) => {
  const rawPostcode = (url.searchParams.get('postcode') || '').trim().toUpperCase();
  if (!rawPostcode || !UK_POSTCODE_RE.test(rawPostcode)) {
    return new Response(JSON.stringify({ error: 'Enter a valid UK postcode (e.g. FK8 3UQ).' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const tentSize: TentSize = url.searchParams.get('tentSize') === '6M' ? '6M' : '5M';
  const tents = Math.max(1, Math.min(20, Number(url.searchParams.get('tents')) || 1));
  const mode: BookingMode = url.searchParams.get('mode') === 'party' ? 'party' : 'camping';

  try {
    const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(rawPostcode.replace(/\s+/g, ''))}`);
    if (!res.ok) {
      return new Response(JSON.stringify({ error: 'We could not find that postcode. Please check and try again.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const payload = (await res.json()) as { result?: { latitude?: number; longitude?: number; postcode?: string } };
    const lat = payload.result?.latitude;
    const lon = payload.result?.longitude;
    if (typeof lat !== 'number' || typeof lon !== 'number') {
      return new Response(JSON.stringify({ error: 'Postcode coordinates were unavailable.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const settings = await getPricingSettings();
    const quote = calculateNearestBaseTravel(payload.result?.postcode || rawPostcode, lat, lon, { tentSize, tents, mode }, settings);
    return new Response(JSON.stringify({ data: quote }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
    });
  } catch (error) {
    console.error('[travel-quote] lookup failed', error);
    return new Response(JSON.stringify({ error: 'Could not calculate travel right now. Please try again.' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

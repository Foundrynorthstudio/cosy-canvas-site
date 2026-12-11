import type { APIRoute } from 'astro';
import { calculateNearestBaseTravel, type BookingMode, type TentSize } from '../../lib/booking-pricing';
import { cosyHolidaysSites } from '../../lib/campsites';
import { getPricingSettings } from '../../lib/pricing-settings';

const UK_POSTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

function jsonError(error: string, status: number): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ url }) => {
  const tentSize: TentSize = url.searchParams.get('tentSize') === '6M' ? '6M' : '5M';
  const tents = Math.max(1, Math.min(20, Number(url.searchParams.get('tents')) || 1));
  const mode: BookingMode = url.searchParams.get('mode') === 'party' ? 'party' : 'camping';

  // Cosy Holidays partner sites: use the stored coordinates, no postcode lookup needed.
  const campsiteParam = (url.searchParams.get('campsite') || '').trim().toLowerCase();
  if (campsiteParam) {
    const site = cosyHolidaysSites().find(
      (candidate) => candidate.key.toLowerCase() === campsiteParam || candidate.title.toLowerCase() === campsiteParam,
    );
    if (!site || typeof site.lat !== 'number' || typeof site.lng !== 'number') {
      return jsonError('That campsite is not a Cosy Holidays partner site.', 404);
    }
    try {
      const settings = await getPricingSettings();
      const quote = calculateNearestBaseTravel(site.postcode || site.title, site.lat, site.lng, { tentSize, tents, mode }, settings);
      return new Response(JSON.stringify({ data: quote }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      });
    } catch (error) {
      console.error('[travel-quote] campsite calculation failed', error);
      return jsonError('Could not calculate travel right now. Please try again.', 502);
    }
  }

  const rawPostcode = (url.searchParams.get('postcode') || '').trim().toUpperCase();
  if (!rawPostcode || !UK_POSTCODE_RE.test(rawPostcode)) {
    return jsonError('Enter a valid UK postcode (e.g. FK8 3UQ).', 400);
  }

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

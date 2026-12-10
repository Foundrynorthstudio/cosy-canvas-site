import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../lib/api/errors';
import { getBookingByRef } from '../../../lib/booking-store';
import { normalizeGuestEmail } from '../../../lib/guest-store';
import {
  createGuestPhoto,
  MAX_PHOTO_BYTES,
  photoBucket,
  PHOTO_KINDS,
  sniffImage,
  storePhotoBytes,
  type PhotoKind,
} from '../../../lib/guest-photos';
import { clientIp, PHOTO_UPLOAD_LIMITER, publicRateLimitOk } from '../../../lib/public-rate-limit';

const fieldsSchema = z.strictObject({
  bookingRef: z.string().trim().min(3).max(40),
  email: z.string().trim().toLowerCase().email().max(200),
  kind: z.enum(PHOTO_KINDS),
  tent: z.string().trim().max(12).regex(/^[A-Za-z0-9-]*$/, 'Tent labels use letters, numbers and dashes.').optional().default(''),
  caption: z.string().trim().max(200).optional().default(''),
  consent: z.enum(['true', 'false']).optional().default('false'),
});

/**
 * Guest or couple photo upload. The booking ref and email must match a real booking, so strangers
 * cannot fill Studio with uploads. Photos stay pending until Trystan approves them in Studio.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(await publicRateLimitOk(PHOTO_UPLOAD_LIMITER, `photo:${clientIp(request)}`))) {
    return json({ error: { code: 'rate_limited', message: 'Too many uploads. Please try again later.' } }, 429);
  }
  if (!(await photoBucket())) {
    return json({ error: { code: 'unavailable', message: 'Photo uploads are not switched on yet. Please send your photos to hello@cosycanvasco.com.' } }, 503);
  }

  const form = await request.formData().catch(() => null);
  if (!form) return json({ error: { code: 'invalid_request', message: 'Please choose a photo to upload.' } }, 400);

  const parsed = fieldsSchema.safeParse({
    bookingRef: form.get('bookingRef'),
    email: form.get('email'),
    kind: form.get('kind') || 'guest',
    tent: form.get('tent') || '',
    caption: form.get('caption') || '',
    consent: form.get('consent') || 'false',
  });
  if (!parsed.success) {
    return json({ error: { code: 'invalid_request', message: parsed.error.issues[0]?.message || 'Please check the form.' } }, 400);
  }

  const file = form.get('photo');
  if (!(file instanceof File) || file.size === 0) {
    return json({ error: { code: 'invalid_request', message: 'Please choose a photo to upload.' } }, 400);
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return json({ error: { code: 'too_large', message: 'That photo is too big (12 MB max). Try a smaller image.' } }, 413);
  }

  const booking = await getBookingByRef(parsed.data.bookingRef.toUpperCase());
  if (!booking || normalizeGuestEmail(booking.customerEmail || '') !== normalizeGuestEmail(parsed.data.email)) {
    return json({ error: { code: 'not_found', message: "We couldn't match that booking reference and email." } }, 404);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffImage(bytes);
  if (!sniffed.ok) {
    return json({ error: { code: 'invalid_request', message: 'That file is not a JPEG, PNG, WebP or HEIC photo.' } }, 415);
  }

  try {
    const photo = await createGuestPhoto({
      kind: parsed.data.kind as PhotoKind,
      bookingRef: booking.bookingRef,
      email: normalizeGuestEmail(parsed.data.email),
      name: booking.customerName || '',
      tent: parsed.data.tent,
      caption: parsed.data.caption,
      marketingConsent: parsed.data.consent === 'true',
      contentType: sniffed.contentType,
      sizeBytes: bytes.byteLength,
    });
    await storePhotoBytes(photo, bytes);
    return json({ data: { id: photo.id, status: photo.status } }, 201);
  } catch (error) {
    console.error('[stay/photos] upload failed', error);
    return json({ error: { code: 'upload_failed', message: 'The upload did not go through. Please try again.' } }, 500);
  }
};

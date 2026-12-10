import type { APIRoute } from 'astro';
import { z } from 'zod';
import { json } from '../../../../lib/api/errors';
import { canApprove, getGuestPhoto, photoBucket, PHOTO_STATUSES, setGuestPhotoStatus } from '../../../../lib/guest-photos';
import { sessionFromCookies } from '../../../../lib/studio-access';

/** Studio preview of any photo (pending included). Admin only. */
export const GET: APIRoute = async ({ params, cookies }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return new Response('Forbidden', { status: 403 });
  const photo = await getGuestPhoto(params.id || '');
  const bucket = photo ? await photoBucket() : null;
  const object = bucket && photo ? await bucket.get(photo.r2Key) : null;
  if (!photo || !object) return new Response('Not found', { status: 404 });
  return new Response(object.body, {
    headers: { 'Content-Type': photo.contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
};

const body = z.strictObject({ status: z.enum(PHOTO_STATUSES) });

export const POST: APIRoute = async ({ params, cookies, request }) => {
  const session = sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: { code: 'forbidden', message: 'Admins only.' } }, 403);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: { code: 'invalid_request', message: 'Choose approve or reject.' } }, 400);

  const photo = await getGuestPhoto(params.id || '');
  if (!photo) return json({ error: { code: 'not_found', message: 'Photo not found.' } }, 404);
  if (parsed.data.status === 'approved' && !canApprove(photo)) {
    return json({ error: { code: 'consent_missing', message: "The guest didn't tick consent to use this photo, so it can't go live." } }, 400);
  }
  const updated = await setGuestPhotoStatus(photo.id, parsed.data.status, session.name || session.email || 'Studio');
  return json({ data: updated });
};

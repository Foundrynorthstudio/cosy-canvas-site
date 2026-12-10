import type { APIRoute } from 'astro';
import { getGuestPhoto, photoBucket } from '../../../lib/guest-photos';

/** Public image URL. Serves approved photos only. Everything else is a 404. */
export const GET: APIRoute = async ({ params }) => {
  const photo = await getGuestPhoto(params.id || '');
  if (!photo || photo.status !== 'approved') return new Response('Not found', { status: 404 });
  const bucket = await photoBucket();
  const object = bucket ? await bucket.get(photo.r2Key) : null;
  if (!object) return new Response('Not found', { status: 404 });
  return new Response(object.body, {
    headers: {
      'Content-Type': photo.contentType,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};

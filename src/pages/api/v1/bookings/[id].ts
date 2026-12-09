import { apiRoute, methodNotAllowed } from '../../../../lib/api/handler';
import { getBooking } from '../../../../lib/api/reads';
import { updateBookingBody } from '../../../../lib/api/schemas';
import { updateBooking } from '../../../../lib/api/writes';

export const GET = apiRoute({
  scope: 'read',
  handle: async ({ params }) => ({ body: { data: await getBooking(params.id || '') } }),
});

export const PATCH = apiRoute({
  scope: 'write',
  body: updateBookingBody,
  handle: async ({ principal, params, body }) => ({ body: await updateBooking(principal, params.id || '', body) }),
});

export const ALL = methodNotAllowed;

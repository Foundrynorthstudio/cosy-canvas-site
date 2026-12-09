import { apiRoute, methodNotAllowed } from '../../../../lib/api/handler';
import { listBookings } from '../../../../lib/api/reads';
import { bookingsQuery } from '../../../../lib/api/schemas';

export const GET = apiRoute({
  scope: 'read',
  query: bookingsQuery,
  handle: async ({ query }) => ({ body: await listBookings(query) }),
});

export const ALL = methodNotAllowed;

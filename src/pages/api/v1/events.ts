import { apiRoute, methodNotAllowed } from '../../../lib/api/handler';
import { listEvents } from '../../../lib/api/reads';
import { eventsQuery } from '../../../lib/api/schemas';

export const GET = apiRoute({
  scope: 'read',
  query: eventsQuery,
  handle: async ({ query }) => ({ body: await listEvents(query) }),
});

export const ALL = methodNotAllowed;

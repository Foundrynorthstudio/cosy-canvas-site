import { apiRoute, methodNotAllowed } from '../../../lib/api/handler';
import { kitAvailability } from '../../../lib/api/reads';
import { kitQuery } from '../../../lib/api/schemas';

export const GET = apiRoute({
  scope: 'read',
  query: kitQuery,
  handle: async ({ query }) => ({ body: await kitAvailability(query) }),
});

export const ALL = methodNotAllowed;

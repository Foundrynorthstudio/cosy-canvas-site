import { apiRoute, methodNotAllowed } from '../../../../lib/api/handler';
import { getCustomer } from '../../../../lib/api/reads';

export const GET = apiRoute({
  scope: 'read',
  handle: async ({ params }) => ({ body: { data: await getCustomer(decodeURIComponent(params.id || '')) } }),
});

export const ALL = methodNotAllowed;

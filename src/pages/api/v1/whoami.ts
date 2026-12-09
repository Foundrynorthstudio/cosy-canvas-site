import { apiRoute, methodNotAllowed } from '../../../lib/api/handler';

export const GET = apiRoute({
  scope: 'read',
  handle: ({ principal }) => ({ body: { data: { key_id: principal.keyId, scope: principal.scope } } }),
});

export const ALL = methodNotAllowed;

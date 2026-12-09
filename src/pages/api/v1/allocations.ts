import { apiRoute, methodNotAllowed } from '../../../lib/api/handler';
import { allocateKitBody } from '../../../lib/api/schemas';
import { allocateKitProvisional } from '../../../lib/api/writes';

export const POST = apiRoute({
  scope: 'write',
  body: allocateKitBody,
  handle: async ({ principal, body }) => {
    const { status, ...result } = await allocateKitProvisional(principal, body);
    return { status, body: result };
  },
});

export const ALL = methodNotAllowed;

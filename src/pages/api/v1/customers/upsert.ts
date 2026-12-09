import { apiRoute, methodNotAllowed } from '../../../../lib/api/handler';
import { upsertCustomerBody } from '../../../../lib/api/schemas';
import { upsertCustomer } from '../../../../lib/api/writes';

export const POST = apiRoute({
  scope: 'write',
  body: upsertCustomerBody,
  handle: async ({ principal, body }) => {
    const { status, ...result } = await upsertCustomer(principal, body);
    return { status, body: result };
  },
});

export const ALL = methodNotAllowed;

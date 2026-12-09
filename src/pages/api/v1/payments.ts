import { apiRoute, methodNotAllowed } from '../../../lib/api/handler';
import { listPayments } from '../../../lib/api/reads';
import { paymentsQuery, recordPaymentBody } from '../../../lib/api/schemas';
import { recordPayment } from '../../../lib/api/writes';

export const GET = apiRoute({
  scope: 'read',
  query: paymentsQuery,
  handle: async ({ query }) => ({ body: await listPayments(query) }),
});

export const POST = apiRoute({
  scope: 'write',
  body: recordPaymentBody,
  handle: async ({ principal, body }) => {
    const { status, ...result } = await recordPayment(principal, body);
    return { status, body: result };
  },
});

export const ALL = methodNotAllowed;

import { apiRoute, methodNotAllowed } from '../../../../lib/api/handler';
import { listEnquiries } from '../../../../lib/api/reads';
import { createEnquiryBody, enquiriesQuery } from '../../../../lib/api/schemas';
import { createEnquiry } from '../../../../lib/api/writes';

export const GET = apiRoute({
  scope: 'read',
  query: enquiriesQuery,
  handle: async ({ query }) => ({ body: await listEnquiries(query) }),
});

export const POST = apiRoute({
  scope: 'write',
  body: createEnquiryBody,
  handle: async ({ principal, body }) => ({ status: 201, body: await createEnquiry(principal, body) }),
});

export const ALL = methodNotAllowed;

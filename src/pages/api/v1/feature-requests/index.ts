import { apiRoute, methodNotAllowed } from '../../../../lib/api/handler';
import { listFeatureRequests } from '../../../../lib/api/reads';
import { createFeatureRequestBody, featureRequestsQuery } from '../../../../lib/api/schemas';
import { createFeatureRequest } from '../../../../lib/api/writes';

export const GET = apiRoute({
  scope: 'read',
  query: featureRequestsQuery,
  handle: async ({ query }) => ({ body: await listFeatureRequests(query) }),
});

export const POST = apiRoute({
  scope: 'write',
  body: createFeatureRequestBody,
  handle: async ({ principal, body }) => {
    const { status, ...result } = await createFeatureRequest(principal, body);
    return { status, body: result };
  },
});

export const ALL = methodNotAllowed;

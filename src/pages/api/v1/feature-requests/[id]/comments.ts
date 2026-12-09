import { badRequest } from '../../../../../lib/api/errors';
import { apiRoute, methodNotAllowed } from '../../../../../lib/api/handler';
import { featureRequestCommentBody, featureRequestId } from '../../../../../lib/api/schemas';
import { commentOnFeatureRequest } from '../../../../../lib/api/writes';

export const POST = apiRoute({
  scope: 'write',
  body: featureRequestCommentBody,
  handle: async ({ principal, params, body }) => {
    const id = featureRequestId.safeParse(params.id);
    if (!id.success) throw badRequest('Feature request ids look like FR-0001.');
    const { status, ...result } = await commentOnFeatureRequest(principal, id.data, body);
    return { status, body: result };
  },
});

export const ALL = methodNotAllowed;

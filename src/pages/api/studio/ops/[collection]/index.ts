import type { APIRoute } from 'astro';
import { opsFailure, opsJson, readJsonBody } from '../../../../../lib/ops-api';
import { createRecord, isOpsCollection, mutateOps } from '../../../../../lib/ops-store';

export const POST: APIRoute = async ({ params, request }) => {
  const collection = params.collection || '';
  if (!isOpsCollection(collection)) return opsJson({ error: 'Unknown collection' }, 404);
  try {
    const data = await readJsonBody(request);
    const record = await mutateOps((store) => createRecord(store, collection, data));
    return opsJson({ record }, 201);
  } catch (error) {
    return opsFailure(error);
  }
};

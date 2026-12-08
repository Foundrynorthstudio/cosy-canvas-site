import type { APIRoute } from 'astro';
import { opsFailure, opsJson, readJsonBody } from '../../../../../lib/ops-api';
import { deleteRecord, isOpsCollection, mutateOps, updateRecord } from '../../../../../lib/ops-store';

export const PUT: APIRoute = async ({ params, request }) => {
  const collection = params.collection || '';
  const id = params.id || '';
  if (!isOpsCollection(collection) || !id) return opsJson({ error: 'Not found' }, 404);
  try {
    const data = await readJsonBody(request);
    const record = await mutateOps((store) => updateRecord(store, collection, id, data));
    return opsJson({ record });
  } catch (error) {
    return opsFailure(error);
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const collection = params.collection || '';
  const id = params.id || '';
  if (!isOpsCollection(collection) || !id) return opsJson({ error: 'Not found' }, 404);
  try {
    await mutateOps((store) => deleteRecord(store, collection, id));
    return opsJson({ ok: true });
  } catch (error) {
    return opsFailure(error);
  }
};

import type { APIRoute } from 'astro';
import { opsFailure, opsJson, readJsonBody } from '../../../../../lib/ops-api';
import { createRecord, mutateOps } from '../../../../../lib/ops-store';

/** Create a job, optionally creating its client in the same write. */
export const POST: APIRoute = async ({ request }) => {
  try {
    const data = await readJsonBody(request);
    const record = await mutateOps((store) => {
      const newClientName = String(data.newClientName || '').trim();
      let clientId = String(data.clientId || '');
      if (newClientName) {
        const client = createRecord(store, 'clients', {
          name: newClientName,
          email: data.newClientEmail,
          phone: data.newClientPhone,
          source: data.newClientSource,
        });
        clientId = client.id;
      }
      return createRecord(store, 'jobs', { ...data, clientId });
    });
    return opsJson({ record, redirect: `/studio/ops/jobs/${encodeURIComponent(record.id)}` }, 201);
  } catch (error) {
    return opsFailure(error);
  }
};

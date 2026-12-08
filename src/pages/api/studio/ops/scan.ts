import type { APIRoute } from 'astro';
import { completeMaintenance, scanIn, scanOut, scanSwap } from '../../../../lib/ops-assets';
import { opsFailure, opsJson, readJsonBody } from '../../../../lib/ops-api';
import { OpsError, mutateOps } from '../../../../lib/ops-store';
import { parseStudioSession, STUDIO_COOKIE } from '../../../../lib/journal-auth';
import type { MaintenanceAction, ReturnCheck } from '../../../../lib/ops-types';

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const session = parseStudioSession(cookies.get(STUDIO_COOKIE)?.value);
    if (!session) return opsJson({ error: 'Unauthorised' }, 401);

    const body = await readJsonBody(request);
    const action = String(body.action || '');
    const actor = session.name || session.email || 'Studio';

    const result = await mutateOps((store) => {
      if (action === 'out') {
        return scanOut(store, {
          actor,
          jobId: String(body.jobId || ''),
          assetId: body.assetId ? String(body.assetId) : undefined,
          kitId: body.kitId ? String(body.kitId) : undefined,
          note: String(body.note || ''),
          vehicleId: String(body.vehicleId || ''),
        });
      }
      if (action === 'in') {
        return scanIn(store, {
          actor,
          assetId: body.assetId ? String(body.assetId) : undefined,
          kitId: body.kitId ? String(body.kitId) : undefined,
          returnCheck: String(body.returnCheck || '') as ReturnCheck,
          note: String(body.note || ''),
          photoUrls: String(body.photoUrls || ''),
          location: String(body.location || ''),
          retiredReason: String(body.retiredReason || ''),
        });
      }
      if (action === 'swap') {
        return scanSwap(store, {
          actor,
          jobId: String(body.jobId || ''),
          fromAssetId: String(body.fromAssetId || ''),
          toAssetId: String(body.toAssetId || ''),
          note: String(body.note || ''),
        });
      }
      if (action === 'maintenance') {
        return {
          log: completeMaintenance(store, {
            assetId: String(body.assetId || ''),
            action: String(body.maintenanceAction || 'inspected') as MaintenanceAction,
            who: actor,
            cost: Number(body.cost || 0),
            notes: String(body.note || ''),
            photoUrls: String(body.photoUrls || ''),
            markReady: body.markReady === true || body.markReady === 'true',
          }),
        };
      }
      throw new OpsError('Unknown scan action.');
    });

    return opsJson({ ok: true, ...result });
  } catch (error) {
    return opsFailure(error);
  }
};

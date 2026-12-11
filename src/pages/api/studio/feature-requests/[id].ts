import type { APIRoute } from 'astro';
import { updateDevRequest } from '../../../../lib/dev-sync';
import {
  FEATURE_REQUEST_AREAS,
  FEATURE_REQUEST_PRIORITIES,
  FEATURE_REQUEST_STATUSES,
  type FeatureRequestArea,
  type FeatureRequestPriority,
  type FeatureRequestStatus,
  type WorkPlanStep,
} from '../../../../lib/feature-request-store';
import { sessionFromCookies } from '../../../../lib/studio-access';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const isStatus = (value: unknown): value is FeatureRequestStatus =>
  typeof value === 'string' && (FEATURE_REQUEST_STATUSES as readonly string[]).includes(value);

const isPriority = (value: unknown): value is FeatureRequestPriority =>
  typeof value === 'string' && (FEATURE_REQUEST_PRIORITIES as readonly string[]).includes(value);

const isArea = (value: unknown): value is FeatureRequestArea =>
  typeof value === 'string' && (FEATURE_REQUEST_AREAS as readonly string[]).includes(value);

function parseWorkPlan(raw: unknown): WorkPlanStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 240) : '';
      if (!text) return null;
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 40) : `step-${idx + 1}`;
      return { id, text, done: Boolean(rec.done) };
    })
    .filter((step): step is WorkPlanStep => step !== null)
    .slice(0, 25);
}

export const POST: APIRoute = async ({ params, request, cookies }) => {
  const session = await sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: 'Admin access required.' }, 403);

  const id = params.id || '';
  if (!/^FR-\d{4,}$/.test(id)) return json({ error: 'Invalid request id.' }, 400);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const status = body.status !== undefined ? body.status : undefined;
  if (status !== undefined && !isStatus(status)) return json({ error: 'Invalid status.' }, 400);

  const priority = body.priority !== undefined ? body.priority : undefined;
  if (priority !== undefined && !isPriority(priority)) return json({ error: 'Invalid priority.' }, 400);

  const area = body.area !== undefined ? body.area : undefined;
  if (area !== undefined && !isArea(area)) return json({ error: 'Invalid area.' }, 400);

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 400) : '';
  const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';
  const workPlan = body.workPlan !== undefined ? parseWorkPlan(body.workPlan) : undefined;
  const commitSha =
    typeof body.commitSha === 'string' ? body.commitSha.trim().slice(0, 80) : undefined;
  const by =
    typeof body.by === 'string' && body.by.trim() ? body.by.trim().slice(0, 40) : 'Jeremie';

  if (
    !status &&
    !comment &&
    !priority &&
    !area &&
    workPlan === undefined &&
    commitSha === undefined
  ) {
    return json({ error: 'Provide a status, comment, workPlan, commitSha, priority, or area.' }, 400);
  }

  const { request: updated, sync } = await updateDevRequest(id, by, {
    ...(status ? { status } : {}),
    ...(note ? { note } : {}),
    ...(comment ? { comment } : {}),
    ...(priority ? { priority } : {}),
    ...(area ? { area } : {}),
    ...(workPlan !== undefined ? { workPlan } : {}),
    ...(commitSha !== undefined ? { commitSha } : {}),
  });

  if (!updated) return json({ error: 'Feature request not found.' }, 404);
  return json({ request: updated, sync });
};

import type { APIRoute } from 'astro';
import { createDevRequest, loadDevRequests } from '../../../../lib/dev-sync';
import {
  FEATURE_REQUEST_AREAS,
  FEATURE_REQUEST_KINDS,
  FEATURE_REQUEST_PRIORITIES,
  type FeatureRequestArea,
  type FeatureRequestKind,
  type FeatureRequestPriority,
} from '../../../../lib/feature-request-store';
import { sessionFromCookies } from '../../../../lib/studio-access';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const GET: APIRoute = async ({ cookies }) => {
  const session = await sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: 'Admin access required.' }, 403);
  const { requests, sync } = await loadDevRequests();
  return json({ requests, sync });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const session = await sessionFromCookies(cookies);
  if (!session || session.role !== 'admin') return json({ error: 'Admin access required.' }, 403);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const rawText = typeof body.rawText === 'string' ? body.rawText.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const problem = typeof body.problem === 'string' ? body.problem.trim() : '';
  const proposal = typeof body.proposal === 'string' ? body.proposal.trim() : '';
  const pageUrl = typeof body.pageUrl === 'string' ? body.pageUrl.trim() : '';
  const submittedBy =
    typeof body.submittedBy === 'string' && body.submittedBy.trim() ? body.submittedBy.trim().slice(0, 40) : 'Trystan';

  if (!rawText && !title) {
    return json({ error: 'Paste your request or enter a short title.' }, 400);
  }

  const area =
    typeof body.area === 'string' && (FEATURE_REQUEST_AREAS as readonly string[]).includes(body.area)
      ? (body.area as FeatureRequestArea)
      : 'studio';
  const kind =
    typeof body.kind === 'string' && (FEATURE_REQUEST_KINDS as readonly string[]).includes(body.kind)
      ? (body.kind as FeatureRequestKind)
      : 'feature';
  const priority =
    typeof body.priority === 'string' && (FEATURE_REQUEST_PRIORITIES as readonly string[]).includes(body.priority)
      ? (body.priority as FeatureRequestPriority)
      : 'important';

  const { request: created, sync } = await createDevRequest({
    title: title || undefined,
    rawText: rawText || undefined,
    problem: problem || undefined,
    proposal: proposal || undefined,
    area,
    kind,
    priority,
    pageUrl: pageUrl || undefined,
    submittedBy,
  });

  return json({ request: created, sync }, 201);
};

import { readJsonStore, writeJsonStore } from './cloud-kv';

export const FEATURE_REQUEST_AREAS = ['website', 'bookings', 'studio', 'ops', 'payments', 'kit', 'emails', 'other'] as const;
export const FEATURE_REQUEST_KINDS = ['feature', 'improvement', 'bug', 'content'] as const;
export const FEATURE_REQUEST_PRIORITIES = ['nice_to_have', 'important', 'urgent'] as const;
export const FEATURE_REQUEST_STATUSES = ['new', 'triaged', 'planned', 'in_progress', 'done', 'declined'] as const;

export type FeatureRequestArea = (typeof FEATURE_REQUEST_AREAS)[number];
export type FeatureRequestKind = (typeof FEATURE_REQUEST_KINDS)[number];
export type FeatureRequestPriority = (typeof FEATURE_REQUEST_PRIORITIES)[number];
export type FeatureRequestStatus = (typeof FEATURE_REQUEST_STATUSES)[number];

export const STATUS_LABELS: Record<FeatureRequestStatus, string> = {
  new: 'New',
  triaged: 'Triaged',
  planned: 'Planned',
  in_progress: 'In progress',
  done: 'Done',
  declined: 'Declined',
};

export interface FeatureRequestComment {
  at: string;
  author: string;
  text: string;
}

export interface FeatureRequestStatusChange {
  at: string;
  by: string;
  from: FeatureRequestStatus;
  to: FeatureRequestStatus;
  note?: string;
}

export type FeatureRequestSource = 'claude_mcp' | 'studio_ui';

export interface WorkPlanStep {
  id: string;
  text: string;
  done: boolean;
}

export interface FeatureRequest {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  problem: string;
  proposal: string;
  area: FeatureRequestArea;
  kind: FeatureRequestKind;
  priority: FeatureRequestPriority;
  submittedBy: string;
  /** Where the request originated (defaults to 'claude_mcp' for older records). */
  source?: FeatureRequestSource;
  /** Optional Studio/site path where the issue or idea was logged. */
  pageUrl?: string;
  /** Structured dev work plan steps built on the Dev Dashboard. */
  workPlan?: WorkPlanStep[];
  /** Commit SHA / deploy note attached when shipped. */
  commitSha?: string;
  status: FeatureRequestStatus;
  /** Append-only. */
  comments: FeatureRequestComment[];
  statusHistory: FeatureRequestStatusChange[];
}

interface FeatureRequestFile {
  requests: FeatureRequest[];
}

let writeChain: Promise<void> = Promise.resolve();

function enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
  const run = writeChain.then(work, work);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function sortNewestFirst(requests: FeatureRequest[]): FeatureRequest[] {
  return [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export async function getFeatureRequests(): Promise<FeatureRequest[]> {
  try {
    const data = await readJsonStore<FeatureRequestFile>('featureRequests');
    if (data && Array.isArray(data.requests)) return sortNewestFirst(data.requests);
  } catch (error) {
    console.error('Feature request store read failed.', error);
  }
  return [];
}

export async function countNewFeatureRequests(): Promise<number> {
  return (await getFeatureRequests()).filter((request) => request.status === 'new').length;
}

/** FR-0001, FR-0002, … never reused. */
export function nextFeatureRequestId(requests: FeatureRequest[]): string {
  const highest = requests.reduce((max, request) => Math.max(max, Number(request.id.replace(/^FR-/, '')) || 0), 0);
  return `FR-${String(highest + 1).padStart(4, '0')}`;
}

export interface StudioFeatureRequestUpdate {
  status?: FeatureRequestStatus;
  note?: string;
  comment?: string;
  priority?: FeatureRequestPriority;
  area?: FeatureRequestArea;
  workPlan?: WorkPlanStep[];
  commitSha?: string;
}

export interface StudioCreateFeatureRequestInput {
  title?: string;
  rawText?: string;
  problem?: string;
  proposal?: string;
  area?: FeatureRequestArea;
  kind?: FeatureRequestKind;
  priority?: FeatureRequestPriority;
  pageUrl?: string;
  submittedBy: string;
}

/** Smart parser for pasted WhatsApp lists, Claude notes, or quick raw text from Trystan. */
export function parseRawPastedRequest(raw: string): { title: string; problem: string; proposal: string } {
  const cleaned = raw.replace(/\r\n/g, '\n').trim();
  const lines = cleaned.split('\n').map((line) => line.trim()).filter(Boolean);
  const firstLine = (lines[0] || 'New Studio request').replace(/^[-*•\d.)\s]+/, '').trim();
  const title = firstLine.length > 110 ? `${firstLine.slice(0, 107).trim()}…` : firstLine;
  const rest = lines.slice(1).join('\n').trim();
  return {
    title: title.length >= 3 ? title : 'Studio feedback request',
    problem: rest || firstLine,
    proposal: rest || `Action requested by team: ${firstLine}`,
  };
}

/** Create a feature request directly from Cosy Studio UI (e.g. Trystan pasting notes or logging a bug). */
export async function createFeatureRequestFromStudio(
  input: StudioCreateFeatureRequestInput,
): Promise<FeatureRequest> {
  const parsed = input.rawText ? parseRawPastedRequest(input.rawText) : null;
  const title = (input.title?.trim() || parsed?.title || 'New request').slice(0, 120);
  const problem = (input.problem?.trim() || parsed?.problem || title).slice(0, 2000);
  const proposal = (input.proposal?.trim() || parsed?.proposal || problem).slice(0, 4000);
  const area: FeatureRequestArea =
    input.area && (FEATURE_REQUEST_AREAS as readonly string[]).includes(input.area) ? input.area : 'studio';
  const kind: FeatureRequestKind =
    input.kind && (FEATURE_REQUEST_KINDS as readonly string[]).includes(input.kind) ? input.kind : 'feature';
  const priority: FeatureRequestPriority =
    input.priority && (FEATURE_REQUEST_PRIORITIES as readonly string[]).includes(input.priority)
      ? input.priority
      : 'important';

  return mutateFeatureRequests((requests) => {
    const now = new Date().toISOString();
    const request: FeatureRequest = {
      id: nextFeatureRequestId(requests),
      createdAt: now,
      updatedAt: now,
      title,
      problem,
      proposal,
      area,
      kind,
      priority,
      submittedBy: input.submittedBy.trim() || 'Studio',
      source: 'studio_ui',
      ...(input.pageUrl?.trim() ? { pageUrl: input.pageUrl.trim().slice(0, 200) } : {}),
      workPlan: [],
      status: 'new',
      comments: [],
      statusHistory: [],
    };
    requests.push(request);
    return request;
  });
}

/** Build a ready-to-paste Cursor work-plan prompt for any feature request. */
export function buildCursorWorkPlanPrompt(request: FeatureRequest): string {
  const lines = [
    `Implement Cosy Canvas feature request ${request.id}: ${request.title}`,
    '',
    `Area: ${request.area} | Kind: ${request.kind} | Priority: ${request.priority} | Source: ${request.source === 'studio_ui' ? 'Studio UI' : 'Claude MCP'} (${request.submittedBy})`,
    ...(request.pageUrl ? [`Page / Route: ${request.pageUrl}`] : []),
    '',
    '## Problem',
    request.problem,
    '',
    '## Proposed Change',
    request.proposal,
  ];
  if (request.workPlan && request.workPlan.length > 0) {
    lines.push('', '## Work Plan Checklist');
    for (const step of request.workPlan) {
      lines.push(`- [${step.done ? 'x' : ' '}] ${step.text}`);
    }
  }
  if (request.comments.length > 0) {
    lines.push('', '## Discussion & Context');
    for (const c of request.comments) {
      lines.push(`- ${c.author}: ${c.text}`);
    }
  }
  lines.push(
    '',
    '## Ship Checklist',
    '1. Implement cleanly in the Astro codebase, keeping existing tests passing.',
    '2. Run `npm test` and `npm run build` and verify in browser.',
    `3. Once ready to push & deploy, mark ${request.id} as Done on the Dev Dashboard with the commit SHA so Trystan sees it live.`,
  );
  return lines.join('\n');
}

/** Studio triage: status changes are recorded in statusHistory, comments are appended. Null if not found. */
export async function updateFeatureRequestFromStudio(
  id: string,
  by: string,
  update: StudioFeatureRequestUpdate,
): Promise<FeatureRequest | null> {
  return mutateFeatureRequests((requests) => {
    const request = requests.find((entry) => entry.id === id);
    if (!request) return null;
    const now = new Date().toISOString();
    if (update.status && update.status !== request.status) {
      request.statusHistory = [
        ...request.statusHistory,
        { at: now, by, from: request.status, to: update.status, ...(update.note ? { note: update.note } : {}) },
      ];
      request.status = update.status;
    }
    if (update.comment) request.comments = [...request.comments, { at: now, author: by, text: update.comment }];
    if (update.priority) request.priority = update.priority;
    if (update.area) request.area = update.area;
    if (update.workPlan !== undefined) request.workPlan = update.workPlan;
    if (update.commitSha !== undefined) request.commitSha = update.commitSha;
    request.updatedAt = now;
    return request;
  });
}

/**
 * Read-modify-write the whole list under the write queue. `work` mutates requests in place; if it
 * throws, nothing is saved. There is deliberately no delete.
 */
export async function mutateFeatureRequests<T>(work: (requests: FeatureRequest[]) => T | Promise<T>): Promise<T> {
  return enqueueWrite(async () => {
    const requests = await getFeatureRequests();
    const result = await work(requests);
    const ok = await writeJsonStore('featureRequests', { requests: sortNewestFirst(requests) });
    if (!ok) throw new Error('Could not save feature requests.');
    return result;
  });
}

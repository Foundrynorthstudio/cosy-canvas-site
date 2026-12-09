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

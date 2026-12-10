import { randomUUID } from 'node:crypto';
import { readJsonStore, writeJsonStore } from './cloud-kv';

export interface GuestDiscount {
  id: string;
  label: string;
  code: string;
  percent: number | null;
  amountGbp: number | null;
  notes: string;
  active: boolean;
  createdAt: string;
}

export interface GuestRecommendation {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  createdBy: string;
}

export interface GuestCommsEntry {
  id: string;
  subject: string;
  body: string;
  channel: 'email' | 'phone' | 'note';
  sentAt: string;
  createdBy: string;
  relatedBookingRef: string;
}

/**
 * One movement on a guest's credit balance. Positive amounts are credit added (earned or manual),
 * negative amounts are credit used. `ref` makes webhook and claim writes idempotent.
 */
export interface GuestCreditEntry {
  id: string;
  kind: 'referral_reward' | 'rebook_offer' | 'manual' | 'used';
  amountGbp: number;
  createdAt: string;
  /** Only set on earned credit. Expired credit stops counting towards the balance. */
  expiresAt?: string;
  ref: string;
  note: string;
  createdBy: string;
}

export interface GuestProfile {
  email: string;
  preferredName: string;
  relationshipNotes: string;
  tags: string[];
  discounts: GuestDiscount[];
  recommendations: GuestRecommendation[];
  comms: GuestCommsEntry[];
  /** Shareable referral code (friends get a discount, this guest gets credit). Empty until first needed. */
  referralCode: string;
  /** Referral code this guest used on a paid booking. Only one referral per guest. */
  referredBy: string;
  credits: GuestCreditEntry[];
  createdAt: string;
  updatedAt: string;
}

interface GuestStoreFile {
  profiles: GuestProfile[];
}

let writeChain: Promise<void> = Promise.resolve();

export function normalizeGuestEmail(email: string): string {
  return email.trim().toLowerCase();
}

function emptyProfile(email: string): GuestProfile {
  const now = new Date().toISOString();
  return {
    email: normalizeGuestEmail(email),
    preferredName: '',
    relationshipNotes: '',
    tags: [],
    discounts: [],
    recommendations: [],
    comms: [],
    referralCode: '',
    referredBy: '',
    credits: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** Fills fields added after a profile was first saved, so older records still read correctly. */
export function normalizeProfile(profile: GuestProfile): GuestProfile {
  return {
    ...profile,
    referralCode: profile.referralCode ?? '',
    referredBy: profile.referredBy ?? '',
    credits: Array.isArray(profile.credits) ? profile.credits : [],
  };
}

/**
 * Locked read-modify-write for one guest account. Creates the profile if missing.
 * `work` returns the next profile, or null to leave the stored record unchanged.
 */
export async function mutateGuestAccount(
  email: string,
  work: (profile: GuestProfile) => GuestProfile | null,
): Promise<GuestProfile | null> {
  return enqueueWrite(async () => {
    const key = normalizeGuestEmail(email);
    if (!key) throw new Error('Guest email required');
    const profiles = (await loadProfiles()).map(normalizeProfile);
    const index = profiles.findIndex((profile) => profile.email === key);
    const base = index === -1 ? emptyProfile(key) : profiles[index];
    const next = work(base);
    if (!next) return index === -1 ? null : profiles[index];
    const saved: GuestProfile = { ...next, email: key, updatedAt: new Date().toISOString() };
    if (index === -1) profiles.unshift(saved);
    else profiles[index] = saved;
    await persist(profiles);
    return saved;
  });
}

export async function findGuestByReferralCode(code: string): Promise<GuestProfile | null> {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return null;
  const profiles = await loadProfiles();
  return profiles.map(normalizeProfile).find((profile) => profile.referralCode === wanted) ?? null;
}

export async function getNormalizedGuestProfile(email: string): Promise<GuestProfile> {
  return normalizeProfile(await getGuestProfile(email));
}

export async function listGuestProfilesWithCredit(): Promise<GuestProfile[]> {
  return (await loadProfiles()).map(normalizeProfile).filter((profile) => profile.credits.length > 0);
}

async function loadProfiles(): Promise<GuestProfile[]> {
  try {
    const data = await readJsonStore<GuestStoreFile>('guests');
    if (data && Array.isArray(data.profiles)) return data.profiles;
  } catch (error) {
    console.error('[guest-store] read failed', error);
  }
  return [];
}

async function persist(profiles: GuestProfile[]): Promise<void> {
  await writeJsonStore('guests', { profiles });
}

function enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
  const run = writeChain.then(work, work);
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function getAllGuestProfiles(): Promise<GuestProfile[]> {
  return loadProfiles();
}

export async function getGuestProfile(email: string): Promise<GuestProfile> {
  const key = normalizeGuestEmail(email);
  const profiles = await loadProfiles();
  return profiles.find((profile) => profile.email === key) || emptyProfile(key);
}

export type GuestProfilePatch = Partial<
  Pick<GuestProfile, 'preferredName' | 'relationshipNotes' | 'tags' | 'discounts' | 'recommendations' | 'comms'>
>;

export async function upsertGuestProfile(email: string, patch: GuestProfilePatch): Promise<GuestProfile> {
  return enqueueWrite(async () => {
    const key = normalizeGuestEmail(email);
    if (!key) throw new Error('Guest email required');
    const profiles = await loadProfiles();
    const index = profiles.findIndex((profile) => profile.email === key);
    const now = new Date().toISOString();
    const base = index === -1 ? emptyProfile(key) : profiles[index];
    const next: GuestProfile = {
      ...base,
      preferredName: patch.preferredName !== undefined ? String(patch.preferredName) : base.preferredName,
      relationshipNotes:
        patch.relationshipNotes !== undefined ? String(patch.relationshipNotes) : base.relationshipNotes,
      tags: patch.tags !== undefined ? normalizeTags(patch.tags) : base.tags,
      discounts: patch.discounts !== undefined ? normalizeDiscounts(patch.discounts) : base.discounts,
      recommendations:
        patch.recommendations !== undefined
          ? normalizeRecommendations(patch.recommendations)
          : base.recommendations,
      comms: patch.comms !== undefined ? normalizeComms(patch.comms) : base.comms,
      updatedAt: now,
    };
    if (index === -1) profiles.unshift(next);
    else profiles[index] = next;
    await persist(profiles);
    return next;
  });
}

function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
}

function normalizeDiscounts(items: GuestDiscount[]): GuestDiscount[] {
  return items.map((item) => ({
    id: item.id || randomUUID(),
    label: String(item.label || '').trim(),
    code: String(item.code || '').trim(),
    percent: item.percent == null || Number.isNaN(Number(item.percent)) ? null : Number(item.percent),
    amountGbp:
      item.amountGbp == null || Number.isNaN(Number(item.amountGbp)) ? null : Number(item.amountGbp),
    notes: String(item.notes || '').trim(),
    active: Boolean(item.active),
    createdAt: item.createdAt || new Date().toISOString(),
  }));
}

function normalizeRecommendations(items: GuestRecommendation[]): GuestRecommendation[] {
  return items.map((item) => ({
    id: item.id || randomUUID(),
    title: String(item.title || '').trim(),
    body: String(item.body || '').trim(),
    createdAt: item.createdAt || new Date().toISOString(),
    createdBy: String(item.createdBy || '').trim(),
  }));
}

function normalizeComms(items: GuestCommsEntry[]): GuestCommsEntry[] {
  return items
    .map((item) => {
      const channel: GuestCommsEntry['channel'] =
        item.channel === 'phone' || item.channel === 'note' ? item.channel : 'email';
      return {
        id: item.id || randomUUID(),
        subject: String(item.subject || '').trim(),
        body: String(item.body || '').trim(),
        channel,
        sentAt: item.sentAt || new Date().toISOString(),
        createdBy: String(item.createdBy || '').trim(),
        relatedBookingRef: String(item.relatedBookingRef || '').trim(),
      };
    })
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

export function newDiscount(partial: Partial<GuestDiscount> = {}): GuestDiscount {
  return {
    id: randomUUID(),
    label: partial.label || '',
    code: partial.code || '',
    percent: partial.percent ?? null,
    amountGbp: partial.amountGbp ?? null,
    notes: partial.notes || '',
    active: partial.active ?? true,
    createdAt: new Date().toISOString(),
  };
}

export function newRecommendation(partial: Partial<GuestRecommendation> = {}): GuestRecommendation {
  return {
    id: randomUUID(),
    title: partial.title || '',
    body: partial.body || '',
    createdAt: new Date().toISOString(),
    createdBy: partial.createdBy || '',
  };
}

export function newCommsEntry(partial: Partial<GuestCommsEntry> = {}): GuestCommsEntry {
  return {
    id: randomUUID(),
    subject: partial.subject || '',
    body: partial.body || '',
    channel: partial.channel || 'email',
    sentAt: partial.sentAt || new Date().toISOString(),
    createdBy: partial.createdBy || '',
    relatedBookingRef: partial.relatedBookingRef || '',
  };
}

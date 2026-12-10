import { randomUUID } from 'node:crypto';
import { getCloudflareEnv } from './cloud-kv';
import { mutateCollection, readCollection } from './json-collection';

export const PHOTO_KINDS = ['guest', 'couple'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export const PHOTO_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type PhotoStatus = (typeof PHOTO_STATUSES)[number];

/** Photo metadata lives in KV; the image bytes live in R2 under `r2Key`. Only `approved` photos are public. */
export interface GuestPhoto {
  id: string;
  kind: PhotoKind;
  status: PhotoStatus;
  bookingRef: string;
  email: string;
  name: string;
  /** Tent label from the QR card (guest photos). Empty for couple photos. */
  tent: string;
  caption: string;
  /** Guest ticked "OK to use on the website and social media". Required before approval. */
  marketingConsent: boolean;
  contentType: string;
  sizeBytes: number;
  r2Key: string;
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;

export type ImageSniff = { ok: true; contentType: string } | { ok: false };

/** Checks the file's signature bytes, so a renamed file or HTML cannot pass as an image. */
export function sniffImage(bytes: Uint8Array): ImageSniff {
  const at = (offset: number, text: string) =>
    text.split('').every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: true, contentType: 'image/jpeg' };
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && at(1, 'PNG')) return { ok: true, contentType: 'image/png' };
  if (bytes.length >= 12 && at(0, 'RIFF') && at(8, 'WEBP')) return { ok: true, contentType: 'image/webp' };
  if (bytes.length >= 12 && at(4, 'ftyp')) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    if (['heic', 'heix', 'mif1', 'msf1', 'heim', 'heis'].includes(brand)) {
      return { ok: true, contentType: 'image/heic' };
    }
  }
  return { ok: false };
}

interface PhotoBucket {
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
  delete(key: string): Promise<unknown>;
}

/** The R2 bucket, or null until the PHOTOS binding is added to wrangler.jsonc. */
export async function photoBucket(): Promise<PhotoBucket | null> {
  const env = await getCloudflareEnv();
  const bucket = env?.PHOTOS as PhotoBucket | undefined;
  return bucket && typeof bucket.put === 'function' ? bucket : null;
}

export async function storePhotoBytes(photo: GuestPhoto, bytes: Uint8Array): Promise<void> {
  const bucket = await photoBucket();
  if (!bucket) throw new Error('Photo storage is not set up yet.');
  await bucket.put(photo.r2Key, bytes, { httpMetadata: { contentType: photo.contentType } });
}

export async function createGuestPhoto(input: Omit<GuestPhoto, 'id' | 'status' | 'createdAt' | 'r2Key'>): Promise<GuestPhoto> {
  return mutateCollection<GuestPhoto, GuestPhoto>('guestPhotos', (items) => {
    const id = `ph_${randomUUID().slice(0, 12)}`;
    const photo: GuestPhoto = {
      ...input,
      id,
      status: 'pending',
      createdAt: new Date().toISOString(),
      r2Key: `photos/${id}`,
    };
    return { items: [photo, ...items].slice(0, 5000), result: photo };
  });
}

export async function listGuestPhotos(): Promise<GuestPhoto[]> {
  const items = await readCollection<GuestPhoto>('guestPhotos');
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getGuestPhoto(id: string): Promise<GuestPhoto | null> {
  return (await readCollection<GuestPhoto>('guestPhotos')).find((photo) => photo.id === id) ?? null;
}

export async function setGuestPhotoStatus(
  id: string,
  status: PhotoStatus,
  by: string,
): Promise<GuestPhoto | null> {
  return mutateCollection<GuestPhoto, GuestPhoto | null>('guestPhotos', (items) => {
    const index = items.findIndex((photo) => photo.id === id);
    if (index === -1) return { items, result: null };
    const next: GuestPhoto = { ...items[index], status, reviewedAt: new Date().toISOString(), reviewedBy: by };
    const copy = [...items];
    copy[index] = next;
    return { items: copy, result: next };
  });
}

/** Approval is refused unless the uploader ticked consent to use the photo publicly (both kinds). */
export function canApprove(photo: GuestPhoto): boolean {
  return photo.marketingConsent;
}

export async function countPendingPhotos(): Promise<number> {
  return (await readCollection<GuestPhoto>('guestPhotos')).filter((photo) => photo.status === 'pending').length;
}

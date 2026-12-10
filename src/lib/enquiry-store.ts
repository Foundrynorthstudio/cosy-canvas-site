import { randomUUID } from 'node:crypto';
import { mutateCollection, readCollection } from './json-collection';

export const ENQUIRY_TYPES = ['camping', 'kids_party', 'event', 'other'] as const;
export type EnquiryType = (typeof ENQUIRY_TYPES)[number];

export const ENQUIRY_TYPE_LABELS: Record<EnquiryType, string> = {
  camping: 'Camping',
  kids_party: 'Kids party',
  event: 'Event or wedding',
  other: 'Something else',
};

export const ENQUIRY_STATUSES = ['new', 'handled', 'archived'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

export interface Enquiry {
  id: string;
  createdAt: string;
  name: string;
  email: string;
  phone: string;
  type: EnquiryType;
  /** Free text: dates, location, tent or guest numbers, anything useful. */
  message: string;
  /** Page the form was sent from, e.g. /camping-hire. */
  page: string;
  status: EnquiryStatus;
  handledAt?: string;
  handledBy?: string;
}

export interface NewEnquiry {
  name: string;
  email: string;
  phone: string;
  type: EnquiryType;
  message: string;
  page: string;
}

export async function addEnquiry(input: NewEnquiry): Promise<Enquiry> {
  return mutateCollection<Enquiry, Enquiry>('enquiries', (items) => {
    const enquiry: Enquiry = {
      id: `enq_${randomUUID().slice(0, 12)}`,
      createdAt: new Date().toISOString(),
      status: 'new',
      ...input,
    };
    return { items: [enquiry, ...items].slice(0, 2000), result: enquiry };
  });
}

export async function listEnquiries(): Promise<Enquiry[]> {
  const items = await readCollection<Enquiry>('enquiries');
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function countNewEnquiries(): Promise<number> {
  return (await readCollection<Enquiry>('enquiries')).filter((e) => e.status === 'new').length;
}

export async function setEnquiryStatus(id: string, status: EnquiryStatus, by: string): Promise<Enquiry | null> {
  return mutateCollection<Enquiry, Enquiry | null>('enquiries', (items) => {
    const index = items.findIndex((e) => e.id === id);
    if (index === -1) return { items, result: null };
    const next: Enquiry = {
      ...items[index],
      status,
      handledAt: status === 'new' ? undefined : new Date().toISOString(),
      handledBy: status === 'new' ? undefined : by,
    };
    const copy = [...items];
    copy[index] = next;
    return { items: copy, result: next };
  });
}

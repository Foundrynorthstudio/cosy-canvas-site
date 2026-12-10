import { mutateCollection, readCollection } from './json-collection';

export const CHECKOUT_STATUSES = ['open', 'paid', 'dismissed'] as const;
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number];

/** A guest reached Stripe checkout with their email but has not paid yet. Used for Trystan's manual follow-up. */
export interface StartedCheckout {
  bookingRef: string;
  status: CheckoutStatus;
  createdAt: string;
  updatedAt: string;
  name: string;
  email: string;
  phone: string;
  tentType: string;
  checkinDate: string;
  checkoutDate: string;
  campsiteLocation: string;
  depositAmount: number;
  nudgedAt?: string;
}

export interface NewStartedCheckout extends Omit<StartedCheckout, 'status' | 'createdAt' | 'updatedAt' | 'nudgedAt'> {}

const MAX_RECORDS = 1000;

export async function recordStartedCheckout(input: NewStartedCheckout): Promise<void> {
  await mutateCollection<StartedCheckout, null>('startedCheckouts', (items) => {
    const now = new Date().toISOString();
    const existing = items.find((item) => item.bookingRef === input.bookingRef);
    const next: StartedCheckout = existing
      ? { ...existing, ...input, updatedAt: now }
      : { ...input, status: 'open', createdAt: now, updatedAt: now };
    const rest = items.filter((item) => item.bookingRef !== input.bookingRef);
    return { items: [next, ...rest].slice(0, MAX_RECORDS), result: null };
  });
}

/** Called from the Stripe webhook once the booking is paid. Safe to call for unknown refs. */
export async function markCheckoutPaid(bookingRef: string): Promise<void> {
  if (!bookingRef) return;
  await mutateCollection<StartedCheckout, null>('startedCheckouts', (items) => {
    const now = new Date().toISOString();
    const next = items.map((item) =>
      item.bookingRef === bookingRef && item.status !== 'paid' ? { ...item, status: 'paid' as const, updatedAt: now } : item,
    );
    return { items: next, result: null };
  });
}

export async function setCheckoutStatus(
  bookingRef: string,
  action: 'nudged' | 'dismissed' | 'reopen',
): Promise<StartedCheckout | null> {
  return mutateCollection<StartedCheckout, StartedCheckout | null>('startedCheckouts', (items) => {
    const index = items.findIndex((item) => item.bookingRef === bookingRef);
    if (index === -1) return { items, result: null };
    const now = new Date().toISOString();
    const current = items[index];
    const next: StartedCheckout =
      action === 'nudged'
        ? { ...current, nudgedAt: now, updatedAt: now }
        : action === 'dismissed'
          ? { ...current, status: 'dismissed', updatedAt: now }
          : { ...current, status: 'open', updatedAt: now };
    const copy = [...items];
    copy[index] = next;
    return { items: copy, result: next };
  });
}

/** Open, unpaid checkouts, newest first. */
export async function listOpenStartedCheckouts(): Promise<StartedCheckout[]> {
  const items = await readCollection<StartedCheckout>('startedCheckouts');
  return items
    .filter((item) => item.status === 'open')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] || 'there';
}

/** Draft message for Trystan to copy into his own email or WhatsApp. Never sent automatically. */
export function draftNudge(checkout: StartedCheckout): string {
  const dates = checkout.checkinDate && checkout.checkoutDate ? ` for ${checkout.checkinDate} to ${checkout.checkoutDate}` : '';
  const tent = checkout.tentType ? ` (${checkout.tentType})` : '';
  return [
    `Hi ${firstName(checkout.name)},`,
    '',
    `It's Trystan from Cosy Canvas. You started booking a tent${tent}${dates} but didn't get to finish, so I wanted to check you're still keen.`,
    '',
    `If it's still what you want, you can pick it back up at https://cosycanvasco.com/booking, or just reply and I'll sort it for you.`,
    '',
    'Cheers,',
    'Trystan',
  ].join('\n');
}

export type BookingStatus =
  | 'confirmed'
  | 'balance_due'
  | 'paid_in_full'
  | 'cancelled'
  | 'refunded';

export interface BookingAddon {
  title: string;
  price: number;
}

export interface BookingRecord {
  bookingRef: string;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  campsiteLocation: string;
  specialRequests: string;
  internalNotes: string;
  checkinDate: string;
  checkoutDate: string;
  nights: number;
  guests: number;
  tentType: string;
  beddingTier: string;
  beddingPrice: number;
  addons: BookingAddon[];
  fulfillment: string;
  fulfillmentPrice: number;
  totalRentalPrice: number;
  depositPercent: number;
  depositAmount: number;
  securityDeposit: number;
  totalPaidToday: number;
  remainingBalance: number;
  balanceDueDate: string;
  amountRefunded: number;
  stripeSessionId: string;
  stripePaymentIntentId: string;
  stripeBalanceSessionId?: string;
  stripeSubscriptionId?: string;
  paymentPlan?: 'deposit' | 'instalment';
  instalmentMonthly?: number;
  instalmentCount?: number;
  paidInvoiceIds?: string[];
  emails: {
    confirmationAt?: string;
    welcomePackAt?: string;
    diyGuideAt?: string;
    balanceReminderAt?: string;
    kitHandoverAt?: string;
    conciergeConfirmAt?: string;
  };
  logistics?: BookingLogistics;
  kitOps?: KitInspection;
  eventSlug?: string;
  conciergeRequested?: boolean;
  concierge?: BookingConcierge;
  /** ISO timestamp when the guest agreed to Rat Race cancellation terms at checkout. */
  cancellationTermsAgreedAt?: string;
  partnerSiteKey?: string;
}

export interface BookingConcierge {
  requested: boolean;
  orderNotes: string;
  amountCharged: number;
  paid: boolean;
}

/**
 * Resolve structured concierge state for any booking, pulling in legacy flags,
 * special-request mentions (e.g. Morrisons), and Stripe concierge payment notes.
 */
export function resolveBookingConcierge(booking: BookingRecord): BookingConcierge {
  const existing = booking.concierge;
  const special = booking.specialRequests || '';
  const internal = booking.internalNotes || '';
  const mentionsConcierge = /morrisons|concierge/i.test(special);
  const paidMatch = internal.match(/morrisons concierge paid £([\d]+(?:\.\d{1,2})?)/i);
  const inferredPaidAmount = paidMatch ? Number(paidMatch[1]) || 0 : 0;

  const requested =
    existing !== undefined
      ? Boolean(existing.requested)
      : Boolean(booking.conciergeRequested || mentionsConcierge || paidMatch);

  let orderNotes = existing?.orderNotes ?? '';
  if (!orderNotes && requested && mentionsConcierge) {
    orderNotes = special.trim();
  }

  const amountCharged =
    existing !== undefined
      ? Number(existing.amountCharged) || 0
      : inferredPaidAmount;

  const paid =
    existing !== undefined
      ? Boolean(existing.paid)
      : Boolean(paidMatch);

  return {
    requested,
    orderNotes,
    amountCharged,
    paid,
  };
}

export interface BookingLogistics {
  pitchDetail: string;
  pitchW3w: string;
  accessNotes: string;
}

export type KitItemStatus = 'test' | 'pass' | 'fail';

export interface KitInspectionItem {
  sku: string;
  picked: boolean;
  inbound: KitItemStatus;
  note: string;
  photoName?: string;
}

export interface KitInspection {
  outboundAt?: string;
  outboundBy?: string;
  inboundAt?: string;
  inboundBy?: string;
  depositRefundedAt?: string;
  items: KitInspectionItem[];
}

export function isDiyFulfillment(fulfillment: string): boolean {
  return /diy|depot|pickup/i.test(fulfillment);
}

export function deriveBookingStatus(booking: BookingRecord): BookingStatus {
  if (booking.amountRefunded > 0 && booking.amountRefunded >= booking.totalPaidToday - 0.01) {
    return 'refunded';
  }
  if (booking.remainingBalance <= 0.01) return 'paid_in_full';
  if (booking.remainingBalance > 0) return 'balance_due';
  return 'confirmed';
}

export function statusLabel(status: BookingStatus): string {
  switch (status) {
    case 'paid_in_full':
      return 'Paid in full';
    case 'balance_due':
      return 'Balance due';
    case 'refunded':
      return 'Refunded';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Confirmed';
  }
}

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
  /** Set when a booking is cancelled without a refund. Cancelling never deletes the record. */
  manualStatus?: 'cancelled' | null;
  /** While set, scheduled and payment-triggered guest emails skip this booking until staff clear it. */
  autoMailHold?: AutoMailHold | null;
  agreementSigned?: boolean;
  /** Optional cold-night bed upgrade count. */
  coldNightBeds?: number;
  /** Dietary / allergy notes or treat swap instructions (flagged on pack list). */
  dietaryNotes?: string;
  /** Human-readable nearest-base travel working shown at checkout. */
  travelBreakdown?: string;
  agreementSignedAt?: string;
  nextStep?: string;
  /** Payments taken outside Stripe (Revolut, bank transfer, cash). */
  manualPayments?: ManualBookingPayment[];
  /** Live pitch / kit preparation stage synced between Ops Mission Control & Customer Trip Portal. */
  setupStage?: BookingSetupStage;
  setupUpdatedAt?: string;
  /** Short crew update shown on the customer's Trip Control Deck (e.g. "Pitched on #14 facing Ben Lomond"). */
  crewNote?: string;
  /** Optional photo URL of the pitched tent shown to the guest once pitched. */
  pitchPhotoUrl?: string;
  /** Self-service Online Check-In progress completed by the guest on /trip/[ref]. */
  checkin?: GuestCheckinState;
}

export type BookingSetupStage =
  | 'confirmed'
  | 'checkin_done'
  | 'packed'
  | 'en_route'
  | 'pitched'
  | 'depot_ready';

export interface GuestCheckinState {
  guestNames?: string[];
  guestsConfirmed?: boolean;
  dietaryConfirmed?: boolean;
  eta?: string;
  vehicleReg?: string;
  termsSignedAt?: string;
  updatedAt?: string;
}

export interface AutoMailHold {
  since: string;
  reason: string;
  by: string;
}

export type ManualPaymentMethod = 'revolut' | 'bank_transfer' | 'cash' | 'other';

export interface ManualBookingPayment {
  id: string;
  amount: number;
  method: ManualPaymentMethod;
  paidDate: string;
  reference: string;
  note: string;
  createdBy: string;
  createdAt: string;
}

/** Cancelled or held bookings must not receive automatic emails. */
export function autoMailBlocked(booking: BookingRecord): boolean {
  return booking.manualStatus === 'cancelled' || Boolean(booking.autoMailHold);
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
  if (booking.manualStatus === 'cancelled') return 'cancelled';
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

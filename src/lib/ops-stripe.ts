import type Stripe from 'stripe';
import { sendHtmlEmail } from './email';
import { opsEmailHtml } from './ops-mail';
import { formatDate, formatGbp, todayIso } from './ops-metrics';
import { getOpsStore, logJobActivity, mutateOps, OpsError } from './ops-store';
import { labelFor, PAYMENT_TYPES, type OpsJob, type OpsPayment, type OpsStore } from './ops-types';
import { getStripeAsync } from './stripe-client';

export const OPS_PAYMENT_METADATA_TYPE = 'ops_payment';

export type PaymentAction = 'send-invoice' | 'send-link' | 'remind' | 'mark-paid' | 'mark-unpaid' | 'cancel-stripe';

interface Loaded {
  payment: OpsPayment;
  job: OpsJob;
}

function load(store: OpsStore, paymentId: string): Loaded {
  const payment = store.payments.find((entry) => entry.id === paymentId);
  if (!payment) throw new OpsError('Payment not found.', 404);
  const job = store.jobs.find((entry) => entry.id === payment.jobId);
  if (!job) throw new OpsError('This payment has no job.', 409);
  return { payment, job };
}

async function requireStripe(): Promise<Stripe> {
  const stripe = await getStripeAsync();
  if (!stripe) throw new OpsError('Stripe keys are not configured.', 503);
  return stripe;
}

function pence(value: number): number {
  return Math.round((Number(value) || 0) * 100);
}

function lineDescription(payment: OpsPayment, job: OpsJob): string {
  return `${labelFor(PAYMENT_TYPES, payment.type)} · ${job.title} (${payment.invoiceNo})`;
}

function metadata(payment: OpsPayment, job: OpsJob): Record<string, string> {
  return { type: OPS_PAYMENT_METADATA_TYPE, paymentId: payment.id, jobId: job.id, invoiceNo: payment.invoiceNo };
}

function assertSendable(payment: OpsPayment) {
  if (payment.paidDate) throw new OpsError('This payment is already paid.');
  if (payment.type === 'refund') throw new OpsError('Refunds are paid out, not invoiced.');
  if (!payment.payerEmail) throw new OpsError('Add a payer email first.');
  if (pence(payment.amount) < 30) throw new OpsError('Stripe needs at least £0.30.');
}

async function findOrCreateCustomer(stripe: Stripe, payment: OpsPayment): Promise<string> {
  if (payment.stripeCustomerId) return payment.stripeCustomerId;
  const existing = await stripe.customers.list({ email: payment.payerEmail, limit: 1 });
  if (existing.data[0]) return existing.data[0].id;
  const customer = await stripe.customers.create({
    email: payment.payerEmail,
    name: payment.payer || undefined,
    metadata: { source: 'cosy-ops' },
  });
  return customer.id;
}

function dueUnix(payment: OpsPayment): number | undefined {
  if (!payment.dueDate || payment.dueDate <= todayIso()) return undefined;
  return Math.floor(new Date(`${payment.dueDate}T17:00:00Z`).getTime() / 1000);
}

async function save(paymentId: string, patch: Partial<OpsPayment>, activity: string) {
  await mutateOps((store) => {
    const { payment, job } = load(store, paymentId);
    Object.assign(payment, patch, { updatedAt: new Date().toISOString() });
    logJobActivity(store, job.id, activity);
  });
}

async function sendInvoice(paymentId: string): Promise<string> {
  const stripe = await requireStripe();
  const { payment, job } = load(await getOpsStore(), paymentId);
  assertSendable(payment);
  if (payment.stripePaymentLinkId) throw new OpsError('This payment already has a payment link. Cancel it first.');

  if (payment.stripeInvoiceId) {
    const existing = await stripe.invoices.retrieve(payment.stripeInvoiceId);
    if (existing.status !== 'open') throw new OpsError(`The Stripe invoice is ${existing.status}. Cancel it and send a new one.`);
    await stripe.invoices.sendInvoice(existing.id);
    await save(paymentId, { sentAt: new Date().toISOString() }, `Re-sent Stripe invoice for ${payment.invoiceNo}`);
    return `Invoice re-sent to ${payment.payerEmail}`;
  }

  const customer = await findOrCreateCustomer(stripe, payment);
  const due = dueUnix(payment);
  const invoice = await stripe.invoices.create({
    customer,
    collection_method: 'send_invoice',
    ...(due ? { due_date: due } : { days_until_due: 14 }),
    currency: 'gbp',
    description: lineDescription(payment, job),
    footer: 'The Cosy Canvas Co. · hello@cosycanvasco.com',
    metadata: metadata(payment, job),
    pending_invoice_items_behavior: 'exclude',
    auto_advance: false,
  });
  // Saved before finalising so a later failure still leaves a draft we can find and void.
  await save(paymentId, { stripeCustomerId: customer, stripeInvoiceId: invoice.id ?? '' }, `Drafted Stripe invoice for ${payment.invoiceNo}`);
  try {
    await stripe.invoiceItems.create({
      customer,
      invoice: invoice.id,
      amount: pence(payment.amount),
      currency: 'gbp',
      description: lineDescription(payment, job),
      metadata: metadata(payment, job),
    });
    const finalized = await stripe.invoices.finalizeInvoice(invoice.id ?? '');
    await stripe.invoices.sendInvoice(finalized.id ?? '');
    await save(
      paymentId,
      {
        hostedInvoiceUrl: finalized.hosted_invoice_url || '',
        method: 'stripe_invoice',
        sentAt: new Date().toISOString(),
        invoiceDate: payment.invoiceDate || todayIso(),
      },
      `Sent Stripe invoice ${payment.invoiceNo} to ${payment.payerEmail}`,
    );
  } catch (error) {
    await stripe.invoices.del(invoice.id ?? '').catch(() => undefined);
    await save(paymentId, { stripeInvoiceId: '' }, `Stripe invoice for ${payment.invoiceNo} failed and was removed`);
    throw error;
  }
  return `Stripe invoice sent to ${payment.payerEmail}`;
}

function linkEmail(payment: OpsPayment, job: OpsJob, url: string, reminder: boolean): { subject: string; text: string } {
  const name = (payment.payer || '').split(/\s+/)[0] || 'there';
  const what = `${labelFor(PAYMENT_TYPES, payment.type).toLowerCase()} for ${job.title}`;
  const due = payment.dueDate ? `, due ${formatDate(payment.dueDate)}` : '';
  return {
    subject: `${reminder ? 'Reminder: ' : ''}${labelFor(PAYMENT_TYPES, payment.type)} for ${job.title} (${payment.invoiceNo})`,
    text: [
      `Hi ${name},`,
      reminder
        ? `Just a gentle reminder about the ${what}: ${formatGbp(payment.amount, true)}${due}. If you've already paid, thank you, and please ignore this.`
        : `Here's the secure payment link for the ${what}: ${formatGbp(payment.amount, true)}${due}.`,
      `Pay by card here: ${url}`,
      `Reference: ${payment.invoiceNo}`,
      `Any questions, just reply to this email.`,
      `Thanks,\nThe Cosy Canvas Co.`,
    ].join('\n\n'),
  };
}

async function emailLink(payment: OpsPayment, job: OpsJob, url: string, reminder: boolean) {
  const { subject, text } = linkEmail(payment, job, url, reminder);
  const result = await sendHtmlEmail({ to: payment.payerEmail, subject, html: opsEmailHtml(text) });
  if (!result.success) throw new OpsError(`The link was created but the email failed: ${result.error || 'unknown error'}`, 502);
}

async function sendLink(paymentId: string, origin: string): Promise<string> {
  const stripe = await requireStripe();
  const { payment, job } = load(await getOpsStore(), paymentId);
  assertSendable(payment);
  if (payment.stripeInvoiceId) throw new OpsError('This payment already has a Stripe invoice. Cancel it first.');

  if (payment.stripePaymentLinkId && payment.checkoutUrl) {
    await emailLink(payment, job, payment.checkoutUrl, false);
    await save(paymentId, { sentAt: new Date().toISOString() }, `Re-sent payment link for ${payment.invoiceNo}`);
    return `Link re-sent to ${payment.payerEmail}`;
  }

  const price = await stripe.prices.create({
    currency: 'gbp',
    unit_amount: pence(payment.amount),
    product_data: { name: lineDescription(payment, job), metadata: metadata(payment, job) },
  });
  const link = await stripe.paymentLinks.create({
    line_items: [{ price: price.id, quantity: 1 }],
    metadata: metadata(payment, job),
    payment_intent_data: { metadata: metadata(payment, job), description: lineDescription(payment, job) },
    after_completion: { type: 'redirect', redirect: { url: `${origin}/pay/thank-you?ref=${encodeURIComponent(payment.invoiceNo)}` } },
    restrictions: { completed_sessions: { limit: 1 } },
  });
  await save(
    paymentId,
    { stripePaymentLinkId: link.id, checkoutUrl: link.url, method: 'stripe_link', invoiceDate: payment.invoiceDate || todayIso() },
    `Created payment link for ${payment.invoiceNo}`,
  );
  await emailLink(payment, job, link.url, false);
  await save(paymentId, { sentAt: new Date().toISOString() }, `Emailed payment link ${payment.invoiceNo} to ${payment.payerEmail}`);
  return `Payment link sent to ${payment.payerEmail}`;
}

async function remind(paymentId: string): Promise<string> {
  const { payment, job } = load(await getOpsStore(), paymentId);
  if (payment.paidDate) throw new OpsError('Already paid.');
  if (payment.stripeInvoiceId) {
    const stripe = await requireStripe();
    await stripe.invoices.sendInvoice(payment.stripeInvoiceId);
  } else if (payment.checkoutUrl) {
    await emailLink(payment, job, payment.checkoutUrl, true);
  } else {
    throw new OpsError('Send an invoice or link first.');
  }
  await save(paymentId, { lastReminderAt: new Date().toISOString() }, `Reminder sent for ${payment.invoiceNo}`);
  return `Reminder sent to ${payment.payerEmail}`;
}

/** Close whatever Stripe object is open for this payment. `paidElsewhere` records it as paid out of band. */
async function closeStripe(payment: OpsPayment, paidElsewhere: boolean): Promise<void> {
  if (!payment.stripeInvoiceId && !payment.stripePaymentLinkId) return;
  const stripe = await requireStripe();
  if (payment.stripeInvoiceId) {
    const invoice = await stripe.invoices.retrieve(payment.stripeInvoiceId);
    if (invoice.status === 'draft') await stripe.invoices.del(payment.stripeInvoiceId);
    else if (invoice.status === 'open') {
      if (paidElsewhere) await stripe.invoices.pay(payment.stripeInvoiceId, { paid_out_of_band: true });
      else await stripe.invoices.voidInvoice(payment.stripeInvoiceId);
    }
  }
  if (payment.stripePaymentLinkId) {
    await stripe.paymentLinks.update(payment.stripePaymentLinkId, { active: false });
  }
}

async function markPaid(paymentId: string, data: Record<string, unknown>): Promise<string> {
  const { payment } = load(await getOpsStore(), paymentId);
  if (payment.paidDate) return `${payment.invoiceNo} is already paid`;
  const paidDate = typeof data.paidDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.paidDate) ? data.paidDate : todayIso();
  const method = typeof data.method === 'string' && data.method ? data.method : payment.method || 'bank_transfer';
  // Saved first so the invoice.paid webhook from paying out of band sees it as already paid.
  await save(paymentId, { paidDate, method: method as OpsPayment['method'] }, `Marked ${payment.invoiceNo} paid (${formatGbp(payment.amount)})`);
  try {
    await closeStripe(payment, true);
  } catch (error) {
    await save(paymentId, { paidDate: '', method: payment.method }, `Stripe refused closing ${payment.invoiceNo}; paid mark undone`);
    throw error;
  }
  return `${payment.invoiceNo} marked paid`;
}

async function markUnpaid(paymentId: string): Promise<string> {
  const { payment } = load(await getOpsStore(), paymentId);
  if (payment.stripeInvoiceId || payment.stripePaymentLinkId) throw new OpsError('Paid through Stripe. Refund it in Stripe instead.');
  await save(paymentId, { paidDate: '' }, `Cleared paid date on ${payment.invoiceNo}`);
  return `${payment.invoiceNo} marked unpaid`;
}

async function cancelStripe(paymentId: string): Promise<string> {
  const { payment } = load(await getOpsStore(), paymentId);
  if (payment.paidDate) throw new OpsError('Already paid. Refund it in Stripe instead.');
  await closeStripe(payment, false);
  const history = [payment.notes, `Cancelled Stripe ${payment.stripeInvoiceId || payment.stripePaymentLinkId} on ${todayIso()}`]
    .filter(Boolean)
    .join('\n');
  await save(
    paymentId,
    { stripeInvoiceId: '', hostedInvoiceUrl: '', stripePaymentLinkId: '', checkoutUrl: '', sentAt: '', notes: history },
    `Cancelled Stripe for ${payment.invoiceNo}`,
  );
  return 'Stripe invoice/link cancelled';
}

export async function runPaymentAction(
  paymentId: string,
  action: string,
  data: Record<string, unknown>,
  origin: string,
): Promise<string> {
  switch (action as PaymentAction) {
    case 'send-invoice':
      return sendInvoice(paymentId);
    case 'send-link':
      return sendLink(paymentId, origin);
    case 'remind':
      return remind(paymentId);
    case 'mark-paid':
      return markPaid(paymentId, data);
    case 'mark-unpaid':
      return markUnpaid(paymentId);
    case 'cancel-stripe':
      return cancelStripe(paymentId);
    default:
      throw new OpsError('Unknown payment action.');
  }
}

// ---------- webhook ----------

/** True when a Checkout session came from an Ops payment link. */
export async function isOpsCheckoutSession(session: Stripe.Checkout.Session): Promise<boolean> {
  if (session.metadata?.type === OPS_PAYMENT_METADATA_TYPE) return true;
  const linkId = typeof session.payment_link === 'string' ? session.payment_link : session.payment_link?.id;
  if (!linkId) return false;
  const store = await getOpsStore();
  return store.payments.some((payment) => payment.stripePaymentLinkId === linkId);
}

export function isOpsInvoice(invoice: Stripe.Invoice): boolean {
  return invoice.metadata?.type === OPS_PAYMENT_METADATA_TYPE;
}

async function capturePaid(match: (payment: OpsPayment) => boolean, paidPence: number, method: OpsPayment['method'], ref: string) {
  let linkToClose = '';
  await mutateOps((store) => {
    const payment = store.payments.find(match);
    if (!payment) {
      console.warn('[ops-stripe] paid event for unknown Ops payment', ref);
      return;
    }
    if (payment.paidDate) return;
    payment.paidDate = todayIso();
    payment.method = method;
    payment.updatedAt = new Date().toISOString();
    const expected = pence(payment.amount);
    const note = paidPence && paidPence !== expected ? ` (Stripe took ${formatGbp(paidPence / 100, true)}, expected ${formatGbp(payment.amount, true)})` : '';
    payment.notes = [payment.notes, `Paid via Stripe ${ref}${note}`].filter(Boolean).join('\n');
    logJobActivity(store, payment.jobId, `${payment.invoiceNo} paid through Stripe${note}`);
    linkToClose = payment.stripePaymentLinkId;
  });
  if (linkToClose) {
    const stripe = await getStripeAsync();
    await stripe?.paymentLinks.update(linkToClose, { active: false }).catch((error) => console.error('[ops-stripe] link deactivate failed', error));
  }
}

export async function captureOpsCheckout(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') return;
  const paymentId = session.metadata?.paymentId;
  const linkId = typeof session.payment_link === 'string' ? session.payment_link : session.payment_link?.id;
  await capturePaid(
    (payment) => (paymentId ? payment.id === paymentId : false) || (Boolean(linkId) && payment.stripePaymentLinkId === linkId),
    session.amount_total || 0,
    'stripe_link',
    session.id,
  );
}

export async function captureOpsInvoice(invoice: Stripe.Invoice): Promise<void> {
  const paymentId = invoice.metadata?.paymentId;
  await capturePaid(
    (payment) => (paymentId ? payment.id === paymentId : false) || payment.stripeInvoiceId === invoice.id,
    invoice.amount_paid || 0,
    'stripe_invoice',
    invoice.number || invoice.id || '',
  );
}

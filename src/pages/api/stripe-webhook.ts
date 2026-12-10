import type { APIRoute } from 'astro';
import Stripe from 'stripe';
import {
  capturePaidBooking,
  captureSubscriptionInvoice,
  ensurePayUpSubscriptionEnds,
} from '../../lib/booking-capture';
import { getStripeSecretKeyAsync } from '../../lib/stripe-client';
import { runtimeSecret } from '../../lib/cloud-kv';
import { sendMetaCapiPurchase } from '../../lib/meta-capi';
import { captureOpsCheckout, captureOpsInvoice, isOpsCheckoutSession, isOpsInvoice } from '../../lib/ops-stripe';
import { settleCheckoutCredit } from '../../lib/referrals';
import { markCheckoutPaid } from '../../lib/started-checkouts';

export const POST: APIRoute = async ({ request, url }) => {
  const stripeSecretKey = await getStripeSecretKeyAsync();
  const webhookSecret = await runtimeSecret('STRIPE_WEBHOOK_SECRET');

  if (!stripeSecretKey || stripeSecretKey.startsWith('sk_test_placeholder')) {
    return new Response(JSON.stringify({ error: 'Stripe keys not configured' }), { status: 400 });
  }

  const stripe = new Stripe(stripeSecretKey);
  const sig = request.headers.get('stripe-signature');

  let event: Stripe.Event;

  try {
    const rawBody = await request.text();

    if (!webhookSecret || webhookSecret.startsWith('whsec_placeholder')) {
      console.error('[Webhook] STRIPE_WEBHOOK_SECRET missing or placeholder');
      return new Response('Webhook secret not configured', { status: 500 });
    }
    if (!sig) {
      return new Response('Missing stripe-signature', { status: 400 });
    }
    // Cloudflare Workers require the async SubtleCrypto path.
    event = await stripe.webhooks.constructEventAsync(rawBody, sig, webhookSecret);
  } catch (err: any) {
    console.error(`[Webhook Signature Verification Failed]`, err.message);
    return new Response(`Webhook Error: ${err.message}`, { status: 400 });
  }

  // Cosy Ops invoices and payment links. Handled first and returned, so guest booking capture never sees them.
  if (event.type === 'checkout.session.completed' || event.type === 'invoice.paid') {
    try {
      if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        if (await isOpsCheckoutSession(session)) {
          await captureOpsCheckout(session);
          return new Response(JSON.stringify({ received: true, ops: true }), { status: 200 });
        }
      } else {
        const invoice = event.data.object as Stripe.Invoice;
        if (isOpsInvoice(invoice)) {
          await captureOpsInvoice(invoice);
          return new Response(JSON.stringify({ received: true, ops: true }), { status: 200 });
        }
      }
    } catch (error) {
      console.error('[Webhook] Failed to capture Ops payment', error);
      return new Response(JSON.stringify({ error: 'ops capture failed' }), { status: 500 });
    }
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    try {
      const captured = await capturePaidBooking(session, url.origin);
      // Belt-and-braces: capture already sets cancel_at; retry if that path no-oped.
      await ensurePayUpSubscriptionEnds(session);
      const sessionType = session.metadata?.type;
      if (captured && sessionType === 'deposit') {
        // Spend account credit, reward the referrer, and close the unfinished-checkout entry. All idempotent by session id.
        await settleCheckoutCredit({
          sessionId: session.id,
          email: session.metadata?.customerEmail || '',
          creditUsedGbp: Number(session.metadata?.creditUsedGbp) || 0,
          referralCode: session.metadata?.referralCode || '',
          referrerEmail: session.metadata?.referrerEmail || '',
          bookingRef: session.metadata?.bookingRef || '',
        });
      }
      if (captured) await markCheckoutPaid(session.metadata?.bookingRef || '');
      if (captured && sessionType !== 'balance' && sessionType !== 'concierge') {
        await sendMetaCapiPurchase(captured, {
          origin: url.origin,
          eventTime: session.created,
        });
      }
    } catch (error) {
      console.error('[Webhook] Failed to capture booking', error);
      return new Response(JSON.stringify({ error: 'capture failed' }), { status: 500 });
    }
  }

  if (event.type === 'invoice.paid') {
    const invoice = event.data.object as Stripe.Invoice;
    try {
      await captureSubscriptionInvoice(invoice);
    } catch (error) {
      console.error('[Webhook] Failed to capture instalment invoice', error);
      return new Response(JSON.stringify({ error: 'invoice capture failed' }), { status: 500 });
    }
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

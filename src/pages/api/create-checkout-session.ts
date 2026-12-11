import type { APIRoute } from 'astro';
import Stripe from 'stripe';
import {
  calculateBookingPrice,
  type BeddingChoice,
  type BookingMode,
  type FulfillmentChoice,
  type PartyType,
  type TentSize,
} from '../../lib/booking-pricing';
import { getAllBookings } from '../../lib/booking-store';
import { durnessUnavailableMessage, isDurnessBooking, takenDurnessMonthKeys } from '../../lib/durness';
import { getPricingSettings } from '../../lib/pricing-settings';
import { planCheckoutCredit, type CheckoutCreditPlan } from '../../lib/referrals';
import { recordStartedCheckout } from '../../lib/started-checkouts';
import { getStripeSecretKeyAsync } from '../../lib/stripe-client';

function normaliseBedding(raw: unknown): BeddingChoice {
  if (raw === 'camp_bed' || raw === 'essentials') return 'camp_bed';
  if (raw === 'made_up' || raw === 'cosy') return 'made_up';
  return 'none';
}

export const POST: APIRoute = async ({ request, url }) => {
  try {
    const data = await request.json();
    const {
      checkinDate,
      checkoutDate,
      guests,
      tentSize,
      mode = 'camping',
      partyType = 'sleepover',
      sleepingBags = 0,
      bedding = 'none',
      coldNightBeds = 0,
      fulfillment = 'deluxe',
      selfCollectBase = 'Falkirk',
      travelFee = 0,
      travelBreakdown = '',
      addons = {},
      customerName,
      customerEmail,
      customerPhone,
      customerAddress,
      campsiteLocation,
      dietaryNotes = '',
      specialRequests = '',
      partnerSiteKey = '',
      conciergeRequested = false,
      referralCode = '',
    } = data;

    if (!checkinDate || !checkoutDate || !guests || !customerName || !customerEmail || !campsiteLocation) {
      return new Response(
        JSON.stringify({ error: 'Missing required booking details. Please complete all fields.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (isDurnessBooking(campsiteLocation, partnerSiteKey)) {
      const taken = takenDurnessMonthKeys(await getAllBookings());
      const durnessError = durnessUnavailableMessage(checkinDate, taken);
      if (durnessError) {
        return new Response(JSON.stringify({ error: durnessError }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    const settings = await getPricingSettings();
    const bookingMode: BookingMode = mode === 'party' ? 'party' : 'camping';
    const resolvedPartyType: PartyType = partyType === 'daytime' ? 'daytime' : 'sleepover';
    const fulfillmentChoice: FulfillmentChoice = bookingMode === 'party' ? 'deluxe' : (fulfillment === 'diy' ? 'diy' : 'deluxe');
    if (bookingMode === 'party' && /on request/i.test(String(travelBreakdown || ''))) {
      return new Response(
        JSON.stringify({ error: 'Kids parties 100+ miles from our nearest base are quoted on request. Please enquire and we will send a tailored quote.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }
    const minNights =
      fulfillmentChoice === 'diy'
        ? settings.selfCollect.minNights
        : bookingMode === 'party'
          ? 1
          : settings.travel.deliveredMinNights;

    const checkin = new Date(checkinDate);
    const checkout = new Date(checkoutDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const diffTime = checkout.getTime() - checkin.getTime();
    const nights = Math.max(minNights, Math.ceil(diffTime / (1000 * 60 * 60 * 24)));
    const daysUntilCheckin = Math.ceil((checkin.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    const chosenSize: TentSize | undefined = tentSize === '6M' ? '6M' : tentSize === '5M' ? '5M' : undefined;
    const price = calculateBookingPrice(
      {
        mode: bookingMode,
        partyType: resolvedPartyType,
        sleepingBags: Number(sleepingBags) || 0,
        guests: Number(guests),
        tentSize: chosenSize,
        nights,
        checkinDate,
        bedding: normaliseBedding(bedding),
        coldNightBeds: Number(coldNightBeds) || 0,
        fulfillment: fulfillmentChoice,
        addons,
        travelFee: Number(travelFee) || 0,
      },
      settings,
    );

    const selectedAddonsList = price.selectedAddons.map(({ title, price: itemPrice }) => ({ title, price: itemPrice }));
    if (price.coldNightBeds > 0 && price.coldNightPrice > 0) {
      selectedAddonsList.push({
        title: `Cold-night bed upgrade (×${price.coldNightBeds})`,
        price: price.coldNightPrice,
      });
    }
    if (price.sleepingBags > 0 && price.sleepingBagsPrice > 0) {
      selectedAddonsList.push({
        title: `Sleeping bag hire (×${price.sleepingBags}, fresh liners)`,
        price: price.sleepingBagsPrice,
      });
    }

    const fulfillmentTitle =
      fulfillmentChoice === 'diy'
        ? `Self-collect (${selfCollectBase} base)`
        : travelBreakdown
          ? `Delivered & pitched · ${travelBreakdown}`
          : 'Delivered & pitched (travel at cost)';

    const totalRentalPrice = price.totalRentalPrice;

    // Deposit rule: 50% if >= 28 days, 100% if < 28 days. Security deposit is now a pre-stay card hold, not charged at checkout.
    const isFiftyPercentEligible = daysUntilCheckin >= 28;
    const depositPercent = isFiftyPercentEligible ? 50 : 100;
    const depositAmount = isFiftyPercentEligible ? Number((totalRentalPrice * 0.5).toFixed(2)) : totalRentalPrice;
    const remainingBalance = isFiftyPercentEligible ? Number((totalRentalPrice - depositAmount).toFixed(2)) : 0;

    let balanceDueDate = '';
    if (isFiftyPercentEligible) {
      const dueDate = new Date(checkin);
      dueDate.setDate(dueDate.getDate() - 28);
      balanceDueDate = dueDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    const securityDeposit = 0;
    const totalDueToday = depositAmount;

    const bookingRef = `CC-${Math.floor(100000 + Math.random() * 900000)}`;
    const partner = Boolean(partnerSiteKey);
    const concierge = Boolean(conciergeRequested) || partner;
    const combinedNotes = [
      dietaryNotes ? `Dietary/allergies: ${String(dietaryNotes).trim()}` : '',
      specialRequests || '',
      concierge ? 'Cosy Concierge with Trystan.' : '',
    ]
      .filter(Boolean)
      .join(' · ')
      .trim();

    const stripeSecretKey = await getStripeSecretKeyAsync();

    if (!stripeSecretKey || stripeSecretKey === 'sk_test_placeholder_key' || stripeSecretKey.startsWith('sk_test_placeholder')) {
      return new Response(
        JSON.stringify({
          error: 'Stripe Secret Key is not configured yet in .env. Please set a valid STRIPE_SECRET_KEY.',
          isPlaceholderKey: true,
          bookingSummary: {
            bookingRef,
            totalRentalPrice,
            depositPercent,
            depositAmount,
            securityDeposit,
            totalDueToday,
            remainingBalance,
            balanceDueDate,
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const stripe = new Stripe(stripeSecretKey);

    // Account credit (same email) and a friend's referral code, applied as a one-use Stripe promotion code.
    let creditPlan: CheckoutCreditPlan;
    try {
      creditPlan = await planCheckoutCredit({
        email: customerEmail,
        referralCode: String(referralCode || ''),
        amountDueGbp: depositAmount,
      });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message || 'That referral code could not be used.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    let discountPromotionId: string | null = null;
    if (creditPlan.discountGbp > 0) {
      const coupon = await stripe.coupons.create({
        amount_off: Math.round(creditPlan.discountGbp * 100),
        currency: 'gbp',
        duration: 'once',
        max_redemptions: 1,
        name: creditPlan.friendDiscountGbp > 0 ? 'Referral and credit' : 'Cosy Canvas credit',
      });
      const promo = await stripe.promotionCodes.create({
        promotion: { type: 'coupon', coupon: coupon.id },
        code: `CREDIT-${bookingRef.slice(3)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        max_redemptions: 1,
      });
      discountPromotionId = promo.id;
    }

    const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      {
        price_data: {
          currency: 'gbp',
          product_data: {
            name: `${price.tentLabel} (${nights} ${nights === 1 ? 'Night' : 'Nights'}: ${checkinDate} to ${checkoutDate}) - ${depositPercent}% Deposit`,
            description: `Includes: ${price.beddingTitle}, ${fulfillmentTitle}, and ${selectedAddonsList.length} add-ons. Total stay value: £${totalRentalPrice.toFixed(2)}${remainingBalance > 0 ? ` (Balance of £${remainingBalance.toFixed(2)} due by ${balanceDueDate})` : ''}. ${settings.depositHold.note}`,
          },
          unit_amount: Math.round(depositAmount * 100),
        },
        quantity: 1,
      },
    ];

    const session = await stripe.checkout.sessions.create({
      ui_mode: 'embedded_page',
      mode: 'payment',
      // Stripe rejects allow_promotion_codes together with discounts, so guests with credit cannot also type a code.
      ...(discountPromotionId ? { discounts: [{ promotion_code: discountPromotionId }] } : { allow_promotion_codes: true }),
      payment_method_types: ['card'],
      customer_email: customerEmail,
      line_items,
      return_url: `${url.origin}/booking/success?session_id={CHECKOUT_SESSION_ID}`,
      metadata: {
        bookingRef,
        customerName,
        customerEmail,
        customerPhone,
        creditUsedGbp: creditPlan.creditUsedGbp.toFixed(2),
        friendDiscountGbp: creditPlan.friendDiscountGbp.toFixed(2),
        referralCode: creditPlan.referralCode,
        referrerEmail: creditPlan.referrerEmail,
        customerAddress: customerAddress || '',
        campsiteLocation,
        specialRequests: combinedNotes,
        dietaryNotes: String(dietaryNotes || '').trim(),
        travelBreakdown: String(travelBreakdown || '').trim(),
        coldNightBeds: String(price.coldNightBeds),
        checkinDate,
        checkoutDate,
        nights: String(nights),
        guests: String(guests),
        tentType: price.tentLabel,
        beddingTier: price.beddingTitle,
        beddingPrice: String(price.beddingPrice),
        addonsList: JSON.stringify(selectedAddonsList),
        fulfillment: fulfillmentTitle,
        fulfillmentPrice: String(price.fulfillmentPrice),
        totalRentalPrice: String(totalRentalPrice.toFixed(2)),
        depositPercent: String(depositPercent),
        depositAmount: String(depositAmount.toFixed(2)),
        securityDeposit: String(securityDeposit.toFixed(2)),
        totalPaidToday: String(totalDueToday.toFixed(2)),
        remainingBalance: String(remainingBalance.toFixed(2)),
        balanceDueDate,
        type: 'deposit',
        conciergeRequested: concierge ? 'true' : 'false',
        partnerSiteKey: partnerSiteKey || '',
      },
    });

    // Unfinished-checkout list in Studio. Failure here must not block the guest's payment.
    try {
      await recordStartedCheckout({
        bookingRef,
        name: customerName,
        email: customerEmail,
        phone: customerPhone || '',
        tentType: price.tentLabel,
        checkinDate,
        checkoutDate,
        campsiteLocation,
        depositAmount,
      });
    } catch (error) {
      console.error('[checkout] could not record started checkout', error);
    }

    return new Response(
      JSON.stringify({
        clientSecret: session.client_secret,
        bookingRef,
        depositAmount,
        securityDeposit,
        totalDueToday,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  } catch (err: any) {
    console.error('[Stripe Session Error]', err);
    return new Response(
      JSON.stringify({ error: err.message || 'Failed to create payment session.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
};

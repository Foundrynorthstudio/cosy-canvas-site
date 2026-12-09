/**
 * One-time seed for Studio Ops, taken from the retired Airtable base plus the 7 Dec 2026 cofounder meeting.
 * Site data wins on conflict: stock identity/costs come from kit-catalog + fleet keys, and Airtable stock
 * counts are not imported (they did not match the business), so every qtyOwned starts uncounted.
 */
import { kitPrice } from './kit-catalog';
import { RAT_RACE_2027 } from './rat-race';
import {
  blankAllocation,
  blankAsset,
  blankChecklistTemplate,
  blankClient,
  blankEmailTemplate,
  blankInventoryItem,
  blankJob,
  blankKit,
  blankPayment,
  blankQuoteLine,
  blankRate,
  blankSiteVisit,
  blankTask,
  blankWeddingSite,
} from './ops-schema';
import {
  INVOICED_TYPES,
  type JobType,
  type OpsAsset,
  type OpsInventoryItem,
  type OpsKit,
  type OpsOwner,
  type OpsRate,
  type OpsStore,
  type TaskType,
} from './ops-types';

const IMPORT_NOTE = 'Imported from Airtable (Dec 2026) with 7 Dec meeting notes applied.';

function cost(...skus: string[]): number {
  return Number(skus.reduce((sum, sku) => sum + kitPrice(sku).cost, 0).toFixed(2));
}

function seedRates(): OpsRate[] {
  const perNight = (
    id: string,
    name: string,
    size: OpsRate['size'],
    level: string,
    firstNight: number,
    extraNight: number,
    guestsPerTent: number,
  ) => blankRate({ id, name, size, level, pricingMode: 'per_night', firstNight, extraNight, guestsPerTent });
  const weddingIncluded = 'Folding camp bed per guest, simple soft furnishings, lighting and matting.';
  return [
    perNight('rate-4m-tent', '4m Tent only', '4m', 'Tent only', 50, 30, 2),
    perNight('rate-5m-tent', '5m Tent only', '5m', 'Tent only', 70, 40, 4),
    perNight('rate-6m-tent', '6m Tent only', '6m', 'Tent only', 90, 50, 6),
    perNight('rate-4m-cosy', '4m Cosy Sleep', '4m', 'Cosy Sleep', 150, 70, 2),
    perNight('rate-5m-cosy', '5m Cosy Sleep', '5m', 'Cosy Sleep', 200, 100, 4),
    perNight('rate-6m-cosy', '6m Cosy Sleep', '6m', 'Cosy Sleep', 250, 120, 6),
    perNight('rate-4m-deluxe', '4m Deluxe', '4m', 'Deluxe', 220, 100, 2),
    perNight('rate-5m-deluxe', '5m Deluxe', '5m', 'Deluxe', 300, 100, 2),
    perNight('rate-6m-deluxe', '6m Deluxe', '6m', 'Deluxe', 350, 120, 3),
    perNight('rate-4m-kids-day', '4m Kids party – Daytime', '4m', 'Kids party', 200, 0, 8),
    perNight('rate-6m-kids-day', '6m Kids party – Daytime', '6m', 'Kids party', 250, 0, 10),
    perNight('rate-4m-kids-sleep', '4m Kids party – Sleepover', '4m', 'Kids party', 300, 0, 6),
    perNight('rate-6m-kids-sleep', '6m Kids party – Sleepover', '6m', 'Kids party', 400, 0, 8),
    perNight('rate-4m-kids-weekend', '4m Kids party – Weekend', '4m', 'Kids party', 450, 0, 6),
    perNight('rate-6m-kids-weekend', '6m Kids party – Weekend', '6m', 'Kids party', 650, 0, 8),
    blankRate({
      id: 'rate-4m-wedding-3n',
      name: '4m Wedding stay (3 nights)',
      size: '4m',
      level: 'Wedding package',
      pricingMode: 'package',
      packagePrice: 300,
      packageNights: 3,
      guestsPerTent: 2,
      whatsIncluded: weddingIncluded,
    }),
    blankRate({
      id: 'rate-5m-wedding-3n',
      name: '5m Wedding stay (3 nights)',
      size: '5m',
      level: 'Wedding package',
      pricingMode: 'package',
      packagePrice: 375,
      packageNights: 3,
      guestsPerTent: 4,
      whatsIncluded: weddingIncluded,
    }),
    blankRate({
      id: 'rate-6m-wedding-3n',
      name: '6m Wedding stay (3 nights)',
      size: '6m',
      level: 'Wedding package',
      pricingMode: 'package',
      packagePrice: 450,
      packageNights: 3,
      guestsPerTent: 6,
      whatsIncluded: weddingIncluded,
    }),
  ];
}

function seedInventory(): OpsInventoryItem[] {
  const item = (id: string, partial: Partial<OpsInventoryItem>) => blankInventoryItem({ id, ...partial });
  return [
    item('inv-tent-4m', { name: 'Bell tent 4m', sku: 'tent', fleetKey: 'tents4', category: 'Tents', unitCost: cost('tent') }),
    item('inv-tent-5m', { name: 'Bell tent 5m', sku: 'tent', fleetKey: 'tents5', category: 'Tents', unitCost: cost('tent') }),
    item('inv-tent-6m', { name: 'Bell tent 6m', sku: 'tent', fleetKey: 'tents6', category: 'Tents', unitCost: cost('tent') }),
    item('inv-groundsheet', { name: 'Groundsheet', sku: 'groundsheet', category: 'Pitching kit', unitCost: cost('groundsheet') }),
    item('inv-poles', { name: 'Poles, pegs and guy lines (set)', sku: 'poles', category: 'Pitching kit', unitCost: cost('poles'), notes: 'Covers Airtable “Spare pegs (set)”.' }),
    item('inv-mallet', { name: 'Mallet', category: 'Pitching kit' }),
    item('inv-flooring', { name: 'Coir / carpet matting', sku: 'flooring', category: 'Furnishings', unitCost: cost('flooring'), notes: 'Covers Airtable “Carpet or matting”.' }),
    item('inv-mattress', { name: 'Raised air-frame mattress', sku: 'mattress', fleetKey: 'mattresses', category: 'Beds and bedding', unitCost: cost('mattress') }),
    item('inv-jaybe', { name: 'Single folding bed (Jay-Be)', category: 'Beds and bedding' }),
    item('inv-double-sim', { name: 'Double self-inflating mattress 200x136 (Decathlon Ultim Double Comfort)', category: 'Beds and bedding', unitCost: 134.99 }),
    item('inv-single-sim', { name: 'Single self-inflating mattress 200x70 (Decathlon Ultim Comfort, grey)', category: 'Beds and bedding' }),
    item('inv-air-base', { name: 'Single inflatable bed base 200x70x25 (Decathlon Camp Bed Air)', category: 'Beds and bedding' }),
    item('inv-topper', { name: 'Mattress topper', category: 'Beds and bedding' }),
    item('inv-linen', { name: 'Hotel linen and duvet set', sku: 'linen', fleetKey: 'linen', category: 'Beds and bedding', unitCost: cost('linen') }),
    item('inv-duvet', { name: 'Duvet (13.5 tog)', category: 'Beds and bedding' }),
    item('inv-pillows', { name: 'Pillow', sku: 'pillows', fleetKey: 'pillows', category: 'Beds and bedding', unitCost: cost('pillows') }),
    item('inv-rug', { name: 'Rug / bedside mat', category: 'Furnishings' }),
    item('inv-doormat', { name: 'Doormat', category: 'Furnishings' }),
    item('inv-bedside', { name: 'Bedside table', category: 'Furnishings' }),
    item('inv-chairs', { name: 'Camp chair', sku: 'chairs', fleetKey: 'chairs', category: 'Furnishings', unitCost: cost('chairs') }),
    item('inv-lounge', { name: 'Living lounge set', fleetKey: 'lounges', category: 'Add-ons', unitCost: cost('cushions', 'fairy_lights', 'aa_batteries'), notes: 'Bundle: cushions, fairy lights, AA pack (kit-catalog).' }),
    item('inv-fairy', { name: 'Fairy lights (battery)', sku: 'fairy_lights', category: 'Lighting and power', unitCost: cost('fairy_lights') }),
    item('inv-festoon', { name: 'Festoon (battery)', category: 'Lighting and power' }),
    item('inv-lantern', { name: 'Lantern', category: 'Lighting and power' }),
    item('inv-solar-path', { name: 'Solar path light', category: 'Lighting and power' }),
    item('inv-power', { name: 'Power station', sku: 'power', category: 'Lighting and power', unitCost: cost('power') }),
    item('inv-kitchen', { name: 'Cosy kitchen', fleetKey: 'kitchens', category: 'Kitchen and fire', unitCost: cost('gas_stove', 'cookware', 'cutlery', 'coolbox'), notes: 'Bundle: gas stove, cookware, cutlery, coolbox (kit-catalog).' }),
    item('inv-firekit', { name: 'Fire cooking kit', fleetKey: 'firekits', category: 'Kitchen and fire', unitCost: cost('dutch_oven', 'grate', 'skewers', 'gloves') }),
    item('inv-firepit', { name: 'Fire pit', category: 'Kitchen and fire' }),
    item('inv-woodburner', { name: 'Wood burner', sku: 'woodburner', fleetKey: 'woodburners', category: 'Add-ons', unitCost: cost('woodburner', 'flue', 'hearth') }),
    item('inv-awning', { name: 'Awning', sku: 'awning', fleetKey: 'awnings', category: 'Add-ons', unitCost: cost('awning') }),
    item('inv-starlink', { name: 'Starlink kit', sku: 'starlink', fleetKey: 'starlinks', category: 'Add-ons', unitCost: cost('starlink') }),
    item('inv-beach', { name: 'Beach kit', fleetKey: 'beachkits', category: 'Add-ons', unitCost: cost('boards', 'beach_games') }),
  ];
}

/** A few example serialized units so Assets/QR are usable before the full tagging day. */
function seedAssetsAndKits(): { assets: OpsAsset[]; kits: OpsKit[] } {
  const stamp = new Date().toISOString();
  const kits = [
    blankKit({
      id: 'KIT-5M-01',
      name: '5m furnished kit 01',
      location: 'Container, Falkirk',
      status: 'ready',
      statusSince: stamp,
      notes: 'Example kit for Phase 2 tagging.',
    }),
  ];
  const assets = [
    blankAsset({
      id: 'CC-T5-001',
      skuId: 'inv-tent-5m',
      label: '5m canvas 001',
      model: 'Bell 5m',
      weightKg: 28,
      packedLcm: 90,
      packedWcm: 40,
      packedHcm: 40,
      kitId: 'KIT-5M-01',
      status: 'ready',
      statusSince: stamp,
    }),
    blankAsset({
      id: 'CC-T5-002',
      skuId: 'inv-tent-5m',
      label: '5m canvas 002',
      model: 'Bell 5m',
      weightKg: 28,
      packedLcm: 90,
      packedWcm: 40,
      packedHcm: 40,
      status: 'ready',
      statusSince: stamp,
    }),
    blankAsset({
      id: 'CC-FL-001',
      skuId: 'inv-flooring',
      label: 'Coir mat 001',
      weightKg: 12,
      packedLcm: 80,
      packedWcm: 40,
      packedHcm: 25,
      kitId: 'KIT-5M-01',
      status: 'ready',
      statusSince: stamp,
    }),
    blankAsset({
      id: 'CC-JB-001',
      skuId: 'inv-jaybe',
      label: 'Jay-Be 001',
      weightKg: 14,
      packedLcm: 100,
      packedWcm: 30,
      packedHcm: 15,
      kitId: 'KIT-5M-01',
      status: 'ready',
      statusSince: stamp,
    }),
    blankAsset({
      id: 'CC-BAG-001',
      skuId: 'inv-poles',
      label: 'Pitching bag 001',
      weightKg: 8,
      packedLcm: 70,
      packedWcm: 30,
      packedHcm: 30,
      bagPegs: 40,
      bagGuyLines: 12,
      bagSmallParts: '2 mallets, spare pole sections',
      kitId: 'KIT-5M-01',
      status: 'ready',
      statusSince: stamp,
    }),
  ];
  return { assets, kits };
}

function seedEmailTemplates() {
  return [
    blankEmailTemplate({
      id: 'et-agreement',
      order: 1,
      name: 'Agreement to confirm',
      whenToSend: 'As soon as the quote is accepted',
      usedFor: ['wedding', 'event'],
      subject: 'Your tents for [event name]: agreement to confirm',
      body: `Hi [first name],

Thanks for coming back to us. We're really pleased to be part of [event name].

I've attached our agreement for [date(s)] at [venue]. It sets out the tents, what's included, set-up and take-down times, and the payment dates. Have a read, and if it all looks right, just reply with "We agree" and that's us confirmed.

[Events: Your deposit invoice for £[deposit amount] ([deposit percent]%) is attached too, due within 14 days.]
[Weddings: There's nothing to pay now. Your guests book and pay for their own tents through your guest booking page.]

Best wishes,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-deposit-reminder',
      order: 2,
      name: 'Deposit reminder',
      whenToSend: "If the deposit hasn't arrived by its due date",
      usedFor: ['event'],
      subject: 'Deposit for [event name]',
      body: `Hi [first name],

Just a quick one. I can't see the deposit for [event name] yet (invoice [invoice number], £[amount], due [due date]). It may well be on its way, in which case please ignore this.

You can pay here: [link]

Once it's in, your dates and tents are held for you. If anything's holding it up, such as needing a PO number or supplier form, let me know and I'll help get it done.

Thanks,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-site-visit',
      order: 3,
      name: 'Site visit',
      whenToSend: '3 to 6 months before',
      usedFor: ['wedding', 'event'],
      subject: 'Site visit for [event name]',
      body: `Hi [first name],

It would be good to come and see the site at [venue] so we can plan exactly where the tents go. It usually takes about an hour. We'll measure up, check the ground and access for the van, and agree a few practical things like parking and set-up times.

Would any of these work for you?
- [option 1]
- [option 2]
- [option 3]

If someone at the venue knows the ground best, it's great if they can join us.

Best wishes,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-site-plan',
      order: 4,
      name: 'Site plan after the visit',
      whenToSend: 'Within a week of the site visit',
      usedFor: ['wedding', 'event'],
      subject: 'Site plan for [event name]',
      body: `Hi [first name],

Thanks for showing us round on [visit date]. As promised, here's the plan for where the tents will go, along with our risk assessment.

What we agreed on site:
[agreed on site]

Have a look and let me know if anything needs changing. Otherwise, the next thing you'll hear from me is [next step and roughly when].

Best wishes,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-guest-page',
      order: 5,
      name: 'Guest booking page is live',
      whenToSend: 'When the wedding guest page is ready',
      usedFor: ['wedding'],
      subject: 'Your guest tent booking page is ready',
      body: `Hi [first names],

Your guests can now book their tents here: [guest page link]

It shows the tents, what's inside, the prices and the dates. Guests pay when they book, so there's nothing for you to chase. Bookings close on [bookings close], which gives us time to get everything ready.

Feel free to share the link on your wedding website, in your invitations or in a group chat. I'll send you a quick update on numbers every few weeks.

Best wishes,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-final-numbers',
      order: 6,
      name: 'Final numbers and balance',
      whenToSend: '8 weeks before',
      usedFor: ['wedding', 'event'],
      subject: 'Final numbers for [event name]',
      body: `Hi [first name],

We're 8 weeks out from [event name], so it's time to lock in the final numbers.

[Events: We have you down for [tents] tents. Your balance invoice for £[balance amount] is due by [balance due date]. If numbers have changed, let me know before then and I'll update it.]
[Weddings: Guest booking has now closed with [tents] tents booked. If anyone still wants a tent, let me know this week and I'll see what we can do.]

Once we have this, we'll order everything and book the crew.

Best wishes,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-final-details',
      order: 7,
      name: 'Final details, 2 weeks to go',
      whenToSend: '2 weeks before',
      usedFor: ['wedding', 'event'],
      subject: '[event name]: the final details',
      body: `Hi [first name],

Not long now. Here's how the days will run:
- Set-up: [setup date]. We'll arrive at [entrance] with [vehicles].
- Guests can check in from [time] on [arrival date].
- Take-down: [departure date].
- On the day, your contact is [our contact] on [our phone].

Could you confirm who our contact on your side is, and their number? And let me know if anything at the site has changed since our visit.

We're really looking forward to it.

Best wishes,
Trystan`,
    }),
    blankEmailTemplate({
      id: 'et-thank-you',
      order: 8,
      name: 'Thank you and review',
      whenToSend: 'The week after take-down',
      usedFor: ['wedding', 'event'],
      subject: 'Thank you from The Cosy Canvas Co.',
      body: `Hi [first name],

Thank you for having us at [event name]. We loved being part of it, and we hope everyone slept well.

If you have a minute, a short Google review makes a huge difference to a small business like ours: [review link]

And if you or your guests took any photos of the tents, we'd love to see them.

Best wishes,
Trystan`,
    }),
  ];
}

function seedChecklistTemplates() {
  const step = (
    id: string,
    order: number,
    title: string,
    usedFor: ('wedding' | 'event')[],
    type: TaskType,
    owner: OpsOwner,
    weeksBeforeArrival: number | null,
    emailTemplateId = '',
    daysAfterSpawn = 0,
  ) => blankChecklistTemplate({ id, order, title, usedFor, type, owner, weeksBeforeArrival, emailTemplateId, daysAfterSpawn });
  const both: ('wedding' | 'event')[] = ['wedding', 'event'];
  return [
    step('ct-agreement', 1, 'Send agreement (events: with deposit invoice)', both, 'client_comms', 'trystan', null, 'et-agreement', 0),
    step('ct-deposit-check', 2, 'Check deposit received, chase if late', ['event'], 'client_comms', 'trystan', null, 'et-deposit-reminder', 14),
    step('ct-arrange-visit', 3, 'Arrange site visit', both, 'client_comms', 'trystan', 22, 'et-site-visit'),
    step('ct-do-visit', 4, 'Do site visit', both, 'internal', 'trystan', 18),
    step('ct-site-plan', 5, 'Send site plan and risk assessment', both, 'client_comms', 'trystan', 17, 'et-site-plan'),
    step('ct-guest-page', 6, 'Build and share the guest booking page', ['wedding'], 'client_comms', 'trystan', 16, 'et-guest-page'),
    step('ct-insurance', 7, 'Check insurance and venue paperwork', both, 'internal', 'trystan', 12),
    step('ct-final-numbers', 8, 'Final numbers and balance', both, 'client_comms', 'trystan', 8, 'et-final-numbers'),
    step('ct-order-kit', 9, 'Order beds, bedding and kit for final numbers', both, 'internal', 'jeremie', 7),
    step('ct-crew', 10, 'Book crew, accommodation and extra vans', both, 'internal', 'jeremie', 6),
    step('ct-final-details', 11, 'Final details email', both, 'client_comms', 'trystan', 2, 'et-final-details'),
    step('ct-van', 12, 'Plan van loading and transport', both, 'internal', 'jeremie', 2),
    step('ct-allocations', 13, 'Kit allocations and packing list', both, 'internal', 'jeremie', 1),
    step('ct-weather', 14, 'Weather check and wet-weather plan', both, 'internal', 'jeremie', 0),
    step('ct-setup', 15, 'Set-up', both, 'internal', 'jeremie', 0),
    step('ct-takedown', 16, 'Take-down and damage check', both, 'internal', 'jeremie', 0),
    step('ct-dry-clean', 17, 'Dry, clean and repair kit', both, 'internal', 'jeremie', -1),
    step('ct-thank-you', 18, 'Thank you and review request', both, 'client_comms', 'trystan', -1, 'et-thank-you'),
    step('ct-close-out', 19, 'Close out: payments, damage deposits, commission, profit check', both, 'internal', 'trystan', -2),
  ];
}

export function buildOpsSeed(): OpsStore {
  const stamp = new Date().toISOString();
  const activity = [{ at: stamp, text: IMPORT_NOTE }];

  const clients = [
    blankClient({ id: 'cli-connie', name: 'Connie Dale', email: 'connie.dale@live.co.uk', phone: '+447979687832', notes: 'Marrying Ben. Family farm: Scoughall Farm, North Berwick.' }),
    blankClient({ id: 'cli-charlotte', name: 'Charlotte Jordan', email: 'charlj88@hotmail.com', phone: '+447583202319', source: 'Website', notes: 'Marrying Christopher.' }),
    blankClient({ id: 'cli-greg', name: 'Greg', organisation: 'Gravel North', notes: 'Gravel cycling event organiser.' }),
    blankClient({ id: 'cli-thomas-darcy', name: 'Thomas & Darcy', notes: 'Family home: Lintrose House, Coupar Angus.' }),
    blankClient({ id: 'cli-jamie', name: 'Jamie Wemyss', notes: 'Private party near Perth.' }),
    blankClient({ id: 'cli-ratrace', name: 'Rat Race', organisation: 'Rat Race Adventure Sports', source: 'Partner', notes: 'Organiser takes 10% commission on Coast to Coast camping.' }),
  ];

  const jobs = [
    blankJob({
      id: 'job-jamie-2027',
      title: '2027-05 Jamie Wemyss party near Perth',
      clientId: 'cli-jamie',
      type: 'private_party',
      stage: 'enquiry',
      setupDate: '2027-05-28',
      arrivalDate: '2027-05-29',
      venue: 'Near Perth',
      activity,
    }),
    blankJob({
      id: 'job-connie-2027',
      title: '2027-05 Connie & Ben, Scoughall',
      clientId: 'cli-connie',
      type: 'wedding',
      stage: 'agreement_sent',
      setupDate: '2027-05-27',
      arrivalDate: '2027-05-28',
      departureDate: '2027-05-30',
      venue: 'Scoughall Farm, North Berwick',
      guests: 30,
      depositPct: 0,
      eventSlug: 'connie-and-ben',
      releaseDate: '2027-04-15',
      notes: 'Planning for about 30 guests. Guests book and pay through the wedding booking link; priced as 3-night packages. Matting included.',
      weddingSite: {
        ...blankWeddingSite(),
        slug: 'connie-and-ben',
        caps4: 22,
        caps5: 6,
        caps6: 2,
        notes: 'Couple already has a booking link from Trystan — paste the URL here once confirmed.',
      },
      activity,
    }),
    blankJob({
      id: 'job-charlotte-2027',
      title: '2027-07 Charlotte & Christopher, John Muir',
      clientId: 'cli-charlotte',
      type: 'wedding',
      stage: 'confirmed',
      setupDate: '2027-07-22',
      arrivalDate: '2027-07-23',
      departureDate: '2027-07-25',
      venue: 'John Muir tipis',
      tentsEstimate: 5,
      depositPct: 0,
      notes: 'Guests check in Friday and leave Sunday, so set-up is Thursday. 5 tents baseline, could grow once guest bookings go out.',
      weddingSite: { ...blankWeddingSite(), slug: 'charlotte-and-christopher', caps5: 5, notes: 'Guest booking link to be sent to guests in advance.' },
      activity,
    }),
    blankJob({
      id: 'job-thomas-darcy-2027',
      title: '2027-07 Thomas & Darcy, Lintrose',
      clientId: 'cli-thomas-darcy',
      type: 'wedding',
      stage: 'agreement_sent',
      setupDate: '2027-07-23',
      arrivalDate: '2027-07-24',
      departureDate: '2027-07-25',
      venue: 'Lintrose House, Coupar Angus',
      tentsEstimate: 20,
      depositPct: 0,
      notes: 'Verbally agreed. About 20 tents, give or take 10 (10–30). Same weekend as Charlotte & Christopher. They want a tent set-up demo — photograph it for our own content.',
      weddingSite: { ...blankWeddingSite(), slug: 'thomas-and-darcy' },
      activity,
    }),
    blankJob({
      id: 'job-gravel-north-2027',
      title: '2027-09 Gravel North (Greg)',
      clientId: 'cli-greg',
      type: 'event',
      stage: 'confirmed',
      setupDate: '2027-09-16',
      arrivalDate: '2027-09-17',
      departureDate: '2027-09-22',
      takedownDate: '2027-09-23',
      guests: 100,
      logisticsFee: 3000,
      extras: 4000,
      depositPct: 50,
      balanceDueOverride: '2027-06-25',
      agreementSigned: true,
      notes:
        'Set up 16 Sep, handover around midday 17 Sep. Riders arrive Sunday 19 Sep around midday. Use of tents until take-down around lunchtime 22 Sep, then a day to tear down.\n' +
        'Kit: 50 × 5m bell tents with floor matting, 100 single beds, 13.5 tog duvet each, small mat by each bed, 100 bedside tables, 5 fire pits, 50 camping chairs, lighting in every tent.\n' +
        'Invoice agreed in the meeting: £29,250, deposit half, balance received 25 Jun 2027. Extras (£4,000) balances the Airtable quote to that figure — confirm the breakdown.',
      activity,
    }),
    blankJob({
      id: 'job-ratrace-2027',
      title: '2027-09 Rat Race Coast to Coast',
      clientId: 'cli-ratrace',
      type: 'event',
      stage: 'confirmed',
      setupDate: RAT_RACE_2027.pitchFriday,
      arrivalDate: RAT_RACE_2027.checkinDate,
      departureDate: RAT_RACE_2027.checkoutDate,
      venue: 'Glengarry Shinty Club field',
      tentsEstimate: 20,
      depositPct: 0,
      commissionPct: 10,
      eventSlug: RAT_RACE_2027.slug,
      releaseDate: '2027-08-28',
      notes: 'Guests book and pay on the Rat Race event page. Rat Race takes 10% commission on camping revenue. Up to 20 tents held until release date.',
      activity,
    }),
  ];

  const quoteLines = [
    blankQuoteLine({ id: 'ql-connie-4m', jobId: 'job-connie-2027', rateId: 'rate-4m-wedding-3n', tents: 22 }),
    blankQuoteLine({ id: 'ql-connie-5m', jobId: 'job-connie-2027', rateId: 'rate-5m-wedding-3n', tents: 6 }),
    blankQuoteLine({ id: 'ql-connie-6m', jobId: 'job-connie-2027', rateId: 'rate-6m-wedding-3n', tents: 2 }),
    blankQuoteLine({ id: 'ql-gravel-5m', jobId: 'job-gravel-north-2027', rateId: 'rate-5m-deluxe', tents: 50, priceOverride: 445, note: 'Event package price per tent' }),
  ];

  const allocation = (id: string, itemId: string, qty: number) =>
    blankAllocation({ id, jobId: 'job-gravel-north-2027', itemId, qty });
  const allocations = [
    allocation('alloc-gn-tents', 'inv-tent-5m', 50),
    allocation('alloc-gn-matting', 'inv-flooring', 50),
    allocation('alloc-gn-beds', 'inv-jaybe', 100),
    allocation('alloc-gn-duvets', 'inv-duvet', 100),
    allocation('alloc-gn-mats', 'inv-rug', 100),
    allocation('alloc-gn-bedside', 'inv-bedside', 100),
    allocation('alloc-gn-firepits', 'inv-firepit', 5),
    allocation('alloc-gn-chairs', 'inv-chairs', 50),
    allocation('alloc-gn-lights', 'inv-fairy', 50),
  ];

  const payments = [
    blankPayment({ id: 'pay-gn-deposit', invoiceNo: 'OPS-56', jobId: 'job-gravel-north-2027', type: 'deposit', payer: 'Gravel North', amount: 14625, notes: '50% deposit. Send when ready, due in 14 days.' }),
    blankPayment({ id: 'pay-gn-balance', invoiceNo: 'OPS-57', jobId: 'job-gravel-north-2027', type: 'balance', payer: 'Gravel North', amount: 14625, dueDate: '2027-06-25' }),
  ];

  const siteVisits = [
    blankSiteVisit({
      id: 'sv-lintrose',
      title: 'Lintrose House, 18 Nov',
      jobId: 'job-thomas-darcy-2027',
      visitDate: '2026-11-18',
      status: 'plan_sent',
      followUpEmailSent: true,
    }),
  ];

  const ratTask = (id: string, title: string, owner: OpsOwner, type: TaskType, due: string, templateId: string) =>
    blankTask({ id, jobId: 'job-ratrace-2027', title, owner, type, dueDateOverride: due, templateId });
  const tasks = [
    ratTask('task-rr-01', 'Arrange site visit', 'trystan', 'client_comms', '2027-04-10', 'ct-arrange-visit'),
    ratTask('task-rr-02', 'Do site visit', 'trystan', 'internal', '2027-05-08', 'ct-do-visit'),
    ratTask('task-rr-03', 'Send site plan and risk assessment', 'trystan', 'client_comms', '2027-05-15', 'ct-site-plan'),
    ratTask('task-rr-04', 'Check insurance and organiser paperwork', 'trystan', 'internal', '2027-06-19', 'ct-insurance'),
    ratTask('task-rr-05', 'Order beds, bedding and kit for final numbers', 'jeremie', 'internal', '2027-07-24', 'ct-order-kit'),
    ratTask('task-rr-06', 'Book crew, accommodation and extra vans', 'jeremie', 'internal', '2027-07-31', 'ct-crew'),
    ratTask('task-rr-07', 'Final details email to Rat Race and guests', 'trystan', 'client_comms', '2027-08-28', 'ct-final-details'),
    ratTask('task-rr-08', 'Plan van loading and transport', 'jeremie', 'internal', '2027-08-28', 'ct-van'),
    ratTask('task-rr-09', 'Kit allocations and packing list', 'jeremie', 'internal', '2027-09-04', 'ct-allocations'),
    ratTask('task-rr-10', 'Set-up', 'jeremie', 'internal', '2027-09-10', 'ct-setup'),
    ratTask('task-rr-11', 'Weather check and wet-weather plan', 'jeremie', 'internal', '2027-09-11', 'ct-weather'),
    ratTask('task-rr-12', 'Take-down and damage check', 'jeremie', 'internal', '2027-09-12', 'ct-takedown'),
    ratTask('task-rr-13', 'Thank you and review request', 'trystan', 'client_comms', '2027-09-18', 'ct-thank-you'),
    ratTask('task-rr-14', 'Dry, clean and repair kit', 'jeremie', 'internal', '2027-09-18', 'ct-dry-clean'),
    ratTask('task-rr-15', 'Close out: payments, security deposits, commission, profit check', 'trystan', 'internal', '2027-09-25', 'ct-close-out'),
  ];

  const { assets, kits } = seedAssetsAndKits();

  return {
    version: 1,
    seededAt: stamp,
    nextInvoiceNumber: 58,
    jobs,
    clients,
    rates: seedRates(),
    quoteLines,
    payments,
    siteVisits,
    inventory: seedInventory(),
    allocations,
    assets,
    kits,
    scanEvents: [],
    maintenanceLogs: [],
    checklistTemplates: seedChecklistTemplates().map((template) => ({ ...template, usedFor: expandEvent(template.usedFor) })),
    tasks,
    emailTemplates: seedEmailTemplates().map((template) => ({ ...template, usedFor: expandEvent(template.usedFor) })),
  };
}

/** Airtable only knew "Event"; Ops splits that into festival, corporate, parties and camping. */
function expandEvent(usedFor: JobType[]): JobType[] {
  return usedFor.includes('event') ? [...new Set([...usedFor, ...INVOICED_TYPES])] : usedFor;
}

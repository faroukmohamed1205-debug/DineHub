import { availabilityPath, deadline, digits, menuCopy, money, type MenuItem, type Reservation } from '../../api';
import { equal, test } from './harness';

const CREATED = '2026-12-19T18:00:00+02:00';

const reservation = (overrides: Partial<Reservation>): Reservation => ({
  id: 'reservation-1',
  branchId: 'branch-1',
  tableId: 'table-1',
  customerPhone: '+201000000000',
  partySize: 2,
  slot: { startAt: '2026-12-20T20:00:00+02:00', endAt: '2026-12-20T21:30:00+02:00' },
  status: 'held',
  durationMinutes: 90,
  depositPiastres: 5000,
  expiresAt: '2026-12-19T18:15:00+02:00',
  transferExpiresAt: null,
  createdAt: CREATED,
  ...overrides,
});

test('the countdown the booking and deposit flow shows is unchanged', () => {
  const held = reservation({});
  equal(
    deadline(held),
    Math.min(Date.parse(held.expiresAt), Date.parse(CREATED) + 600000),
    'a hold runs to the earlier of the server hold and ten minutes',
  );
  const transfer = reservation({ status: 'awaiting_transfer', transferExpiresAt: '2026-12-19T20:00:00+02:00' });
  equal(deadline(transfer), Date.parse('2026-12-19T20:00:00+02:00'), 'a transfer claim runs to the window the server stamped');
  const review = reservation({ status: 'awaiting_review' });
  equal(deadline(review), Number.POSITIVE_INFINITY, 'a claim under review has no countdown');
});

test('money is the served integer in piastres, in both languages', () => {
  equal(money(12500, 'en'), 'EGP 125.00', 'English');
  equal(money(12500, 'ar'), '١٢٥.٠٠ ج.م.', 'Arabic numerals');
  equal(money(0, 'en'), 'EGP 0.00', 'a zero deposit still reads as money');
  equal(money(5, 'en'), 'EGP 0.05', 'and small values keep their two decimals');
});

test('Arabic-Indic digits are converted before they reach the API', () => {
  equal(digits('١٢٣'), '123', 'Arabic-Indic');
  equal(digits('۴۵۶'), '456', 'Extended Arabic-Indic');
  equal(digits('20123456789'), '20123456789', 'Latin digits are left alone');
});

test('the availability request the booking flow makes is unchanged', () => {
  const path = availabilityPath('branch-1', { startAt: '2026-12-20T20:00:00+02:00', endAt: '2026-12-20T21:30:00+02:00' }, 2);
  equal(path.startsWith('/v1/branches/branch-1/availability?'), true, 'the tenant availability route');
  equal(path.includes('partySize=2'), true, 'with the party size');
  equal(path.includes('startAt='), true, 'and the window');
});

test('a menu line still picks its copy by language', () => {
  const item: MenuItem = {
    id: 'item-1',
    name: 'Sayadiya',
    pricePiastres: 24000,
    available: true,
    taglineAr: 'طعم البيت',
    taglineEn: 'Home taste',
    storyAr: 'حكاية عربية',
    storyEn: 'An Arabic story',
  };
  equal(menuCopy(item, 'ar').tagline, 'طعم البيت', 'Arabic tagline');
  equal(menuCopy(item, 'en').tagline, 'Home taste', 'English tagline');
  equal(menuCopy(item, 'en').story, 'An Arabic story', 'the story follows the language');

  const noStory: MenuItem = { id: 'item-2', name: 'Tea', description: 'Mint tea', pricePiastres: 3000, available: true };
  equal(menuCopy(noStory, 'en').story, 'Mint tea', 'the description is the fallback the existing menu uses');
});

import { scopedPath } from '../../api';
test('tenant changes scope booking, login and payment reads without double-prefixing orders', () => {
  for (const path of ['/v1/reservations', '/v1/sessions', '/v1/deposit-methods']) {
    equal(scopedPath(path, 'other'), '/r/other' + path, 'tenant route');
    equal(scopedPath(path), path, 'default route');
  }
  equal(scopedPath('/r/other/v1/orders', 'other'), '/r/other/v1/orders', 'explicit route');
});

import { strings } from '../strings';
import { menuText } from '../menu-copy';
test('explore filters are bilingual and branch names never claim to be payment instructions', () => {
  for (const lang of ['ar', 'en'] as const) {
    for (const key of ['explore.anyCuisine', 'explore.anyPrice']) {
      equal(Boolean(strings[lang][key]), true, key);
    }
  }
  equal(menuText('payment.title', 'en'), 'Order branch', 'branch label');
  equal(menuText('payment.title', 'ar'), 'فرع الطلب', 'Arabic branch label');
});

import { receiptPayload } from '../../receipt';
test('receipt submission sends one supported representation and rejects oversized files', () => {
  const image = 'data:image/png;base64,YQ==';
  equal(receiptPayload(image)?.receiptImage, image, 'inline image');
  equal(receiptPayload('https://example.org/r')?.receiptImageUrl, 'https://example.org/r', 'link');
  equal(receiptPayload('data:image/png;base64,' + 'A'.repeat(48000)), null, 'limit');
  equal(receiptPayload('data:text/html;base64,YQ=='), null, 'format');
});

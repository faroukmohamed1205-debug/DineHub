import { deepEqual, equal, test } from './harness';
import {
  lineAdditional,
  lineKey,
  lineName,
  lineNote,
  lineOptionGroups,
  lineOptions,
  lineTotal,
  type OrderLine,
} from '../order-lines';

/** A post-migration row: lineId plus the served option snapshot. */
const MODERN: OrderLine = {
  lineId: '70000000-0000-4000-8000-000000000001',
  menuItemId: '42000000-0000-4000-8000-000000000094',
  name: 'Turkish coffee',
  nameAr: 'قهوة تركي',
  quantity: 1,
  unitPricePiastres: 5500,
  lineTotalPiastres: 5500,
  status: 'preparing',
  prepMinutes: 5,
  prepStartedAt: '2026-12-15T12:06:00Z',
  notes: 'بدون سكر',
  additionalPiastres: 0,
  selectedOptions: [
    {
      groupId: 'size',
      groupAr: 'الحجم',
      groupEn: 'Size',
      id: 'double',
      labelAr: 'دبل',
      labelEn: 'Double',
      pricePiastres: 5500,
    },
  ],
};

/** A pre-migration row: stored name and price only, none of the added fields. */
const LEGACY: OrderLine = {
  menuItemId: '42000000-0000-4000-8000-000000000094',
  name: 'Turkish coffee',
  quantity: 2,
  unitPricePiastres: 3500,
  lineTotalPiastres: 7000,
  status: 'served',
  prepMinutes: 5,
};

test('order lines: tracking keys on lineId, legacy falls back', () => {
  equal(lineKey(MODERN, 0), MODERN.lineId, 'the served lineId is the key');
  equal(lineKey(LEGACY, 3), LEGACY.menuItemId + '#3', 'a legacy row gets a position-qualified key');
  equal(lineKey(MODERN, 0) === lineKey(LEGACY, 0), false, 'two lines never share a key');
});

test('order lines: the name follows the language', () => {
  equal(lineName(MODERN, 'ar'), 'قهوة تركي', 'Arabic name when served');
  equal(lineName(MODERN, 'en'), 'Turkish coffee', 'English name');
  equal(lineName(LEGACY, 'ar'), 'Turkish coffee', 'a legacy row keeps its stored name');
});

test('order lines: options and notes render honestly', () => {
  deepEqual(lineOptions(MODERN, 'en'), ['Double'], 'English option label');
  deepEqual(lineOptions(MODERN, 'ar'), ['دبل'], 'Arabic option label');
  deepEqual(lineOptions(LEGACY, 'ar'), [], 'a legacy row has no options to show');
  deepEqual(
    lineOptionGroups(MODERN, 'en'),
    [{ group: 'Size', choices: ['Double'] }],
    'grouped under the served group label',
  );
  equal(lineNote(MODERN), 'بدون سكر', 'the note is shown');
  equal(lineNote(LEGACY), null, 'a legacy row has no note');
  equal(lineNote({ ...LEGACY, notes: '   ' }), null, 'a blank note is not a note');
});

test('order lines: totals and per-unit extras come from the server', () => {
  equal(lineTotal(MODERN), 5500, 'the served line total');
  equal(lineTotal(LEGACY), 7000, 'a legacy line total is kept as stored');
  equal(lineAdditional(MODERN), 0, 'no per-unit extras');
  equal(lineAdditional(LEGACY), 0, 'a legacy row has no additional charge');
  equal(lineAdditional({ ...MODERN, additionalPiastres: 300 }), 300, 'a served per-unit extra');
});

test('order lines: two variants of one dish are tracked independently', () => {
  const single: OrderLine = {
    ...MODERN,
    lineId: '70000000-0000-4000-8000-000000000002',
    unitPricePiastres: 3500,
    lineTotalPiastres: 3500,
    selectedOptions: [
      { groupId: 'size', groupAr: 'الحجم', groupEn: 'Size', id: 'single', labelAr: 'سنجل', labelEn: 'Single', pricePiastres: 3500 },
    ],
  };
  equal(lineKey(single, 0) === lineKey(MODERN, 1), false, 'separate keys');
  deepEqual(lineOptions(single, 'en'), ['Single'], 'the single line shows Single');
  deepEqual(lineOptions(MODERN, 'en'), ['Double'], 'the double line still shows Double');
  equal(lineTotal(single) + lineTotal(MODERN), 9000, 'the two lines total 90.00 EGP');
});

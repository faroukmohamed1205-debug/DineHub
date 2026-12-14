import { deepEqual, equal, test } from './harness';
import {
  isOrderLineStatus,
  lineKey,
  lineName,
  lineNote,
  lineOptionGroups,
  lineOptions,
  lineTotal,
  type OrderLine,
} from '../order-lines';

const COFFEE_ID = '42000000-0000-4000-8000-000000000094';
const LINE_ID = '50000000-0000-4000-8000-000000000001';

/** A row as menu customization v1 serves it. */
const SERVED: OrderLine = {
  lineId: LINE_ID,
  menuItemId: COFFEE_ID,
  name: 'Turkish coffee',
  nameAr: 'قهوة تركي',
  quantity: 2,
  unitPricePiastres: 5500,
  lineTotalPiastres: 11000,
  status: 'preparing',
  prepMinutes: 5,
  notes: '  بدون سكر  ',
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
    {
      groupId: 'sugar',
      groupAr: 'السكر',
      groupEn: 'Sugar',
      id: 'none',
      labelAr: 'بدون سكر',
      labelEn: 'No sugar',
    },
  ],
};

/** A row written before the migration: no lineId, no options, no notes. */
const LEGACY: OrderLine = {
  menuItemId: COFFEE_ID,
  name: 'Turkish coffee',
  quantity: 1,
  unitPricePiastres: 3500,
  lineTotalPiastres: 3500,
  status: 'served',
  prepMinutes: 5,
};

test('tracking: a served line is keyed by its lineId, a legacy row by its position', () => {
  equal(lineKey(SERVED, 0), LINE_ID, 'the served lineId is the key');
  equal(lineKey(LEGACY, 3), COFFEE_ID + '#3', 'a pre-migration row keeps a stable position key');
  equal(lineKey({ ...LEGACY, lineId: '' }, 1), COFFEE_ID + '#1', 'an empty lineId falls back too');
});

test('tracking: a legacy row shows no invented options or notes', () => {
  deepEqual(lineOptions(LEGACY, 'ar'), [], 'no options are invented in Arabic');
  deepEqual(lineOptions(LEGACY, 'en'), [], 'no options are invented in English');
  deepEqual(lineOptionGroups(LEGACY, 'ar'), [], 'no option groups are invented');
  equal(lineNote(LEGACY), null, 'no note is invented');
  equal(lineName(LEGACY, 'ar'), 'Turkish coffee', 'a row without an Arabic name keeps the served one');
});

test('tracking: the selected options and notes render as served', () => {
  deepEqual(lineOptions(SERVED, 'ar'), ['دبل', 'بدون سكر'], 'the Arabic labels');
  deepEqual(lineOptions(SERVED, 'en'), ['Double', 'No sugar'], 'the English labels');
  deepEqual(
    lineOptionGroups(SERVED, 'en'),
    [{ group: 'Size', choices: ['Double'] }, { group: 'Sugar', choices: ['No sugar'] }],
    'each option under its group',
  );
  equal(lineName(SERVED, 'ar'), 'قهوة تركي', 'the Arabic name when there is one');
  equal(lineName(SERVED, 'en'), 'Turkish coffee', 'the served name in English');
  equal(lineNote(SERVED), 'بدون سكر', 'the note is trimmed');
  equal(lineNote({ ...SERVED, notes: '   ' }), null, 'a blank note is no note');
  equal(SERVED.quantity, 2, 'the quantity is what the server recorded');
});

test('tracking: the server line total wins over unit times quantity', () => {
  equal(lineTotal(SERVED), 11000, 'the served total is used');
  equal(lineTotal({ ...SERVED, unitPricePiastres: 3500, quantity: 2, lineTotalPiastres: 9000 }), 9000, 'a changed price is the server answer');
  equal(lineTotal({ unitPricePiastres: 3500, quantity: 2 }), 7000, 'a row with no served total falls back to unit times quantity');
});

test('tracking: only a status this app has a sentence for is localised', () => {
  equal(isOrderLineStatus('preparing'), true, 'a known status');
  equal(isOrderLineStatus('ready'), true, 'another known status');
  equal(isOrderLineStatus('unknown-status'), false, 'a status a newer service added is printed as served');
  equal(isOrderLineStatus(''), false, 'an empty status is not localised');
});

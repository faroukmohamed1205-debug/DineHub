import { branchInstant, clockText, shiftDay, slotsNear, wallTime } from '../branch-time';
import { deepEqual, equal, test } from './harness';

test('Arabic and English booking times preserve minutes and distinguish noon from midnight', () => {
  equal(clockText('الساعة ٨ بالليل'), '20:00', 'Egyptian evening');
  equal(clockText('٨:١٥ م'), '20:15', 'Arabic minutes');
  equal(clockText('12 am'), '00:00', 'midnight');
  equal(clockText('۱۲ مساء'), '12:00', 'noon');
  equal(clockText('at 8:30 PM'), '20:30', 'English');
  for (const bad of ['24:00', '12:60', '13 pm', '00 am', 'tomorrow']) equal(clockText(bad), undefined, bad);
});

test('the same Cairo reservation is independent of the phone zone', () => {
  const utc = Date.parse('2026-12-24T18:00:00Z');
  equal(branchInstant('2026-12-24 20:00', 'Africa/Cairo'), utc, 'winter offset');
  equal(wallTime(utc, 'Africa/Cairo'), '2026-12-24 20:00', 'local display');
  equal(wallTime(utc, 'America/New_York'), '2026-12-24 13:00', 'same instant');
  equal(shiftDay('2026-12-31', 1), '2027-01-01', 'year boundary');
});

test('skip missing and repeated local minutes and invalid calendar dates', () => {
  for (const wall of ['2026-03-08 02:30', '2026-11-01 01:30', '2026-02-30 11:00']) {
    equal(Number.isNaN(branchInstant(wall, 'America/New_York')), true, wall);
  }
});

test('nearby times exclude past starts and keep overnight sitting length', () => {
  const slots = slotsNear('2026-12-24', '23:30', 'Africa/Cairo', 105, Date.parse('2026-12-24T21:00Z'));
  deepEqual(slots.map(row => row.label), ['23:30'], 'no spill into another start date');
  equal(slots[0].slot.endAt, '2026-12-24T23:15:00.000Z', 'ends after local midnight');
});

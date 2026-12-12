import { format, strings, text } from '../strings';
import { assert, deepEqual, equal, test } from './harness';

const placeholders = (value: string): string[] => (value.match(/\{(\w+)\}/g) ?? []).sort();

test('every string exists in Arabic and in English', () => {
  const ar = Object.keys(strings.ar).sort();
  const en = Object.keys(strings.en).sort();
  deepEqual(ar, en, 'the two dictionaries carry the same keys');
  for (const key of ar) {
    assert((strings.ar[key] ?? '').trim().length > 0, 'the Arabic copy for ' + key + ' is not empty');
    assert((strings.en[key] ?? '').trim().length > 0, 'the English copy for ' + key + ' is not empty');
  }
});

test('a placeholder means the same thing in both languages', () => {
  for (const key of Object.keys(strings.ar)) {
    deepEqual(placeholders(strings.ar[key] ?? ''), placeholders(strings.en[key] ?? ''), 'the placeholders in ' + key + ' match');
  }
});

test('the lookup falls back instead of printing a raw key', () => {
  equal(text('en', 'status.confirmed'), 'Confirmed', 'English');
  equal(text('ar', 'order.ready'), 'جاهز', 'Arabic');
  equal(text('en', 'no.such.key'), 'no.such.key', 'an unknown key stays visible rather than empty');
  equal(text('ar', 'explore.results', { count: 3 }), '٣ نتيجة'.replace('٣', '3'), 'a placeholder is substituted');
});

test('a missing value leaves the placeholder rather than printing undefined', () => {
  equal(format('{count} results'), '{count} results', 'no variables at all');
  equal(format('{count} results', { other: 1 }), '{count} results', 'a missing variable');
  equal(format('{count} results', { count: 2 }), '2 results', 'a present variable');
});

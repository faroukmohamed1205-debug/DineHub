import { money } from '../../api';
import { equal, test } from './harness';

/**
 * Currency formatting.
 *
 * `money()` is the one place a price becomes text: it takes the integer piastres
 * the API serves and splits them as digits, so no division ever rounds a price and
 * no float error can appear in a receipt. The plain single-price case is already
 * asserted in storefront.test.ts; these are the boundaries that case does not
 * reach — zero, a sub-pound amount, a large amount, and the Arabic rendering of a
 * number whose digits must all be mapped.
 */

test('money: piastres are split as digits, so no amount is ever rounded', () => {
  equal(money(0, 'en'), 'EGP 0.00', 'zero is zero, not an empty string');
  equal(money(5, 'en'), 'EGP 0.05', 'five piastres keep their leading zero');
  equal(money(35, 'en'), 'EGP 0.35', 'thirty-five piastres are under one pound');
  equal(money(100, 'en'), 'EGP 1.00', 'one hundred piastres is exactly one pound');
  equal(money(123456789, 'en'), 'EGP 1234567.89', 'a large amount keeps every digit');
  equal(
    money(9007199254740991, 'en'),
    'EGP 90071992547409.91',
    'MAX_SAFE_INTEGER is split as text, so no float precision is lost',
  );
});

test('money: Arabic renders Arabic-Indic digits and the Egyptian pound suffix', () => {
  equal(money(0, 'ar'), '٠.٠٠ ج.م.', 'zero in Arabic-Indic digits');
  equal(money(5, 'ar'), '٠.٠٥ ج.م.', 'the piastres keep their place');
  equal(money(123456789, 'ar'), '١٢٣٤٥٦٧.٨٩ ج.م.', 'every digit is mapped, none is dropped');
  equal(money(3500), '٣٥.٠٠ ج.م.', 'the default language is Arabic, which is what the app ships');
  equal(/[0-9]/.test(money(123456789, 'ar')), false, 'no Latin digit survives in the Arabic rendering');
});

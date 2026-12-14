import { deepEqual, equal, test } from './harness';
import {
  addVariant,
  editVariant,
  emptyVariantCart,
  previewTotal,
  variantOrderLines,
  type VariantCart,
} from '../menu-cart';
import type { MenuDish } from '../menu';
import { money } from '../../api';

const BRANCH = '10000000-0000-4000-8000-000000000015';
const COFFEE_ID = '42000000-0000-4000-8000-000000000094';

/** Turkish coffee: the required size group replaces the advertised price. */
const COFFEE: MenuDish = {
  id: COFFEE_ID,
  categorySlug: 'hot-drinks',
  name: 'Turkish coffee',
  nameAr: 'قهوة تركي',
  description: '',
  descriptionAr: '',
  pricePiastres: 3500,
  available: true,
  prepMinutes: 5,
  choiceGroups: [
    {
      id: 'size',
      labelAr: 'الحجم',
      labelEn: 'Size',
      required: true,
      choices: [
        { id: 'single', labelAr: 'سنجل', labelEn: 'Single', pricePiastres: 3500 },
        { id: 'double', labelAr: 'دبل', labelEn: 'Double', pricePiastres: 5500 },
      ],
    },
  ],
};

const lookup = (id: string): MenuDish | undefined => (id === COFFEE_ID ? COFFEE : undefined);

const build = (spec: { size: string; notes: string; quantity: number }[]): VariantCart => {
  let cart = emptyVariantCart;
  for (const line of spec) {
    cart = addVariant(cart, BRANCH, COFFEE_ID, { size: [line.size] }, line.notes, line.quantity).cart;
  }
  return cart;
};

test('cart edit: changing the options keeps the quantity', () => {
  const cart = build([{ size: 'single', notes: '', quantity: 3 }]);
  const key = cart.lines[0].key;
  const edited = editVariant(cart, key, COFFEE_ID, { size: ['double'] }, '');
  equal(edited.rejected, false, 'the line is in the cart');
  equal(edited.merged, false, 'there was no double to merge into');
  equal(edited.cart.lines.length, 1, 'still one line');
  equal(edited.cart.lines[0].quantity, 3, 'the quantity is preserved');
  deepEqual(edited.cart.lines[0].selections, { size: ['double'] }, 'the line carries the new choice');
  equal(previewTotal(edited.cart, lookup), 16500, 'three doubles at the served 55.00 EGP');
});

test('cart edit: editing into a variant the cart already holds merges the two lines', () => {
  const cart = build([
    { size: 'single', notes: '', quantity: 1 },
    { size: 'double', notes: '', quantity: 1 },
  ]);
  equal(cart.lines.length, 2, 'a single and a double are two lines');
  const single = cart.lines.filter(line => line.selections.size[0] === 'single')[0];
  const edited = editVariant(cart, single.key, COFFEE_ID, { size: ['double'] }, '');
  equal(edited.merged, true, 'the edited line joined the double that was already there');
  equal(edited.cart.lines.length, 1, 'two lines became one');
  equal(edited.cart.lines[0].quantity, 2, 'both quantities are kept');
  equal(previewTotal(edited.cart, lookup), 11000, 'two doubles at the served price');
});

test('cart edit: a line that is not in the cart is refused, not invented', () => {
  const cart = build([{ size: 'single', notes: '', quantity: 1 }]);
  const edited = editVariant(cart, 'not-a-line', COFFEE_ID, { size: ['double'] }, '');
  equal(edited.rejected, true, 'the edit is refused');
  equal(edited.merged, false, 'nothing was merged');
  equal(edited.cart, cart, 'the cart is returned untouched');
  equal(edited.cart.lines.length, 1, 'no line was added');
  equal(edited.cart.lines[0].selections.size[0], 'single', 'the existing line still holds its choice');
});

test('cart edit: notes travel trimmed and no line carries a price', () => {
  const cart = build([{ size: 'single', notes: '', quantity: 2 }]);
  const key = cart.lines[0].key;
  const edited = editVariant(cart, key, COFFEE_ID, { size: ['double'] }, '  بدون سكر  ', 5);
  equal(edited.cart.lines[0].quantity, 5, 'an explicit quantity is used');
  equal(edited.cart.lines[0].notes, 'بدون سكر', 'the note is trimmed');
  const lines = variantOrderLines(edited.cart);
  equal(lines.length, 1, 'one line is submitted');
  deepEqual(lines[0].selections, { size: ['double'] }, 'the new choice is submitted');
  equal(lines[0].notes, 'بدون سكر', 'the note travels with the line');
  equal(Object.prototype.hasOwnProperty.call(lines[0], 'unitPricePiastres'), false, 'no client unit price');
  equal(Object.prototype.hasOwnProperty.call(lines[0], 'lineTotalPiastres'), false, 'no client line total');
  equal(
    editVariant(cart, key, COFFEE_ID, { size: ['double'] }, '', 0).cart.lines[0].quantity,
    1,
    'a line cannot be edited down to nothing',
  );
});

test('cart edit: a single and a double in one order are two lines worth 90.00 EGP', () => {
  const cart = build([
    { size: 'single', notes: '', quantity: 1 },
    { size: 'double', notes: '', quantity: 1 },
  ]);
  equal(cart.lines.length, 2, 'the variants stay separate lines');
  equal(previewTotal(cart, lookup), 9000, '35.00 + 55.00 = 90.00 EGP');
  equal(money(previewTotal(cart, lookup), 'en'), 'EGP 90.00', 'the customer reads 90.00 EGP');
  deepEqual(
    variantOrderLines(cart),
    [
      { menuItemId: COFFEE_ID, quantity: 1, selections: { size: ['double'] } },
      { menuItemId: COFFEE_ID, quantity: 1, selections: { size: ['single'] } },
    ],
    'the documented body: one line per variant, no prices',
  );
});

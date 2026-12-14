import { deepEqual, equal, test } from './harness';
import {
  addVariant,
  emptyVariantCart,
  previewTotal,
  removeVariant,
  setVariantQuantity,
  switchVariantRestaurant,
  variantCount,
  variantOrderLines,
  type VariantCart,
} from '../menu-cart';
import type { MenuDish } from '../menu';

const BRANCH = '10000000-0000-4000-8000-000000000015';
const OTHER = '10000000-0000-4000-8000-000000000016';
const COFFEE_ID = '42000000-0000-4000-8000-000000000094';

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

const withTwoCoffees = (): VariantCart => {
  const first = addVariant(emptyVariantCart, BRANCH, COFFEE_ID, { size: ['single'] }, '', 1);
  const second = addVariant(first.cart, BRANCH, COFFEE_ID, { size: ['double'] }, '', 1);
  return second.cart;
};

test('cart: different variants stay separate lines', () => {
  const cart = withTwoCoffees();
  equal(cart.lines.length, 2, 'single and double are two lines');
  equal(variantCount(cart), 2, 'two units');
  equal(previewTotal(cart, lookup), 9000, 'the preview totals 90.00 EGP from served prices');
});

test('cart: identical variants combine by quantity', () => {
  const first = addVariant(emptyVariantCart, BRANCH, COFFEE_ID, { size: ['single'] }, '', 1);
  const second = addVariant(first.cart, BRANCH, COFFEE_ID, { size: ['single'] }, '', 2);
  equal(second.cart.lines.length, 1, 'one line');
  equal(second.cart.lines[0].quantity, 3, 'quantities add up');
  equal(variantCount(second.cart), 3, 'three units');
});

test('cart: notes are part of the line identity', () => {
  const first = addVariant(emptyVariantCart, BRANCH, COFFEE_ID, { size: ['single'] }, '', 1);
  const second = addVariant(first.cart, BRANCH, COFFEE_ID, { size: ['single'] }, 'بدون سكر', 1);
  equal(second.cart.lines.length, 2, 'a different note is a different line');
  const third = addVariant(second.cart, BRANCH, COFFEE_ID, { size: ['single'] }, 'بدون سكر', 1);
  equal(third.cart.lines.length, 2, 'the same note combines');
  equal(third.cart.lines.filter(line => line.notes === 'بدون سكر')[0].quantity, 2, 'combined by quantity');
});

test('cart: one restaurant per order', () => {
  const cart = withTwoCoffees();
  const foreign = addVariant(cart, OTHER, COFFEE_ID, { size: ['single'] }, '', 1);
  equal(foreign.rejected, true, 'a foreign branch is refused');
  equal(foreign.cart.lines.length, 2, 'the cart is unchanged');
});

test('cart: switching restaurant clears the lines', () => {
  const cart = withTwoCoffees();
  const switched = switchVariantRestaurant(cart, OTHER);
  equal(switched.branchId, OTHER, 'the new branch is active');
  equal(switched.lines.length, 0, 'the old lines are gone');
  equal(switchVariantRestaurant(cart, BRANCH).lines.length, 2, 'the same branch keeps the cart');
});

test('cart: a line can be edited or removed', () => {
  const cart = withTwoCoffees();
  const key = cart.lines[0].key;
  const edited = setVariantQuantity(cart, key, 4);
  equal(edited.lines[0].quantity, 4, 'quantity is set outright');
  equal(edited.lines[0].key, key, 'the variant identity is preserved');
  equal(setVariantQuantity(cart, key, 0).lines.length, 1, 'zero removes the line');
  equal(removeVariant(cart, key).lines.length, 1, 'removal drops one line');
});

test('cart: the submitted body carries no prices', () => {
  const lines = variantOrderLines(withTwoCoffees());
  equal(lines.length, 2, 'two lines');
  deepEqual(
    lines.map(line => line.selections),
    [{ size: ['double'] }, { size: ['single'] }],
    'each line keeps its own selection, in a stable order',
  );
  for (const line of lines) {
    equal(Object.prototype.hasOwnProperty.call(line, 'unitPricePiastres'), false, 'no client unit price');
    equal(Object.prototype.hasOwnProperty.call(line, 'lineTotalPiastres'), false, 'no client line total');
  }
});

test('cart: an empty cart submits nothing', () => {
  deepEqual(variantOrderLines(emptyVariantCart), [], 'no lines');
  equal(previewTotal(emptyVariantCart, lookup), 0, 'no total');
});

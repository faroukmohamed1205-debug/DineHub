import { deepEqual, equal, test } from './harness';
import {
  basePriceGroup,
  isBasePriceGroup,
  maxSelectable,
  normalizeSelections,
  optionLabels,
  orderLine,
  orderRequest,
  unitPrice,
  validateSelections,
  variantKey,
  type MenuDish,
} from '../menu';

/** The two Turkish coffees from the contract: 35.00 single, 55.00 double. */
const COFFEE: MenuDish = {
  id: '42000000-0000-4000-8000-000000000094',
  categorySlug: 'hot-drinks',
  name: 'Turkish coffee',
  nameAr: 'قهوة تركي',
  description: 'Finely ground, served in a small cup.',
  descriptionAr: 'مطحونة ناعم، تتقدم في فنجان صغير.',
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
    {
      id: 'sugar',
      labelAr: 'السكر',
      labelEn: 'Sugar',
      required: false,
      choices: [
        { id: 'free', labelAr: 'بدون سكر', labelEn: 'No sugar' },
        { id: 'extra', labelAr: 'سكر زيادة', labelEn: 'Extra sugar', extraPiastres: 200 },
      ],
    },
    {
      id: 'sauce',
      labelAr: 'الإضافات',
      labelEn: 'Extras',
      required: false,
      maxSelections: 2,
      choices: [
        { id: 'milk', labelAr: 'لبن', labelEn: 'Milk', extraPiastres: 300 },
        { id: 'cardamom', labelAr: 'حبهان', labelEn: 'Cardamom', extraPiastres: 100 },
        { id: 'cinnamon', labelAr: 'قرفة', labelEn: 'Cinnamon', extraPiastres: 100 },
      ],
    },
  ],
};

const PLAIN: MenuDish = {
  id: '42000000-0000-4000-8000-000000000095',
  categorySlug: 'dessert',
  name: 'Basbousa',
  nameAr: 'بسبوسة',
  description: 'Semolina cake.',
  descriptionAr: 'كيكة سميد.',
  pricePiastres: 2000,
  available: true,
  prepMinutes: 3,
  choiceGroups: [],
};

test('menu: the size group is the base-price group', () => {
  const group = basePriceGroup(COFFEE);
  equal(group ? group.id : 'none', 'size', 'size replaces the base price');
  equal(isBasePriceGroup(COFFEE.choiceGroups[2]), false, 'an extras group never replaces the price');
  equal(maxSelectable(COFFEE.choiceGroups[0]), 1, 'maxSelections defaults to single select');
  equal(maxSelectable(COFFEE.choiceGroups[2]), 2, 'an explicit limit is respected');
});

test('menu: single is 35.00 and double is 55.00', () => {
  equal(unitPrice(COFFEE, { size: ['single'] }), 3500, 'single price');
  equal(unitPrice(COFFEE, { size: ['double'] }), 5500, 'double price');
});

test('menu: extras add to the unit price, per unit', () => {
  equal(unitPrice(COFFEE, { size: ['single'], sauce: ['milk'] }), 3800, 'single plus milk');
  equal(
    unitPrice(COFFEE, { size: ['double'], sauce: ['milk', 'cardamom'] }),
    5900,
    'double plus two extras',
  );
  equal(unitPrice(PLAIN, {}), 2000, 'a dish with no groups keeps its advertised price');
});

test('menu: the two-variant order totals 90.00 EGP', () => {
  const single = unitPrice(COFFEE, { size: ['single'] }) * 1;
  const double = unitPrice(COFFEE, { size: ['double'] }) * 1;
  equal(single + double, 9000, 'one single and one double is 90.00 EGP');
});

test('menu: a required group must be chosen', () => {
  const missing = validateSelections(COFFEE, {});
  equal(missing.ok, false, 'an empty selection is refused');
  deepEqual(missing.missing, ['size'], 'the required size group is named');
  equal(validateSelections(COFFEE, { size: ['single'] }).ok, true, 'a valid single is accepted');
});

test('menu: limits, duplicates and unknown ids are refused', () => {
  equal(validateSelections(COFFEE, { size: ['single', 'double'] }).ok, false, 'single select takes one');
  equal(validateSelections(COFFEE, { size: ['single', 'single'] }).ok, false, 'a duplicate is refused');
  equal(validateSelections(COFFEE, { size: ['large'] }).ok, false, 'an unknown choice is refused');
  equal(validateSelections(COFFEE, { size: ['single'], bogus: ['x'] }).ok, false, 'an unknown group is refused');
  equal(
    validateSelections(COFFEE, { size: ['single'], sauce: ['milk', 'cardamom', 'cinnamon'] }).ok,
    false,
    'the maxSelections limit is enforced',
  );
  equal(validateSelections(COFFEE, { size: ['single'], sauce: ['milk', 'cardamom'] }).ok, true, 'two of two allowed');
});

test('menu: normalization is canonical, so identical picks key the same', () => {
  deepEqual(
    normalizeSelections(COFFEE, { sauce: ['milk', 'cardamom'], size: ['single'] }),
    { size: ['single'], sauce: ['cardamom', 'milk'] },
    'groups and choices are sorted',
  );
  deepEqual(normalizeSelections(COFFEE, { size: ['nope'] }), {}, 'unknown ids are dropped');
  equal(
    variantKey('x', normalizeSelections(COFFEE, { sauce: ['milk', 'cardamom'], size: ['single'] }), ''),
    variantKey('x', { size: ['single'], sauce: ['cardamom', 'milk'] }, '   '),
    'the same picks in another order are the same variant',
  );
  equal(
    variantKey('x', { size: ['single'] }, ''),
    variantKey('x', { size: ['double'] }, ''),
    false,
    'a different size is a different variant',
  );
  equal(
    variantKey('x', { size: ['single'] }, ''),
    variantKey('x', { size: ['single'] }, 'بدون سكر'),
    false,
    'different notes are different variants',
  );
});

test('menu: option labels follow the language', () => {
  deepEqual(optionLabels(COFFEE, { size: ['double'], sauce: ['milk'] }, 'en'), ['Double', 'Milk'], 'English');
  deepEqual(optionLabels(COFFEE, { size: ['double'], sauce: ['milk'] }, 'ar'), ['دبل', 'لبن'], 'Arabic');
  deepEqual(optionLabels(PLAIN, {}, 'ar'), [], 'no groups means no labels');
});

test('menu: the order line matches the documented body', () => {
  deepEqual(
    orderLine(COFFEE.id, 1, { size: ['single'] }, ''),
    { menuItemId: COFFEE.id, quantity: 1, selections: { size: ['single'] } },
    'a variant line',
  );
  deepEqual(
    orderLine(COFFEE.id, 1, { size: ['double'] }, 'بدون سكر'),
    { menuItemId: COFFEE.id, quantity: 1, selections: { size: ['double'] }, notes: 'بدون سكر' },
    'a variant line with notes',
  );
  deepEqual(orderLine(PLAIN.id, 2, {}, '  '), { menuItemId: PLAIN.id, quantity: 2 }, 'plain items omit selections');
  equal(orderLine(PLAIN.id, 500, {}).quantity, 99, 'quantity is capped at the documented 99');
  equal(orderLine(PLAIN.id, 0, {}).quantity, 1, 'quantity is at least one');
  equal((orderLine(PLAIN.id, 1, {}, 'x'.repeat(600)).notes ?? '').length, 500, 'notes are capped at 500');
});

test('menu: the request holds the two coffee variants', () => {
  const request = orderRequest([
    orderLine(COFFEE.id, 1, { size: ['single'] }),
    orderLine(COFFEE.id, 1, { size: ['double'] }, 'بدون سكر'),
  ]);
  equal(request.items.length, 2, 'two separate lines');
  deepEqual(request.items[0].selections, { size: ['single'] }, 'first variant');
  deepEqual(request.items[1].selections, { size: ['double'] }, 'second variant');
  equal(request.items[1].notes, 'بدون سكر', 'the note travels with its own line');
});

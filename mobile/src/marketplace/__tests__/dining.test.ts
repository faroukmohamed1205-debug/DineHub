import { deepEqual, equal, test } from './harness';
import { diningRequest, parseBudget, pickVenue, recommendDishes } from '../dining';

const chicken = {
  id: 'a', categorySlug: 'grill', name: 'Grilled chicken', nameAr: 'دجاج مشوي',
  description: '', descriptionAr: '', pricePiastres: 12500, available: true,
};
const pizza = { ...chicken, id: 'b', name: 'Pizza', nameAr: 'بيتزا', categorySlug: 'pizza', pricePiastres: 9000 };
const grill = { slug: 'grill', ar: 'مشويات', en: 'Grill' };
const saved = { restaurantId: 'a', available: true, openNow: true, cuisine: grill };
const similar = { ...saved, restaurantId: 'b' };
const favorite = (id: string) => id === 'a';
const available = () => false;

test('Arabic and Persian digits convert exactly to integer piastres', () => {
  equal(parseBudget(' ٥٠٠ '), 50000, 'Arabic');
  equal(parseBudget('۱۲'), 1200, 'Persian');
  equal(parseBudget(''), null, 'optional');
  for (const invalid of ['0', '12.5', '-5', '2e4', '10 EGP']) equal(parseBudget(invalid), 0, invalid);
});

test('bilingual ranking respects the exact party budget', () => {
  for (const query of ['فراخ', 'الدَّجَاج', 'CHICKEN', 'مشويات']) {
    const results = recommendDishes([pizza, chicken], query, 4, 50000, available);
    equal(results[0].dish.id, 'a', query);
    equal(results[0].total, 50000, '4 base prices');
    equal(recommendDishes([chicken], query, 4, 49999, available).length, 0, 'one piastre over budget');
  }
});

test('no fabricated choices or cross-branch carryover', () => {
  equal(recommendDishes([pizza], 'chicken', 1, null, available).length, 0, 'no match');
  equal(recommendDishes([chicken], 'chicken', 1, null, () => true).length, 0, 'temporary sellout');
  equal(recommendDishes([{ ...chicken, available: false }], '', 1, null, available).length, 0, 'unavailable');
  equal(recommendDishes([chicken], '', 0, null, available).length, 0, 'invalid party');
  deepEqual(recommendDishes([chicken, pizza], '', 2, 25000, available).map(r => r.dish.id), ['b', 'a'], 'budget only');
});

test('venues use visible results only and do not claim a table is free', () => {
  const paused = { ...saved, restaurantId: 'paused', available: false };
  const all = [saved, similar, paused];
  equal(pickVenue(all, all, favorite)?.venue.restaurantId, 'b', 'related cuisine');
  equal(pickVenue([saved], all, favorite)?.venue.restaurantId, 'a', 'area respected');
  equal(pickVenue([paused], all, favorite), undefined, 'paused venue');
  equal(pickVenue(all, all, favorite, 'cafe'), undefined, 'unmatched cuisine');
  equal(pickVenue([similar], all, () => false)?.reason, 'open', 'cold start');
});

test('local request parser understands Egyptian Arabic and English and refuses unsupported constraints', () => {
  deepEqual(diningRequest('احنا ٤ وعايزين فراخ بميزانية ٢٠٠٠ جنيه'), { guests: 4, query: 'فراخ', budget: '2000' }, 'Egyptian Arabic');
  deepEqual(diningRequest('Chicken for 4 under 2000 EGP'), { guests: 4, query: 'chicken', budget: '2000' }, 'English');
  for (const text of ['فراخ من غير لبن', 'pizza without cheese', 'فراخ الساعة ٨', 'coffee for 0', 'chicken for 11']) {
    equal(diningRequest(text), null, 'unsupported request: ' + text);
  }
});

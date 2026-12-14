import { ApiError } from '../../api';
import type { MenuDish } from '../menu';
import { MENU_PAGE_SIZE, collectDishMenu, type MenuPageFetcher } from '../menu-route';
import { equal, test } from './harness';

const dish = (index: number): MenuDish => ({
  id: '20000000-0000-4000-8000-' + String(index).padStart(12, '0'),
  categorySlug: 'category-' + String(index % 17),
  name: 'Dish ' + String(index),
  nameAr: 'صنف ' + String(index),
  description: '',
  descriptionAr: '',
  pricePiastres: 1000 + index,
  available: true,
  prepMinutes: 5,
  choiceGroups: [],
});

/**
 * The route's own paging: a full page carries a nextCursor, the last one carries
 * null. 139 dishes at the default page size are 50, 50 and 39.
 */
function served(count: number, pageSize: number = MENU_PAGE_SIZE) {
  const asked: (string | null)[] = [];
  const fetchPage: MenuPageFetcher = cursor => {
    asked.push(cursor);
    const start = cursor === null ? 0 : Number(cursor);
    const end = Math.min(start + pageSize, count);
    const items: MenuDish[] = [];
    for (let index = start; index < end; index += 1) items.push(dish(index));
    return Promise.resolve({ items, nextCursor: end < count ? String(end) : null });
  };
  return { asked, fetchPage };
}

test('menu: all 139 dishes across 17 categories are reachable', async () => {
  const { asked, fetchPage } = served(139);
  const read = await collectDishMenu(fetchPage);
  equal(read.error, undefined, 'the whole menu was read');
  equal(read.dishes.length, 139, 'every dish arrived');
  equal(asked.length, 3, '50 + 50 + 39 is three pages');
  equal(asked[0], null, 'the first page asks for no cursor');
  equal(asked[1], '50', 'the second page asks with the first nextCursor');
  equal(asked[2], '100', 'the third page asks with the second nextCursor');
  equal(new Set(read.dishes.map(item => item.id)).size, 139, 'no dish is served twice');
  equal(new Set(read.dishes.map(item => item.categorySlug)).size, 17, 'the 17 categories all arrive');
  equal(read.dishes[138].id, dish(138).id, 'the last dish of the last page is there');
});

test('menu: an empty page ends the walk', async () => {
  let calls = 0;
  const fetchPage: MenuPageFetcher = () => {
    calls += 1;
    return Promise.resolve({ items: [], nextCursor: 'more' });
  };
  const read = await collectDishMenu(fetchPage);
  equal(calls, 1, 'an empty page is not asked for twice');
  equal(read.dishes.length, 0, 'nothing is invented');
  equal(read.error, undefined, 'an empty page is not an error');
});

test('menu: a failed page keeps what arrived and surfaces the error', async () => {
  const { fetchPage } = served(139);
  let calls = 0;
  const failing: MenuPageFetcher = cursor => {
    calls += 1;
    if (calls === 2) return Promise.reject(new ApiError('NETWORK'));
    return fetchPage(cursor);
  };
  const read = await collectDishMenu(failing);
  equal(read.dishes.length, 50, 'the first page stays usable');
  equal(read.error instanceof ApiError, true, 'the failure is surfaced');
  equal(read.error instanceof ApiError ? read.error.code : '', 'NETWORK', 'the route’s own code');
  equal(calls, 2, 'the walk stops at the failed page');
});

test('menu: a duplicate id is kept once', async () => {
  const fetchPage: MenuPageFetcher = cursor => Promise.resolve(
    cursor === null
      ? { items: [dish(0), dish(1)], nextCursor: 'second' }
      : { items: [dish(1), dish(2)], nextCursor: null },
  );
  const read = await collectDishMenu(fetchPage);
  equal(read.dishes.length, 3, 'the overlapping dish is not doubled');
  equal(read.dishes[2].id, dish(2).id, 'the dish after the overlap is kept');
});

test('menu: a walk cancelled on a restaurant switch stops at the page boundary', async () => {
  const { asked, fetchPage } = served(139);
  let stale = false;
  const read = await collectDishMenu(async cursor => {
    const page = await fetchPage(cursor);
    // The customer left this restaurant while the page was in flight.
    stale = true;
    return page;
  }, () => stale);
  equal(asked.length, 1, 'the next page is never asked for');
  equal(read.dishes.length, 50, 'only the page already in flight is kept');
  equal(read.error, undefined, 'a cancelled walk is not an error');
});

test('menu: a repeated cursor does not loop', async () => {
  let calls = 0;
  const fetchPage: MenuPageFetcher = () => {
    calls += 1;
    return Promise.resolve({ items: [dish(calls)], nextCursor: 'same' });
  };
  const read = await collectDishMenu(fetchPage);
  equal(calls, 2, 'the same cursor is followed once');
  equal(read.dishes.length, 2, 'both pages are kept');
});

test('menu: a page with no items array is refused, not read as empty', async () => {
  const read = await collectDishMenu(() => Promise.resolve({ items: undefined, nextCursor: null }));
  equal(read.dishes.length, 0, 'no dish is invented');
  equal(read.error instanceof ApiError, true, 'the body is reported');
});

test('menu: a bare array is still a complete menu', async () => {
  const read = await collectDishMenu(() => Promise.resolve([dish(0), dish(1)]));
  equal(read.dishes.length, 2, 'both dishes are kept');
  equal(read.error, undefined, 'no error');
});

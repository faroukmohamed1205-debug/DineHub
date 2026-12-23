import { ApiError, type DirectoryHours, type DirectoryRestaurant, type DirectoryTag } from '../../api';
import { cardFromListing, readAreas, readDirectory, readDirectoryDetail, readDirectoryPage } from '../catalog';
import { assert, deepEqual, equal, fail, failure, test } from './harness';
import { jsonReply, stubFetch, type Call } from './stub-fetch';

const signal = () => new AbortController().signal;
const ORIGIN = 'https://api.dinehub.test';

const WEEK: DirectoryHours[] = Array.from({ length: 7 }, () => ({ opensAt: '12:00', closesAt: '23:30' }));

const GOLDEN: DirectoryRestaurant = {
  restaurantId: '1f0f8c1e-2b3a-4c5d-8e9f-0a1b2c3d4e5f',
  branchId: '2a1b9d2f-3c4b-5d6e-9f0a-1b2c3d4e5f60',
  slug: 'golden-jewel',
  name: { ar: 'جولدن جويل', en: 'Golden Jewel' },
  description: { ar: 'مطبخ مصري', en: 'Egyptian kitchen' },
  logoUrl: 'https://cdn.dinehub.test/golden-jewel/logo.png',
  coverUrl: 'https://cdn.dinehub.test/golden-jewel/cover.jpg',
  area: { slug: 'zamalek', ar: 'الزمالك', en: 'Zamalek' },
  city: { ar: 'القاهرة', en: 'Cairo' },
  cuisine: { slug: 'seafood', ar: 'بحري', en: 'Seafood' },
  hours: WEEK,
  timeZone: 'Africa/Cairo',
  openNow: true,
  available: true,
  priceRange: 2,
  depositPiastres: 5000,
  coordinates: null,
  rating: null,
};

const page = <T>(items: T[], total = items.length) => ({ items, page: 1, pageSize: 20, total });

test('an empty directory stays empty, never invented restaurants', async () => {
  const calls = stubFetch(jsonReply(page([])));
  const items = await readDirectory({}, signal());
  deepEqual(items, [], 'an empty page renders nothing');
  equal(calls.length, 1, 'one request for one empty page');
  const first: Call | undefined = calls[0];
  if (!first) fail('the app did not call the directory');
  assert(first.url.startsWith(ORIGIN + '/v1/directory/restaurants'), 'GET /v1/directory/restaurants');
  equal(first.headers.Authorization, undefined, 'the directory is public: no Authorization header');
});

test('the documented filters and paging reach the URL', async () => {
  const calls = stubFetch(jsonPayload => ({
    body: jsonPayload.url.includes('page=2') ? page([], 0) : page([GOLDEN]),
  }));
  const items = await readDirectory({
    q: 'nile',
    area: 'zamalek',
    cuisine: 'seafood',
    priceRange: 2,
    available: true,
    openNow: false,
    sort: 'nameEn',
  }, signal());
  deepEqual(items, [GOLDEN], 'the served row is passed through untouched');
  const first: Call | undefined = calls[0];
  if (!first) fail('the app did not call the directory');
  for (const part of ['q=nile', 'area=zamalek', 'cuisine=seafood', 'priceRange=2', 'available=true', 'openNow=false', 'sort=nameEn', 'page=1']) {
    assert(first.url.includes(part), 'the query carries ' + part);
  }
  assert(first.url.includes('pageSize='), 'and a page size');
});

test('a page is asked for by number and size', async () => {
  const calls = stubFetch(jsonReply(page([GOLDEN], 41)));
  const result = await readDirectoryPage({ area: 'zamalek' }, 2, 50, signal());
  equal(result.total, 41, 'the total is what the server counted before paging');
  deepEqual(result.items, [GOLDEN], 'the page rows');
  const first: Call | undefined = calls[0];
  if (!first) fail('the app did not call the directory');
  assert(first.url.includes('page=2'), 'page=2');
  assert(first.url.includes('pageSize=50'), 'pageSize=50');
});

test('a listing keeps the nulls the server serves instead of inventing values', async () => {
  stubFetch(jsonReply(page([GOLDEN])));
  const items = await readDirectory({}, signal());
  const first: DirectoryRestaurant | undefined = items[0];
  if (!first) fail('the served listing was dropped');
  equal(first.rating, null, 'a rating is never synthesised');
  equal(first.coordinates, null, 'and neither are coordinates');
  deepEqual(first.hours, WEEK, 'the seven Monday-first intervals are passed through');
});

test('the detail route is asked for by slug', async () => {
  const calls = stubFetch(jsonReply(GOLDEN));
  const detail = await readDirectoryDetail('golden-jewel', signal());
  equal(detail.slug, 'golden-jewel', 'the served detail');
  const first: Call | undefined = calls[0];
  if (!first) fail('the app did not call the detail route');
  equal(first.url, ORIGIN + '/v1/directory/restaurants/golden-jewel', 'GET /v1/directory/restaurants/{slug}');
  equal(first.headers.Authorization, undefined, 'still public');
});

test('an unpublished or suspended slug is a 404, not a broken screen', async () => {
  stubFetch({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'not found', requestId: 'r5' } } });
  const error = await failure(() => readDirectoryDetail('gone', signal()), 'a missing slug must fail');
  assert(error instanceof ApiError, 'the app gets its own error type');
  equal((error as ApiError).code, 'NOT_FOUND', 'and the documented code');
});

test('an offline device is a network failure, not an empty directory', async () => {
  stubFetch(() => { throw new Error('offline'); });
  const error = await failure(() => readDirectory({}, signal()), 'an offline read must fail');
  assert(error instanceof ApiError, 'the app gets its own error type');
  equal((error as ApiError).code, 'NETWORK', 'the code the offline state renders');
});

test('the area and cuisine tags come from the public tag routes', async () => {
  const tags: DirectoryTag[] = [
    { slug: 'zamalek', ar: 'الزمالك', en: 'Zamalek' },
    { slug: 'maadi', ar: 'المعادي', en: 'Maadi' },
  ];
  const calls = stubFetch(jsonReply(page(tags)));
  const areas = await readAreas(signal());
  deepEqual(areas, tags, 'the tags the server served');
  const first: Call | undefined = calls[0];
  if (!first) fail('the app did not call the tag route');
  assert(first.url.startsWith(ORIGIN + '/v1/directory/areas'), 'GET /v1/directory/areas');
  equal(first.headers.Authorization, undefined, 'public');
});

test('preview cards use monograms without replacing real restaurant imagery', () => {
  const preview = cardFromListing({
    ...GOLDEN, logoUrl: 'https://demo.invalid/logo', coverUrl: 'https://demo.invalid/cover',
  });
  equal(preview.logoUrl, null, 'use the preview monogram');
  equal(preview.coverUrl, null, 'omit the preview cover');
  equal(cardFromListing(GOLDEN).logoUrl, GOLDEN.logoUrl, 'keep hosted logo');
  equal(cardFromListing(GOLDEN).coverUrl, GOLDEN.coverUrl, 'keep hosted cover');
});

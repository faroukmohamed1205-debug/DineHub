import { ApiError } from '../../api';
import {
  FEATURES,
  accountsStateOf,
  directoryStateOf,
  enabled,
  featuresFrom,
  pending,
  probeAccounts,
  probeDirectory,
  unknownFeatures,
  type Feature,
} from '../flags';
import { assert, equal, fail, test } from './harness';
import { jsonReply, stubFetch, type Call } from './stub-fetch';

const signal = () => new AbortController().signal;

const OFF: Feature[] = ['directory', 'accounts', 'favorites', 'profile', 'bookings', 'orders'];
const NO_ROUTE: Feature[] = ['ratings', 'reviews', 'cancellationPolicy', 'notificationPreferences', 'privacySettings'];

test('favorites need both flags, as the contract requires', () => {
  equal(enabled(featuresFrom('available', 'available'), 'favorites'), true, 'both served');
  equal(enabled(featuresFrom('flag-off', 'available'), 'favorites'), false, 'directory off');
  equal(enabled(featuresFrom('available', 'flag-off'), 'favorites'), false, 'accounts off');
  equal(pending(featuresFrom('available', 'unknown'), 'favorites'), true, 'not known yet is not the same as off');
});

test('a flag that is off disables its features without calling them broken', () => {
  const off = featuresFrom('flag-off', 'flag-off');
  for (const feature of OFF) {
    equal(enabled(off, feature), false, feature + ' is not claimed as working');
    equal(pending(off, feature), false, feature + ' is a definite answer, not unknown');
  }
});

test('a feature with no route is never enabled', () => {
  const on = featuresFrom('available', 'available');
  for (const feature of NO_ROUTE) {
    equal(enabled(on, feature), false, feature + ' has no route in the contract');
  }
});

test('before any probe answers nothing is claimed either way', () => {
  const unknown = unknownFeatures();
  for (const feature of OFF) equal(pending(unknown, feature), true, feature + ' is still unknown');
  for (const feature of NO_ROUTE) equal(enabled(unknown, feature), false, feature + ' stays unavailable');
  equal(FEATURES.length, 17, 'the seventeen features the screens ask about');
});

test('the directory probe reads the public route and 200 means served', async () => {
  const calls = stubFetch(jsonReply({ items: [], page: 1, pageSize: 1, total: 0 }));
  equal(await probeDirectory(signal()), 'available', 'a 200 means the directory is served');
  const first: Call | undefined = calls[0];
  if (!first) fail('the probe made no request');
  assert(first.url.startsWith('https://api.dinehub.test/v1/directory/areas'), 'GET /v1/directory/areas');
  equal(first.headers.Authorization, undefined, 'a public route carries no bearer');
  equal(first.method, 'GET', 'a read is a GET');
});

test('a 404 on a disabled operation is the flag being off', async () => {
  stubFetch({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'nope', requestId: 'r1' } } });
  equal(await probeDirectory(signal()), 'flag-off', 'the documented 404-after-authorization');
});

test('a failure that is not a 404 stays unknown', async () => {
  stubFetch({ status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'boom', requestId: 'r2' } } });
  equal(await probeDirectory(signal()), 'unknown', 'a 500 is not evidence either way');

  stubFetch(() => { throw new Error('offline'); });
  equal(await probeDirectory(signal()), 'unknown', 'an offline device is not evidence either way');
});

test('the account probe sends the verified bearer and keeps 401 distinct', async () => {
  const calls = stubFetch(jsonReply({ id: 'acc-1', phone: '+201000000000', name: null, locale: 'ar' }));
  equal(await probeAccounts('session-token', signal()), 'available', 'a 200 means the account routes are served');
  const first: Call | undefined = calls[0];
  if (!first) fail('the probe made no request');
  equal(first.url, 'https://api.dinehub.test/v1/me', 'GET /v1/me');
  equal(first.headers.Authorization, 'Bearer session-token', 'the verified session token');

  stubFetch({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'no', requestId: 'r3' } } });
  equal(await probeAccounts('session-token', signal()), 'session-unverified', 'the route exists but this session is not a verified account session');

  stubFetch({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'no', requestId: 'r4' } } });
  equal(await probeAccounts('session-token', signal()), 'flag-off', 'the accounts flag is off');
});

test('without a session there is nothing to probe', async () => {
  const calls = stubFetch(jsonReply({}));
  equal(await probeAccounts(undefined, signal()), 'unknown', 'no token, no claim');
  equal(calls.length, 0, 'and no request is made');
});

test('the error mapping itself', () => {
  equal(directoryStateOf(new ApiError('NOT_FOUND')), 'flag-off', 'directory 404');
  equal(directoryStateOf(new ApiError('INTERNAL_ERROR')), 'unknown', 'directory 500');
  equal(directoryStateOf(new Error('anything')), 'unknown', 'a plain error');
  equal(accountsStateOf(new ApiError('UNAUTHENTICATED')), 'session-unverified', 'accounts 401');
  equal(accountsStateOf(new ApiError('NOT_FOUND')), 'flag-off', 'accounts 404');
  equal(accountsStateOf(new ApiError('FORBIDDEN')), 'unknown', 'accounts 403');
});

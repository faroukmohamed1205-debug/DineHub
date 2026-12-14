import { enabled, featuresFrom, pending } from '../flags';
import { equal, test } from './harness';

/**
 * The capability matrix.
 *
 * flags.test.ts covers the favorites conjunction, the always-unavailable features
 * and the probe results. What it does not pin down is that the two probes are
 * independent: the public directory and the account routes answer separately, so a
 * restaurant can be browsable and unbookable, or bookable with nothing to browse,
 * and one side still being probed must not make the other side wait.
 */

test('flags: the directory and the account routes answer independently', () => {
  const directoryOnly = featuresFrom('available', 'flag-off');
  equal(enabled(directoryOnly, 'directory'), true, 'the public directory is served');
  equal(enabled(directoryOnly, 'cuisine'), true, 'a directory field follows the directory');
  equal(enabled(directoryOnly, 'coverPhotos'), true, 'so does the cover photo');
  equal(enabled(directoryOnly, 'profile'), false, 'without accounts there is no profile');
  equal(enabled(directoryOnly, 'bookings'), false, 'and no booking history');
  equal(enabled(directoryOnly, 'orders'), false, 'and no order route');
  equal(enabled(directoryOnly, 'favorites'), false, 'favorites need both sides');

  const accountsOnly = featuresFrom('flag-off', 'available');
  equal(enabled(accountsOnly, 'directory'), false, 'the directory flag is off');
  equal(enabled(accountsOnly, 'cuisine'), false, 'so a directory field is unavailable');
  equal(enabled(accountsOnly, 'profile'), true, 'the account routes are served');
  equal(enabled(accountsOnly, 'bookings'), true, 'bookings follow the account routes');
  equal(enabled(accountsOnly, 'orders'), true, 'orders follow the account routes');
  equal(enabled(accountsOnly, 'favorites'), false, 'favorites still need the directory');
});

test('flags: one unanswered probe does not make the other side wait', () => {
  const directoryUnknown = featuresFrom('unknown', 'available');
  equal(pending(directoryUnknown, 'directory'), true, 'the directory answer has not arrived');
  equal(pending(directoryUnknown, 'cuisine'), true, 'so its fields wait');
  equal(pending(directoryUnknown, 'profile'), false, 'the account answer did arrive');
  equal(enabled(directoryUnknown, 'profile'), true, 'and it is a definite yes');
  equal(pending(directoryUnknown, 'favorites'), true, 'favorites wait while one side is unknown');

  const accountsUnknown = featuresFrom('available', 'unknown');
  equal(pending(accountsUnknown, 'orders'), true, 'the account probe is still on its way');
  equal(enabled(accountsUnknown, 'directory'), true, 'the directory is already served');
  equal(enabled(accountsUnknown, 'favorites'), false, 'favorites are not claimed before both answer');
  equal(pending(accountsUnknown, 'favorites'), true, 'they wait instead of being denied');
});

test('flags: an unverified session is a definite answer, not a missing one', () => {
  const unverified = featuresFrom('available', 'session-unverified');
  equal(enabled(unverified, 'accounts'), false, 'a 401 session is not a served account route');
  equal(pending(unverified, 'accounts'), false, 'but it is an answer, so nothing is left waiting');
  equal(enabled(unverified, 'bookings'), false, 'no booking history is claimed for it');
  equal(enabled(unverified, 'orders'), false, 'and no order route');
  equal(enabled(unverified, 'directory'), true, 'the public directory is unaffected by the session');
  equal(enabled(unverified, 'favorites'), false, 'favorites need a verified account as well');
});

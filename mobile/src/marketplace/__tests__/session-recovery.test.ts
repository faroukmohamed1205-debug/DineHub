import { clearPlan, parseStoredSession, sessionExpired } from '../session';
import { deepEqual, equal, test } from './harness';

/**
 * Session recovery.
 *
 * A session restored from the keychain is untrusted input, and dropping one is not
 * the same event as signing out. These cases pin both halves: only a customer
 * session with a token and a future expiry is trusted again, and an expiry keeps
 * the screen the customer was on (so the cart they built survives) while a sign-out
 * clears the stack and the held order keys.
 */

const NOW = Date.parse('2026-12-13T12:00:00Z');
const VALID = JSON.stringify({
  sessionToken: 'session-token',
  expiresAt: '2026-12-13T13:00:00Z',
  principal: { type: 'customer', phone: '+201000000000' },
});

const stored = (over: Record<string, unknown>): string => JSON.stringify({
  sessionToken: 'session-token',
  expiresAt: '2026-12-13T13:00:00Z',
  principal: { type: 'customer', phone: '+201000000000' },
  ...over,
});

test('session: a stored customer session is trusted only while it is still valid', () => {
  const restored = parseStoredSession(VALID, NOW);
  equal(restored === null ? '' : restored.sessionToken, 'session-token', 'the token comes back');
  equal(restored === null ? '' : restored.principal.type, 'customer', 'and it is a customer principal');
  equal(parseStoredSession(VALID, NOW + 3600_000), null, 'the same value is refused once its expiry has passed');
  equal(sessionExpired({ expiresAt: '2026-12-13T13:00:00Z' }, NOW), false, 'a session with time left is not expired');
  equal(sessionExpired({ expiresAt: '2026-12-13T11:59:59Z' }, NOW), true, 'a session past its expiry is');
  equal(sessionExpired({ expiresAt: 'not-a-date' }, NOW), true, 'and so is one whose expiry cannot be read');
});

test('session: anything that is not a verifiable customer session is dropped', () => {
  equal(parseStoredSession(null, NOW), null, 'nothing stored');
  equal(parseStoredSession(undefined, NOW), null, 'no value at all');
  equal(parseStoredSession('', NOW), null, 'an empty string');
  equal(parseStoredSession('   ', NOW), null, 'whitespace');
  equal(parseStoredSession('{"sessionToken":"t"', NOW), null, 'a truncated write is not JSON');
  equal(parseStoredSession('null', NOW), null, 'a JSON null is not a session');
  equal(parseStoredSession('[]', NOW), null, 'an array is not a session');
  equal(parseStoredSession(stored({ principal: { type: 'staff' } }), NOW), null, 'a staff session is not a customer session');
  equal(parseStoredSession(stored({ sessionToken: '' }), NOW), null, 'an empty token cannot authenticate anything');
  equal(parseStoredSession(stored({ sessionToken: 42 }), NOW), null, 'a token that is not a string');
  equal(parseStoredSession(stored({ expiresAt: 'not-a-date' }), NOW), null, 'an unreadable expiry');
  equal(parseStoredSession(stored({ expiresAt: 1700000000000 }), NOW), null, 'an expiry that is not a string');
  equal(parseStoredSession(stored({ principal: { type: 'customer' } }), NOW), null, 'a customer principal with no phone');
  equal(parseStoredSession(stored({ principal: 'customer' }), NOW), null, 'a principal that is not an object');
});

test('session: an expiry keeps the screen and the cart, a sign-out resets everything', () => {
  deepEqual(
    clearPlan('expired'),
    { session: true, resetHistory: false, clearOrderKeys: false },
    'an expired session drops the token and the stored copy only, so the mounted screen keeps its cart',
  );
  deepEqual(
    clearPlan('sign-out'),
    { session: true, resetHistory: true, clearOrderKeys: true },
    'a sign-out also resets the stack and the held order keys',
  );
  equal(clearPlan('expired').resetHistory, false, 'an expiry never walks the customer back to the first tab');
  equal(clearPlan('sign-out').resetHistory, true, 'a sign-out does');
});

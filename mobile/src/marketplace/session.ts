import type { Session } from '../api';

/**
 * A stored session is evidence, not authority.
 *
 * The app keeps the customer's session in the device keychain (expo-secure-store)
 * so a relaunch does not ask for a sign-in again. What comes back is untrusted
 * input: it may be truncated by a killed write, it may be a staff session left by
 * an older build, and its expiry may have passed while the app was closed. So it
 * is parsed and checked field by field, and anything that does not satisfy the
 * customer-session shape is dropped instead of being cast and used.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * The session a stored value describes, or null when it must not be trusted.
 *
 * A valid session is a customer principal with a non-empty bearer token and an
 * expiry that is still in the future. Everything else — unparsable JSON, a staff
 * principal, a missing phone, an unreadable or past expiry — answers null, and the
 * caller shows the signed-out app instead of a session it cannot verify.
 */
export function parseStoredSession(raw: string | null | undefined, now: number = Date.now()): Session | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const token = value.sessionToken;
  const expiresAt = value.expiresAt;
  const principal = value.principal;
  if (typeof token !== 'string' || token.length === 0) return null;
  if (typeof expiresAt !== 'string') return null;
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at) || at <= now) return null;
  if (!isRecord(principal)) return null;
  if (principal.type !== 'customer') return null;
  if (typeof principal.phone !== 'string') return null;
  return { sessionToken: token, expiresAt, principal: { type: 'customer', phone: principal.phone } };
}

/** True once the session's own expiry has passed, or when it cannot be read. */
export function sessionExpired(session: Pick<Session, 'expiresAt'>, now: number = Date.now()): boolean {
  const at = Date.parse(session.expiresAt);
  return !Number.isFinite(at) || at <= now;
}

/** Why the session is being dropped, which decides how much of the app is reset. */
export type ClearReason = 'sign-out' | 'expired';

export type ClearPlan = {
  /** The in-memory token and the stored copy both go. */
  session: boolean;
  /** Only a sign-out returns to the first tab. */
  resetHistory: boolean;
  /** Held idempotency keys belong to the session that made them. */
  clearOrderKeys: boolean;
};

/**
 * What dropping the session is allowed to touch.
 *
 * An expired session is not the customer leaving: the screen they were on stays
 * mounted, so the variant cart they built and the restaurant they were reading
 * survive the expiry, and the screen's own gate asks for a sign-in instead of the
 * app silently walking them back to the first tab. A sign-out is the opposite —
 * the next person on the device starts clean, with no cart and no held keys.
 */
export function clearPlan(reason: ClearReason): ClearPlan {
  return reason === 'sign-out'
    ? { session: true, resetHistory: true, clearOrderKeys: true }
    : { session: true, resetHistory: false, clearOrderKeys: false };
}

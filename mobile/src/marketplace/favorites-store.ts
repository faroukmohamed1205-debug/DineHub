/**
 * Where favorites live, and who they belong to.
 *
 * The old build kept one device-global `dh-favorites` list, so signing in as a
 * second customer showed the first one's restaurants. These helpers are pure so
 * the isolation rules can be tested: a cache key is built from the account UUID
 * the service returns, never from a phone number, and the legacy key is only
 * ever read.
 */

export type StoredFavorite = { restaurantId: string; slug: string };
/** The shape the old build wrote: a device-local restaurant id and a name. */
export type LegacyFavorite = { id: string; name: string; savedAt: string };

/** The old device-global key. Read once for the migration story, never written. */
export const LEGACY_KEY = 'dh-favorites';
/** Account-scoped cache prefix; the suffix is the account UUID. */
export const ACCOUNT_PREFIX = 'dh-favorites/account/';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isAccountId = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

/**
 * The cache key for one account, or null when there is no account UUID yet.
 * Returning null is the point: without a UUID there is no safe place to write,
 * so a signed-out or half-known account can never inherit another's list.
 */
export function favoritesKey(accountId: string | null | undefined): string | null {
  return isAccountId(accountId) ? ACCOUNT_PREFIX + accountId.toLowerCase() : null;
}

/** True when a phone number appears in a key, which no storage key may do. */
export function keyContainsPhone(key: string, phone?: string | null): boolean {
  if (!phone) return false;
  const normalized = phone.replace(/[^0-9]/g, '');
  if (normalized.length < 7) return false;
  return key.replace(/[^0-9]/g, '').includes(normalized);
}

/** Read a stored list, dropping anything that is not a real favorite row. */
export function parseStoredFavorites(raw: string | null | undefined): StoredFavorite[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen: Record<string, true> = {};
  const items: StoredFavorite[] = [];
  for (const entry of parsed) {
    const row = entry as Partial<StoredFavorite> | null;
    if (!row || typeof row.restaurantId !== 'string' || typeof row.slug !== 'string') continue;
    if (!isAccountId(row.restaurantId)) continue;
    if (seen[row.restaurantId]) continue;
    seen[row.restaurantId] = true;
    items.push({ restaurantId: row.restaurantId, slug: row.slug });
  }
  return items;
}

export const serializeFavorites = (items: StoredFavorite[]) =>
  JSON.stringify(items.map(item => ({ restaurantId: item.restaurantId, slug: item.slug })));

/** Read the legacy device list, tolerating the shapes the old build could leave. */
export function parseLegacyFavorites(raw: string | null | undefined): LegacyFavorite[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: LegacyFavorite[] = [];
  for (const entry of parsed) {
    const row = entry as Partial<LegacyFavorite> | null;
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    items.push({
      id: row.id,
      name: typeof row.name === 'string' ? row.name : '',
      savedAt: typeof row.savedAt === 'string' ? row.savedAt : '',
    });
  }
  return items;
}

/**
 * Which legacy entries can be offered for an explicit import: only the ones that
 * are still a visible directory listing, matched by restaurantId. Nothing is
 * adopted silently — the caller shows these and the customer decides.
 */
export function legacyCandidates(
  legacy: LegacyFavorite[],
  listings: { restaurantId: string; slug: string }[],
): StoredFavorite[] {
  const byId: Record<string, string> = {};
  for (const listing of listings) byId[listing.restaurantId] = listing.slug;
  const seen: Record<string, true> = {};
  const items: StoredFavorite[] = [];
  for (const entry of legacy) {
    const slug = byId[entry.id];
    if (!slug || seen[entry.id]) continue;
    seen[entry.id] = true;
    items.push({ restaurantId: entry.id, slug });
  }
  return items;
}

/** Merge two lists by restaurantId, keeping the ascending order the server uses. */
export function mergeFavorites(a: StoredFavorite[], b: StoredFavorite[]): StoredFavorite[] {
  const seen: Record<string, true> = {};
  const items: StoredFavorite[] = [];
  for (const item of [...a, ...b]) {
    if (seen[item.restaurantId]) continue;
    seen[item.restaurantId] = true;
    items.push(item);
  }
  return items.sort((left, right) => left.restaurantId.localeCompare(right.restaurantId));
}

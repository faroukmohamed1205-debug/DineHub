import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Features } from './flags';
import { enabled, pending } from './flags';
import { deletePreference, readPreference, writePreference } from '../preferences';
import { addFavorite, readFavorites, removeFavorite } from './accounts';
import {
  LEGACY_KEY,
  isAccountId,
  parseLegacyFavorites,
  parseStoredFavorites,
  serializeFavorites,
  type LegacyFavorite,
  type StoredFavorite,
} from './favorites-store';
import { guestFavorite, isGuestKey, keysToClearOnLogout, storageKeyFor } from './favorites-ownership';

export type FavoritesMode = 'server' | 'checking' | 'unavailable' | 'signed-out';

type FavoritesValue = {
  mode: FavoritesMode;
  items: StoredFavorite[];
  ready: boolean;
  busy: boolean;
  error?: unknown;
  has: (restaurantId: string) => boolean;
  /**
   * Save or unsave one restaurant. The slug is what a saved row stores, so a
   * signed-out customer can keep a device list of their own; an account writes
   * through the service and needs no slug from the caller.
   */
  toggle: (restaurantId: string, slug?: string) => Promise<void>;
  remove: (restaurantId: string) => Promise<void>;
  refresh: () => void;
  /** Old device-local entries, offered for an explicit import or deletion. */
  legacy: {
    items: LegacyFavorite[];
    importAll: (items: StoredFavorite[]) => Promise<number>;
    discard: () => Promise<void>;
  };
};

const NO_LEGACY: LegacyFavorite[] = [];

const FavoritesContext = createContext<FavoritesValue | undefined>(undefined);

type Props = {
  /** The verified bearer, when there is a session. */
  token?: string;
  /** The account UUID the service returned from GET /v1/me. */
  accountId?: string;
  features: Features;
  children: ReactNode;
};

/**
 * Favorites belong to the signed-in customer, not to the device.
 *
 * The list comes from GET /v1/me/favorites and its cache key carries the account
 * UUID (never a phone number), so one customer's list can never be shown to
 * another. A signed-out customer reads and writes a separate guest key that no
 * account ever reads, and signing out deletes the account's cached list, so the
 * next customer on the device starts empty. The old device-global list is only
 * ever surfaced to a verified account, and only for an explicit decision: import
 * the entries that still exist, or delete them — nothing is adopted silently.
 */
export function FavoritesProvider({ token, accountId, features, children }: Props) {
  const key = storageKeyFor(accountId);
  const guest = isGuestKey(key);
  const accountKey = isAccountId(accountId) ? key : null;
  const server = enabled(features, 'favorites');
  const checking = pending(features, 'favorites');
  const [items, setItems] = useState<StoredFavorite[]>([]);
  const [legacy, setLegacy] = useState<LegacyFavorite[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    readPreference(LEGACY_KEY)
      .then(raw => { if (!cancelled) setLegacy(parseLegacyFavorites(raw)); })
      .catch(() => { if (!cancelled) setLegacy([]); });
    return () => { cancelled = true; };
  }, []);

  // Signing out, or a different account on the same device, must not leave the
  // previous customer's cached list behind for the next one to read. The row is
  // deleted, not blanked, and only the account keys are in the list: the guest
  // namespace is a different key and survives, so a signed-out customer keeps the
  // device list they made themselves.
  const previousAccount = useRef<string | null>(null);
  useEffect(() => {
    const last = previousAccount.current;
    previousAccount.current = accountId ?? null;
    for (const stale of keysToClearOnLogout(last)) {
      if (stale === accountKey) continue;
      void deletePreference(stale);
    }
  }, [accountId, accountKey]);

  useEffect(() => {
    let cancelled = false;
    setError(undefined);
    setReady(false);
    readPreference(key)
      .then(raw => { if (!cancelled) setItems(parseStoredFavorites(raw)); })
      .catch(() => {});
    if (guest || !server || !token) {
      setReady(true);
      return () => { cancelled = true; };
    }
    const controller = new AbortController();
    readFavorites(token, controller.signal)
      .then(list => {
        if (cancelled) return;
        setItems(list);
        setReady(true);
        writePreference(key, serializeFavorites(list)).catch(() => {});
      })
      .catch(cause => {
        if (cancelled) return;
        setError(cause);
        setReady(true);
      });
    return () => { cancelled = true; controller.abort(); };
  }, [key, guest, server, token, version]);

  const has = useCallback(
    (restaurantId: string) => items.some(item => item.restaurantId === restaurantId),
    [items],
  );

  const toggle = useCallback(async (restaurantId: string, slug?: string) => {
    if (guest) {
      const saved = items.some(item => item.restaurantId === restaurantId);
      if (saved) {
        const next = items.filter(item => item.restaurantId !== restaurantId);
        setItems(next);
        await writePreference(key, serializeFavorites(next)).catch(() => undefined);
        return;
      }
      // A guest row is keyed by the restaurant the directory serves, so a target
      // with no slug has nothing to store: the screen says so instead of the tap
      // vanishing silently.
      const entry = guestFavorite(restaurantId, slug);
      if (entry === null) return;
      const next = [...items, entry];
      setItems(next);
      await writePreference(key, serializeFavorites(next)).catch(() => undefined);
      return;
    }
    if (!token || !server) return;
    setBusy(true);
    try {
      if (items.some(item => item.restaurantId === restaurantId)) {
        await removeFavorite(token, restaurantId);
        setItems(current => current.filter(item => item.restaurantId !== restaurantId));
      } else {
        const saved = await addFavorite(token, restaurantId);
        setItems(current => [...current.filter(item => item.restaurantId !== saved.restaurantId), saved]
          .sort((left, right) => left.restaurantId.localeCompare(right.restaurantId)));
      }
    } finally {
      setBusy(false);
    }
  }, [guest, items, key, server, token]);

  const remove = useCallback(async (restaurantId: string) => {
    if (guest) {
      const next = items.filter(item => item.restaurantId !== restaurantId);
      setItems(next);
      await writePreference(key, serializeFavorites(next)).catch(() => undefined);
      return;
    }
    if (!token || !server) return;
    setBusy(true);
    try {
      await removeFavorite(token, restaurantId);
      setItems(current => current.filter(item => item.restaurantId !== restaurantId));
    } finally {
      setBusy(false);
    }
  }, [guest, items, key, server, token]);

  const importAll = useCallback(async (candidates: StoredFavorite[]) => {
    if (!token || !server) return 0;
    let added = 0;
    for (const candidate of candidates) {
      try {
        await addFavorite(token, candidate.restaurantId);
        added += 1;
      } catch {
        // A single refused entry must not stop the rest of the import.
      }
    }
    if (added > 0) {
      await writePreference(LEGACY_KEY, '');
      setLegacy([]);
      setVersion(value => value + 1);
    }
    return added;
  }, [server, token]);

  const discard = useCallback(async () => {
    await writePreference(LEGACY_KEY, '');
    setLegacy([]);
  }, []);

  const refresh = useCallback(() => setVersion(value => value + 1), []);

  const mode: FavoritesMode = guest
    ? 'signed-out'
    : server
      ? 'server'
      : checking
        ? 'checking'
        : 'unavailable';

  const value = useMemo<FavoritesValue>(() => ({
    mode,
    items,
    ready,
    busy,
    error,
    has,
    toggle,
    remove,
    refresh,
    legacy: { items: accountKey ? legacy : NO_LEGACY, importAll, discard },
  }), [accountKey, busy, discard, error, has, importAll, items, legacy, mode, ready, refresh, remove, toggle]);

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites(): FavoritesValue {
  const value = useContext(FavoritesContext);
  if (!value) throw new Error('useFavorites must be used inside FavoritesProvider');
  return value;
}

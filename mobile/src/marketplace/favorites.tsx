import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Features } from './flags';
import { enabled, pending } from './flags';
import { readPreference, writePreference } from '../preferences';
import { addFavorite, readFavorites, removeFavorite } from './accounts';
import {
  favoritesKey,
  LEGACY_KEY,
  parseLegacyFavorites,
  parseStoredFavorites,
  serializeFavorites,
  type LegacyFavorite,
  type StoredFavorite,
} from './favorites-store';

export type FavoritesMode = 'server' | 'checking' | 'unavailable' | 'signed-out';

type FavoritesValue = {
  mode: FavoritesMode;
  items: StoredFavorite[];
  ready: boolean;
  busy: boolean;
  error?: unknown;
  has: (restaurantId: string) => boolean;
  toggle: (restaurantId: string) => Promise<void>;
  remove: (restaurantId: string) => Promise<void>;
  refresh: () => void;
  /** Old device-local entries, offered for an explicit import or deletion. */
  legacy: {
    items: LegacyFavorite[];
    importAll: (items: StoredFavorite[]) => Promise<number>;
    discard: () => Promise<void>;
  };
};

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
 * The list comes from GET /v1/me/favorites, the cache key carries the account
 * UUID (never a phone number), and signing out or switching account changes the
 * key, so one customer's list can never be shown to another. The old
 * device-global list is read once and only ever surfaced for an explicit
 * decision: import the entries that still exist, or delete them.
 */
export function FavoritesProvider({ token, accountId, features, children }: Props) {
  const key = favoritesKey(accountId);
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

  useEffect(() => {
    let cancelled = false;
    setError(undefined);
    if (!key) {
      // No account UUID: there is no safe place to read or write, so show nothing
      // rather than the previous customer's list.
      setItems([]);
      setReady(true);
      return () => { cancelled = true; };
    }
    setReady(false);
    readPreference(key)
      .then(raw => { if (!cancelled) setItems(parseStoredFavorites(raw)); })
      .catch(() => {});
    if (!server || !token) {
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
  }, [key, server, token, version]);

  const has = useCallback(
    (restaurantId: string) => items.some(item => item.restaurantId === restaurantId),
    [items],
  );

  const toggle = useCallback(async (restaurantId: string) => {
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
  }, [items, server, token]);

  const remove = useCallback(async (restaurantId: string) => {
    if (!token || !server) return;
    setBusy(true);
    try {
      await removeFavorite(token, restaurantId);
      setItems(current => current.filter(item => item.restaurantId !== restaurantId));
    } finally {
      setBusy(false);
    }
  }, [server, token]);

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

  const mode: FavoritesMode = !token || !key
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
    legacy: { items: legacy, importAll, discard },
  }), [busy, discard, error, has, importAll, items, legacy, mode, ready, refresh, remove, toggle]);

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites(): FavoritesValue {
  const value = useContext(FavoritesContext);
  if (!value) throw new Error('useFavorites must be used inside FavoritesProvider');
  return value;
}

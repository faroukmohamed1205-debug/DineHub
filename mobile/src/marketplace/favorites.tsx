import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { readPreference, writePreference } from '../preferences';

export type FavoriteRestaurant = { id: string; name: string; savedAt: string };

type Value = {
  list: FavoriteRestaurant[];
  ready: boolean;
  has: (id: string) => boolean;
  toggle: (restaurant: { id: string; name: string }) => void;
  remove: (id: string) => void;
};

/** There is no favorites endpoint, so the list lives on the device only. */
const KEY = 'dh-favorites';

const FavoritesContext = createContext<Value | null>(null);

function parse(raw: string | null): FavoriteRestaurant[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((row): row is FavoriteRestaurant => {
      if (typeof row !== 'object' || row === null) return false;
      const candidate = row as { id?: unknown; name?: unknown; savedAt?: unknown };
      return typeof candidate.id === 'string' && typeof candidate.name === 'string' && typeof candidate.savedAt === 'string';
    });
  } catch {
    return [];
  }
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<FavoriteRestaurant[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    void readPreference(KEY).then(raw => {
      if (!active) return;
      setList(parse(raw));
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    void writePreference(KEY, JSON.stringify(list));
  }, [list, ready]);

  const has = useCallback((id: string) => list.some(item => item.id === id), [list]);
  const toggle = useCallback((restaurant: { id: string; name: string }) => {
    setList(current => current.some(item => item.id === restaurant.id)
      ? current.filter(item => item.id !== restaurant.id)
      : [{ id: restaurant.id, name: restaurant.name, savedAt: new Date().toISOString() }, ...current]);
  }, []);
  const remove = useCallback((id: string) => {
    setList(current => current.filter(item => item.id !== id));
  }, []);

  const value = useMemo<Value>(() => ({ list, ready, has, toggle, remove }), [list, ready, has, toggle, remove]);
  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>;
}

export function useFavorites(): Value {
  const value = useContext(FavoritesContext);
  if (!value) throw new Error('useFavorites must be used inside FavoritesProvider');
  return value;
}

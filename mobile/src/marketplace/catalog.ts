import {
  availability,
  DEFAULT_SITTING_MINUTES,
  list,
  request,
  type Branch,
  type MenuItem,
  type Mood,
  type Restaurant,
  type Slot,
  type Table,
} from '../api';

export type CatalogEntry = { restaurant: Restaurant; branches: Branch[] };
/** null means the availability read failed: unknown, never assumed. */
export type AvailabilityByBranch = Record<string, Table[] | null>;

/**
 * The default search window: the next half hour boundary at least an hour out,
 * for the house sitting length. The server fills the end of a booking itself;
 * this only has to match the window the customer is asking about.
 */
export const nextSlot = (from: number = Date.now()): Slot => {
  const step = 30 * 60_000;
  const start = new Date(Math.ceil((from + 60 * 60_000) / step) * step);
  return {
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + DEFAULT_SITTING_MINUTES * 60_000).toISOString(),
  };
};

const pad = (value: number) => String(value).padStart(2, '0');

/** "YYYY-MM-DD HH:mm" in the device's own timezone. */
export function formatLocalDateTime(input: string | number | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  return (
    date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
  );
}

/** Reads the same "YYYY-MM-DD HH:mm" shape back in the device's timezone. */
export function parseLocalDateTime(value: string): number | undefined {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  const date = new Date(
    Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), 0, 0,
  );
  const time = date.getTime();
  return Number.isFinite(time) ? time : undefined;
}

export function slotFromLocal(value: string): Slot | undefined {
  const time = parseLocalDateTime(value);
  if (time === undefined) return undefined;
  return {
    startAt: new Date(time).toISOString(),
    endAt: new Date(time + DEFAULT_SITTING_MINUTES * 60_000).toISOString(),
  };
}

/** The area a branch sits in, taken from the address the branch publishes. */
export const areaOf = (address: string) => address.split(',')[0].trim();

export async function readCatalog(signal: AbortSignal): Promise<CatalogEntry[]> {
  const restaurants = await list<Restaurant>('/v1/restaurants', { signal });
  const entries: CatalogEntry[] = [];
  for (const restaurant of restaurants) {
    const branches = await list<Branch>('/v1/restaurants/' + restaurant.id + '/branches', { signal });
    entries.push({ restaurant, branches });
  }
  return entries;
}

/** GET /v1/restaurants/{id}/branches — the only restaurant-scoped route served. */
export const readBranches = (restaurantId: string, signal: AbortSignal) =>
  list<Branch>('/v1/restaurants/' + restaurantId + '/branches', { signal });

/** GET /v1/branches/{id} — one Branch object, not a paged list. */
export const readBranch = (branchId: string, signal: AbortSignal) =>
  request<Branch>('/v1/branches/' + branchId, { signal });

export const readMenu = (branchId: string, signal: AbortSignal) =>
  list<MenuItem>('/v1/branches/' + branchId + '/menu', { signal });

export const readAvailability = (
  branch: Branch,
  slot: Slot,
  partySize: number,
  mood: Mood | undefined,
  signal: AbortSignal,
) => list<Table>(availability(branch, slot, partySize, mood), { signal });

/**
 * One availability read per branch, sequentially. A failed branch stays null so
 * the UI can say the availability is unknown instead of guessing a number.
 */
export async function readAvailabilityByBranch(
  branches: Branch[],
  slot: Slot,
  partySize: number,
  mood: Mood | undefined,
  signal: AbortSignal,
): Promise<AvailabilityByBranch> {
  const result: AvailabilityByBranch = {};
  for (const branch of branches) {
    if (signal.aborted) return result;
    try {
      result[branch.id] = await readAvailability(branch, slot, partySize, mood, signal);
    } catch {
      result[branch.id] = null;
    }
  }
  return result;
}

/** The best free-table count across a restaurant's branches, or null if unknown. */
export function freeTables(entry: CatalogEntry, map: AvailabilityByBranch | undefined): number | null {
  if (!map) return null;
  let known = false;
  let best = 0;
  for (const branch of entry.branches) {
    const tables = map[branch.id];
    if (tables === undefined || tables === null) continue;
    known = true;
    best = Math.max(best, tables.length);
  }
  return known ? best : null;
}

export function lookupBranch(entries: CatalogEntry[], branchId: string): { entry?: CatalogEntry; branch?: Branch } {
  for (const entry of entries) {
    const branch = entry.branches.find(candidate => candidate.id === branchId);
    if (branch) return { entry, branch };
  }
  return {};
}

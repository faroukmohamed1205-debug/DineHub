import {
  availabilityPath, tenantPath,
  DEFAULT_SITTING_MINUTES,
  list,
  readAll,
  readPage,
  request,
  type Bilingual,
  type Branch,
  type DirectoryFilters,
  type DirectoryHours,
  type DirectoryRating,
  type DirectoryRestaurant,
  type DirectoryTag,
  type MenuItem,
  type Mood,
  type Query,
  type Restaurant,
  type Slot,
  type Table,
} from '../api';
import type { Language } from '../theme';

// ---------------------------------------------------------------------------
// Public directory (docs/api/marketplace-v1.md, implemented by backend/directory.py).
// Every request below is a documented route with documented query keys only.
// ---------------------------------------------------------------------------

export const DIRECTORY_PATH = '/v1/directory/restaurants';
/** The contract's default page size. */
export const DIRECTORY_PAGE_SIZE = 20;

/**
 * Build the documented query for a directory read.
 *
 * available and openNow travel as the strings "true"/"false" because that is
 * what the route accepts; an empty search term is omitted (the contract wants
 * q to be 1..100 characters) and undefined filters are left out entirely.
 */
export function directoryQuery(
  filters: DirectoryFilters = {},
  page?: number,
  pageSize?: number,
): Query {
  const query: Query = {};
  const term = filters.q?.trim();
  if (term) query.q = term.slice(0, 100);
  if (filters.area) query.area = filters.area;
  if (filters.cuisine) query.cuisine = filters.cuisine;
  if (filters.priceRange) query.priceRange = filters.priceRange;
  if (filters.available !== undefined) query.available = filters.available ? 'true' : 'false';
  if (filters.openNow !== undefined) query.openNow = filters.openNow ? 'true' : 'false';
  if (filters.sort) query.sort = filters.sort;
  if (page !== undefined) query.page = page;
  if (pageSize !== undefined) query.pageSize = pageSize;
  return query;
}

/** One page of the directory: {items,page,pageSize,total}. */
export const readDirectoryPage = (
  filters: DirectoryFilters,
  page: number,
  pageSize: number,
  signal: AbortSignal,
) => readPage<DirectoryRestaurant>(DIRECTORY_PATH, { signal, query: directoryQuery(filters, page, pageSize) });

/** Every published restaurant the filters match, in the server's own order. */
export const readDirectory = (filters: DirectoryFilters, signal: AbortSignal) =>
  readAll<DirectoryRestaurant>(DIRECTORY_PATH, { signal, query: directoryQuery(filters) });

/** GET /v1/directory/restaurants/{slug}. An unpublished or suspended slug is a 404. */
export const readDirectoryDetail = (slug: string, signal: AbortSignal) =>
  request<DirectoryRestaurant>(DIRECTORY_PATH + '/' + encodeURIComponent(slug), { signal });

export const readAreas = (signal: AbortSignal) => readAll<DirectoryTag>('/v1/directory/areas', { signal });
export const readCuisines = (signal: AbortSignal) => readAll<DirectoryTag>('/v1/directory/cuisines', { signal });

/** A bilingual pair in the language the customer is reading. */
export const pick = (value: Bilingual, language: Language) => language === 'en' ? value.en : value.ar;
export const tagLabel = (tag: DirectoryTag, language: Language) => pick(tag, language);

/** Monday-first weekday names, matching the order of the served hours array. */
export const WEEKDAYS: { ar: string; en: string }[] = [
  { ar: 'الاتنين', en: 'Monday' },
  { ar: 'التلات', en: 'Tuesday' },
  { ar: 'الأربع', en: 'Wednesday' },
  { ar: 'الخميس', en: 'Thursday' },
  { ar: 'الجمعة', en: 'Friday' },
  { ar: 'السبت', en: 'Saturday' },
  { ar: 'الحد', en: 'Sunday' },
];

/** Which of the seven served intervals is today, in the venue's own timezone. */
export function weekdayIndex(timeZone: string | undefined, at: number = Date.now()): number {
  const fallback = (new Date(at).getDay() + 6) % 7;
  if (!timeZone) return fallback;
  try {
    const name = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(new Date(at));
    const order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const index = order.indexOf(name);
    return index < 0 ? fallback : index;
  } catch {
    return fallback;
  }
}

/** A served interval, or the honest "closed" when the day is null. */
export function hoursLabel(interval: DirectoryHours, language: Language): string {
  if (!interval) return language === 'en' ? 'Closed' : 'مقفول';
  return interval.opensAt + ' – ' + interval.closesAt;
}

// ---------------------------------------------------------------------------
// One card model for both sources, so a screen never hardcodes a restaurant.
// ---------------------------------------------------------------------------

/**
 * An area or cuisine as a card carries it.
 *
 * A directory listing serves the real Tag, slug included, and the slug is what
 * the contract filters on. The legacy tenant route publishes no tag at all, so
 * its label-only entry carries a null slug: it can still be displayed, and it
 * can never be mistaken for a served tag slug by a filter.
 */
export type CardTag = { slug: string | null; ar: string; en: string };

/**
 * What a card needs. A directory listing carries every field; the legacy tenant
 * catalog only carries a name and a branch, and the empty values stay null so
 * the card can omit them instead of inventing a description, a rating or a
 * price range.
 */
export type RestaurantCardModel = {
  key: string;
  source: 'directory' | 'tenant';
  slug: string | null;
  restaurantId: string;
  branchId: string;
  name: Bilingual;
  description: Bilingual | null;
  area: CardTag | null;
  city: Bilingual | null;
  cuisine: CardTag | null;
  priceRange: 1 | 2 | 3 | 4 | null;
  logoUrl: string | null;
  coverUrl: string | null;
  openNow: boolean | null;
  available: boolean | null;
  depositPiastres: number;
  rating: DirectoryRating;
  timeZone: string | null;
  hours: DirectoryHours[] | null;
  address: string | null;
};

export function cardFromListing(listing: DirectoryRestaurant): RestaurantCardModel {
  return {
    key: listing.restaurantId,
    source: 'directory',
    slug: listing.slug,
    restaurantId: listing.restaurantId,
    branchId: listing.branchId,
    name: listing.name,
    description: listing.description,
    area: listing.area,
    city: listing.city,
    cuisine: listing.cuisine,
    priceRange: listing.priceRange,
    // Preview profiles have no hosted imagery. Use the card's built-in monogram.
    logoUrl: listing.logoUrl === 'https://demo.invalid/logo' ? null : listing.logoUrl,
    coverUrl: listing.coverUrl === 'https://demo.invalid/cover' ? null : listing.coverUrl,
    openNow: listing.openNow,
    available: listing.available,
    depositPiastres: listing.depositPiastres,
    rating: listing.rating,
    timeZone: listing.timeZone,
    hours: listing.hours,
    address: null,
  };
}

/** The single-restaurant fallback, used when the directory flag is off. */
export function cardFromTenant(entry: CatalogEntry): RestaurantCardModel {
  const branch = entry.branches[0];
  const area = branch ? areaOf(branch.address) : '';
  return {
    key: entry.restaurant.id,
    source: 'tenant',
    slug: null,
    restaurantId: entry.restaurant.id,
    branchId: branch?.id ?? '',
    // The tenant route serves one name, not a pair: it is used for both languages.
    name: { ar: entry.restaurant.name, en: entry.restaurant.name },
    description: null,
    // No served tag on this route, so no slug: label only, never a filter key.
    area: area ? { slug: null, ar: area, en: area } : null,
    city: null,
    cuisine: null,
    priceRange: null,
    logoUrl: null,
    coverUrl: null,
    openNow: null,
    available: null,
    depositPiastres: branch?.depositPiastres ?? 0,
    rating: null,
    timeZone: branch?.timeZone ?? null,
    hours: null,
    address: branch?.address ?? null,
  };
}

/** Listings indexed by restaurantId, for resolving a favorite. */
export function indexByRestaurantId(listings: DirectoryRestaurant[]): Record<string, DirectoryRestaurant> {
  const index: Record<string, DirectoryRestaurant> = {};
  for (const listing of listings) index[listing.restaurantId] = listing;
  return index;
}

export function indexBySlug(listings: DirectoryRestaurant[]): Record<string, DirectoryRestaurant> {
  const index: Record<string, DirectoryRestaurant> = {};
  for (const listing of listings) index[listing.slug] = listing;
  return index;
}

// ---------------------------------------------------------------------------
// Existing tenant routes, unchanged: the single-restaurant experience keeps working.
// ---------------------------------------------------------------------------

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

/** Reads the same "YYYY-MM-DD HH:mm" shape back in the device's own timezone. */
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

/** Resolve the listed branch through the existing paged restaurant resource. */
export async function readBranch(listing: DirectoryRestaurant, signal: AbortSignal) {
  const rows = await list<Branch>(tenantPath(listing.slug, '/v1/restaurants/' + listing.restaurantId + '/branches'), {signal});
  return rows.find(row => row.id === listing.branchId) ?? null;
}

export const readMenu = (branchId: string, signal: AbortSignal) =>
  list<MenuItem>('/v1/branches/' + branchId + '/menu', { signal });

export const readAvailability = (
  branch: Branch,
  slot: Slot,
  partySize: number,
  mood: Mood | undefined,
  signal: AbortSignal,
) => list<Table>(availabilityPath(branch.id, slot, partySize, mood), { signal });

/** Availability for a listing, which serves its branchId but not a Branch object. */
export const readAvailabilityForBranch = (
  branchId: string,
  slot: Slot,
  partySize: number,
  mood: Mood | undefined,
  signal: AbortSignal,
) => list<Table>(availabilityPath(branchId, slot, partySize, mood), { signal });

/**
 * One availability read per branch, sequentially. A failed branch stays null so
 * the UI can say the availability is unknown instead of guessing a number.
 */
export async function readAvailabilityByBranchId(
  branchIds: string[],
  slot: Slot,
  partySize: number,
  mood: Mood | undefined,
  signal: AbortSignal,
  scopes: Record<string,string> = {},
): Promise<AvailabilityByBranch> {
  const result: AvailabilityByBranch = {};
  for (const branchId of branchIds) {
    if (signal.aborted) return result;
    try {
      result[branchId] = scopes[branchId]
        ? await list<Table>(tenantPath(scopes[branchId], availabilityPath(branchId, slot, partySize, mood)), {signal})
        : await readAvailabilityForBranch(branchId, slot, partySize, mood, signal);
    } catch {
      result[branchId] = null;
    }
  }
  return result;
}

export const readAvailabilityByBranch = (
  branches: Branch[],
  slot: Slot,
  partySize: number,
  mood: Mood | undefined,
  signal: AbortSignal,
) => readAvailabilityByBranchId(branches.map(branch => branch.id), slot, partySize, mood, signal);

/** Free tables at one branch, or null when that read failed. */
export function freeTablesFor(branchId: string, map: AvailabilityByBranch | undefined): number | null {
  const tables = map?.[branchId];
  return tables ? tables.length : null;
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

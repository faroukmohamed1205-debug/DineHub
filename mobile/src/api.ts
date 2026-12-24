import { Platform } from 'react-native';
import type { Language } from './theme';

export const moods = {
  quiet: 'هادئ', family: 'عائلي', friends: 'شبابي', window: 'نافذة', study: 'مذاكرة',
} as const;
export type Mood = keyof typeof moods;
export type Slot = { startAt: string; endAt: string };
export type Restaurant = { id: string; name: string };
export type Branch = { id: string; restaurantId: string; name: string; address: string; timeZone: string; sittingMinutes?: number; depositPiastres: number };
export type Table = { id: string; branchId: string; label: string; capacity: number; mood: Mood };
// The house sitting length. The customer picks a start time; the server fills the
// end, and the app only needs this to ask availability for the same window.
export const DEFAULT_SITTING_MINUTES = 90;
export type ReservationStatus =
  | 'held' | 'awaiting_transfer' | 'awaiting_review' | 'confirmed'
  | 'seated' | 'completed' | 'cancelled' | 'expired' | 'rejected';
export type DepositMethodType = 'instapay' | 'vodafone_cash' | 'etisalat_cash' | 'orange_cash';
export type DepositMethod = {
  method: DepositMethodType; accountLabel: string; accountNumber: string | null;
  instapayAddress: string | null; qrImageUrl: string;
};
export type DepositTransfer = {
  id: string; status: 'awaiting_review' | 'confirmed' | 'rejected' | 'expired';
  method: DepositMethodType; reference: string; rejectionReason: string | null;
  receiptImageUrl: string | null;
};
export type Reservation = {
  id: string; branchId: string; tableId: string; customerPhone: string; partySize: number;
  slot: Slot; status: ReservationStatus; durationMinutes: number;
  depositPiastres: number; expiresAt: string; transferExpiresAt: string | null; createdAt: string;
  depositTransfer?: DepositTransfer | null;
};
export type Payment = {
  id: string; purpose: 'deposit' | 'balance'; amountPiastres: number; checkoutUrl: string | null;
  status: 'pending' | 'paid' | 'failed' | 'voided' | 'refunded';
};
// What choosing a transfer deposit answers with: the attempt itself plus the
// tenant's own accounts and the deadline the server stamped for the claim.
export type DepositAttempt = Payment & {
  method: 'cash' | 'wallet' | 'transfer'; depositMethods: DepositMethod[]; transferExpiresAt: string;
};
export type MenuItem = {
  id: string; name: string; description?: string | null; pricePiastres: number; available: boolean;
  imageUrl?: string | null; taglineAr?: string | null; taglineEn?: string | null;
  storyAr?: string | null; storyEn?: string | null; moodTags?: string[] | null;
};

export function menuCopy(item: MenuItem, language: Language) {
  return {
    tagline: language === 'en' ? item.taglineEn : item.taglineAr,
    story: (language === 'en' ? item.storyEn : item.storyAr) || item.description,
  };
}
export type Order = {
  id: string; totalPiastres: number; status: 'placed' | 'preparing' | 'ready' | 'served' | 'cancelled';
  items: { menuItemId: string; name: string; quantity: number; lineTotalPiastres: number }[];
};
export type Session = { sessionToken: string; expiresAt: string; principal: { type: 'customer'; phone: string } | { type: 'staff' } };

// ---------------------------------------------------------------------------
// Marketplace v1 (docs/api/marketplace-v1.md).
//
// Every shape below is copied from the contract, which the backend implements in
// backend/directory.py (PR #60) and backend/accounts.py (PR #59). Nothing here is
// invented: a field the service does not serve is absent from these types, and a
// field the service serves as null is nullable.
// ---------------------------------------------------------------------------

/** Every collection GET: page is >= 1, pageSize is 1..100 and defaults to 20. */
export type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
export type Query = Record<string, string | number | boolean | undefined>;
/** A bilingual string pair, as served for names, descriptions and cities. */
export type Bilingual = { ar: string; en: string };
/** A directory tag: the slug is the exact filter value for area and cuisine. */
export type DirectoryTag = { slug: string; ar: string; en: string };
/** One local interval; a null day is closed. Closing at or before opening means next day. */
export type DirectoryHours = { opensAt: string; closesAt: string } | null;
export type DirectoryCoordinates = { latitude: number; longitude: number } | null;
/**
 * null until verified-visit summaries exist. The contract describes a future
 * object with a numeric average (1..5) and a positive integer count; until then
 * the service sends null and this app never derives a value of its own.
 */
export type DirectoryRating = { average: number; count: number } | null;
/** The public directory projection, identical for the list and the detail route. */
export type DirectoryRestaurant = {
  restaurantId: string;
  branchId: string;
  slug: string;
  name: Bilingual;
  description: Bilingual;
  logoUrl: string;
  coverUrl: string;
  area: DirectoryTag;
  city: Bilingual;
  cuisine: DirectoryTag;
  /** Seven Monday-first local intervals. */
  hours: DirectoryHours[];
  timeZone: string;
  openNow: boolean;
  available: boolean;
  priceRange: 1 | 2 | 3 | 4;
  depositPiastres: number;
  coordinates: DirectoryCoordinates;
  rating: DirectoryRating;
};
export type DirectorySort = 'nameAr' | 'nameEn' | 'priceRange';
/** Filters combine with AND. available and openNow are sent as "true"/"false". */
export type DirectoryFilters = {
  q?: string;
  area?: string;
  cuisine?: string;
  priceRange?: 1 | 2 | 3 | 4;
  available?: boolean;
  openNow?: boolean;
  sort?: DirectorySort;
};
/** GET /v1/me. The phone is immutable E.164 and locale defaults to ar. */
export type Profile = { id: string; phone: string; name: string | null; locale: 'ar' | 'en' };
export type BookingStatus =
  | 'held' | 'awaiting_transfer' | 'awaiting_review' | 'confirmed'
  | 'seated' | 'completed' | 'cancelled' | 'expired' | 'rejected';
export type OrderStatus = 'placed' | 'preparing' | 'ready' | 'served' | 'cancelled';
/** A booking in the caller's unified history, across every restaurant. */
export type MarketplaceBooking = {
  id: string; slug: string; status: BookingStatus; startsAt: string; partySize: number; createdAt: string;
};
export type MarketplaceOrder = {
  id: string; slug: string; reservationId: string; status: OrderStatus; totalPiastres: number; createdAt: string;
};
export type Favorite = { restaurantId: string; slug: string };
/** The only field the contract promises from POST /r/{slug}/v1/sessions. */
export type TenantSession = { sessionToken: string };

const configuredOrigin = process.env.EXPO_PUBLIC_API_ORIGIN?.trim();
export const apiOrigin = configuredOrigin === 'same-origin' && Platform.OS === 'web' &&
  typeof window !== 'undefined' && window.location.protocol === 'https:'
  ? window.location.origin : configuredOrigin;
export const demo = Platform.OS === 'web' && process.env.EXPO_PUBLIC_DEV_AUTH === '1';
const errors: Record<string, string> = {
  INVALID_REQUEST: 'راجع البيانات اللي دخلتها وحاول تاني.',
  UNAUTHENTICATED: 'سجّل دخول من جديد.',
  FORBIDDEN: 'الحساب ده مش متاح للعملية دي.',
  NOT_FOUND: 'البيانات دي مش موجودة.',
  RATE_LIMITED: 'استنى شوية وحاول تاني.',
  OUTSIDE_SERVICE_HOURS: 'القعدة لازم تكون بالكامل خلال مواعيد خدمة الفرع.',
  SLOT_UNAVAILABLE: 'الترابيزة اتاخدت في المعاد ده. اختار ترابيزة تانية.',
  ACTIVE_RESERVATION_LIMIT: 'عندك ٣ حجوزات شغالة. الغِ حجز عشان تقدر تحجز تاني.',
  HOLD_EXPIRED: 'مهلة الحجز خلصت.',
  INVALID_STATE: 'حالة الحجز الحالية مش بتسمح بالخطوة دي.',
  MENU_ITEM_UNAVAILABLE: 'صنف من اختيارك مبقاش متاح. حدّث المنيو.',
  PAYMENT_EXISTS: 'في دفعة موجودة للحجز ده. حدّث حالة الدفع.',
  TRANSFER_EXISTS: 'في إيصال تحويل مسجّل للحجز ده بالفعل.',
  PAYLOAD_TOO_LARGE: 'البيانات اللي بتبعتها أكبر من المسموح.',
  SERVICE_UNAVAILABLE: 'الخدمة مش متاحة دلوقتي. جرّب تاني بعد شوية.',
  INTERNAL_ERROR: 'حصلت مشكلة في الخدمة. جرّب تاني.',
};
/** The documented status-to-code mapping, used when a body carries no code. */
const statusCodes: Record<number, string> = {
  400: 'INVALID_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  409: 'INVALID_STATE', 413: 'PAYLOAD_TOO_LARGE', 429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR', 503: 'SERVICE_UNAVAILABLE',
};
export class ApiError extends Error {
  constructor(
    public code: string,
    message = errors[code] ?? 'حصلت مشكلة. جرّب تاني.',
    /** Set from Retry-After on 429, so a caller can wait exactly as asked. */
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}
export const message = (error: unknown) => error instanceof ApiError ? error.message : 'حصلت مشكلة. جرّب تاني.';

/** Retry-After is either a number of seconds or an HTTP date. */
function retryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(header);
  if (!Number.isFinite(at)) return undefined;
  return Math.max(0, at - Date.now());
}

type Options = { method?: string; body?: unknown; token?: string; key?: string; signal?: AbortSignal; query?: Query };

/** Append a query object, skipping undefined values, keeping the path's own ?. */
export function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const parts: string[] = [];
  for (const name of Object.keys(query)) {
    const value = query[name];
    if (value === undefined) continue;
    parts.push(encodeURIComponent(name) + '=' + encodeURIComponent(String(value)));
  }
  if (parts.length === 0) return path;
  return path + (path.includes('?') ? '&' : '?') + parts.join('&');
}

export async function request<T>(path: string, { method = 'GET', body, token, key, signal, query }: Options = {}): Promise<T> {
  if (!apiOrigin || !(demo && ['http://localhost:8000', 'http://127.0.0.1:3101'].includes(apiOrigin)) && !/^https:\/\/[^/\s?#]+\/?$/i.test(apiOrigin)) {
    throw new ApiError('CONFIG', 'عنوان الخدمة مش متظبط. كلم الدعم.');
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  if (key) headers['Idempotency-Key'] = key;
  let response: Response;
  let text: string;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  const timeout = setTimeout(abort, 15000);
  try {
    response = await fetch(apiOrigin.replace(/\/$/, '') + withQuery(scopedPath(path, activeSlug), query), {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal, redirect: 'error',
    });
    if (response.status === 204) return undefined as T;
    text = await response.text();
  } catch {
    throw new ApiError('NETWORK', 'الاتصال بالخدمة مش متاح دلوقتي. جرّب تاني.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
  // A body that is not JSON (a proxy page, an empty error) must not turn a real
  // status into a network failure: the status still decides the code.
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = undefined;
  }
  if (!response.ok) {
    const envelope = payload as { error?: { code?: string } } | undefined;
    const code = envelope?.error?.code ?? statusCodes[response.status] ?? 'UNKNOWN';
    throw new ApiError(code, undefined, retryAfter(response.headers.get('Retry-After')));
  }
  return payload as T;
}

/** The existing cursor-paged helper, used by the tenant /v1 routes. */
export async function list<T>(path: string, options: Options = {}): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: T[]; nextCursor: string | null } = await request(
      path + (cursor ? (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : ''), options,
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

/** One page of a marketplace collection: {items,page,pageSize,total}. */
export function readPage<T>(path: string, options: Options = {}): Promise<Page<T>> {
  return request<Page<T>>(path, options);
}

/**
 * Every page of a marketplace collection, in the order the server sorts it.
 * The loop stops on an empty page or once `total` has been reached, so a server
 * that caps pages cannot make this run forever.
 */
export async function readAll<T>(path: string, options: Options & { maxPages?: number } = {}): Promise<T[]> {
  const { maxPages = 20, ...rest } = options;
  const requested = rest.query?.pageSize;
  const pageSize = typeof requested === 'number' ? requested : 100;
  const items: T[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await readPage<T>(path, { ...rest, query: { ...rest.query, page, pageSize } });
    if (!result || !Array.isArray(result.items)) return items;
    items.push(...result.items);
    const total = typeof result.total === 'number' ? result.total : items.length;
    if (result.items.length === 0 || items.length >= total) break;
  }
  return items;
}

/** The /r/{slug} prefix that selects the restaurant for session authentication. */
export const tenantPath = (slug: string, path: string) => '/r/' + encodeURIComponent(slug) + path;

/**
 * POST /r/{slug}/v1/sessions with the verified identity token. The session it
 * returns authenticates /r/{slug}/v1/me and its children for that restaurant
 * only; a session issued for one restaurant cannot authenticate at another.
 */
export function openTenantSession(slug: string, identityToken: string, signal?: AbortSignal): Promise<TenantSession> {
  return request<TenantSession>(tenantPath(slug, '/v1/sessions'), {
    method: 'POST', body: { identityToken }, signal,
  });
}

export function availabilityPath(branchId: string, slot: Slot, partySize: number, mood?: Mood) {
  const query = new URLSearchParams({ ...slot, partySize: String(partySize) });
  if (mood) query.set('mood', mood);
  return '/v1/branches/' + branchId + '/availability?' + query;
}

export function availability(branch: Branch, slot: Slot, partySize: number, mood?: Mood) {
  return availabilityPath(branch.id, slot, partySize, mood);
}

// The clock the guest is racing: the 15 minute search hold, the longer transfer
// window once a transfer deposit is chosen, and no deadline at all while
// reception reviews the claim.
export const deadline = (reservation: Reservation) => {
  if (reservation.status === 'awaiting_transfer' && reservation.transferExpiresAt) {
    return Date.parse(reservation.transferExpiresAt);
  }
  if (reservation.status === 'awaiting_review') return Number.POSITIVE_INFINITY;
  return Math.min(Date.parse(reservation.expiresAt), Date.parse(reservation.createdAt) + 10 * 60_000);
};
export const money = (piastres: number, language: Language = 'ar') => {
  const digits = String(piastres).padStart(3, '0');
  // Preserve the API integer exactly, including values near MAX_SAFE_INTEGER.
  const value = digits.slice(0, -2) + '.' + digits.slice(-2);
  if (language === 'en') return 'EGP ' + value;
  return value.replace(/[0-9]/g, digit => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]) + ' ج.م.';
};
export const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit =>
  String(digit.charCodeAt(0) - (digit >= '۰' ? 1776 : 1632)),
);
export function slotLabel(slot: Slot, timeZone = 'Africa/Cairo', language: Language = 'ar') {
  const formatter = new Intl.DateTimeFormat(language === 'ar' ? 'ar-EG' : 'en-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone });
  const start = new Date(slot.startAt);
  const end = new Date(slot.endAt);
  return formatter.formatRange ? formatter.formatRange(start, end) : formatter.format(start) + ' – ' + formatter.format(end);
}

// A tenant switch remounts the customer tree. Explicit /r paths are already scoped.
let activeSlug: string | undefined;
export function selectTenant(slug: string) {
  activeSlug = slug;
}
export function scopedPath(path: string, slug?: string) {
  return slug && path.startsWith('/v1/') ? tenantPath(slug, path) : path;
}

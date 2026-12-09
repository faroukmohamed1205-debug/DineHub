import { Platform } from 'react-native';

export const moods = {
  quiet: 'هادئ', family: 'عائلي', friends: 'شبابي', window: 'نافذة', study: 'مذاكرة',
} as const;
export type Mood = keyof typeof moods;
export type Slot = { startAt: string; endAt: string };
export type Restaurant = { id: string; name: string };
export type Branch = { id: string; restaurantId: string; name: string; address: string; timeZone: string; depositPiastres: number };
export type Table = { id: string; branchId: string; label: string; capacity: number; mood: Mood };
export type Reservation = {
  id: string; branchId: string; tableId: string; customerPhone: string; partySize: number;
  slot: Slot; status: 'pending' | 'confirmed' | 'seated' | 'completed' | 'cancelled' | 'expired';
  depositPiastres: number; expiresAt: string; createdAt: string;
};
export type Payment = {
  id: string; purpose: 'deposit' | 'balance'; amountPiastres: number; checkoutUrl: string | null;
  status: 'pending' | 'paid' | 'failed' | 'voided' | 'refunded';
};
export type MenuItem = { id: string; name: string; description: string; pricePiastres: number; available: boolean };
export type Order = {
  id: string; totalPiastres: number; status: 'placed' | 'preparing' | 'ready' | 'served' | 'cancelled';
  items: { menuItemId: string; name: string; quantity: number; lineTotalPiastres: number }[];
};
export type Session = { sessionToken: string; expiresAt: string; principal: { type: 'customer'; phone: string } | { type: 'staff' } };
export const apiOrigin = process.env.EXPO_PUBLIC_API_ORIGIN?.trim();
export const demo = Platform.OS === 'web' && process.env.EXPO_PUBLIC_DEV_AUTH === '1';
const errors: Record<string, string> = {
  INVALID_REQUEST: 'راجع البيانات اللي دخلتها وحاول تاني.',
  UNAUTHENTICATED: 'سجّل دخول من جديد.',
  FORBIDDEN: 'الحساب ده مش متاح للعملية دي.',
  NOT_FOUND: 'البيانات دي مش موجودة.',
  RATE_LIMITED: 'استنى شوية وحاول تاني.',
  SLOT_UNAVAILABLE: 'الترابيزة اتاخدت في المعاد ده. اختار ترابيزة تانية.',
  ACTIVE_RESERVATION_LIMIT: 'عندك ٣ حجوزات شغالة. الغِ حجز عشان تقدر تحجز تاني.',
  HOLD_EXPIRED: 'مهلة الحجز خلصت.',
  INVALID_STATE: 'حالة الحجز الحالية مش بتسمح بالخطوة دي.',
  MENU_ITEM_UNAVAILABLE: 'صنف من اختيارك مبقاش متاح. حدّث المنيو.',
  PAYMENT_EXISTS: 'في دفعة موجودة للحجز ده. حدّث حالة الدفع.',
};
export class ApiError extends Error {
  constructor(public code: string, message = errors[code] ?? 'حصلت مشكلة. جرّب تاني.') {
    super(message);
  }
}
export const message = (error: unknown) => error instanceof ApiError ? error.message : 'حصلت مشكلة. جرّب تاني.';

type Options = { method?: string; body?: unknown; token?: string; key?: string; signal?: AbortSignal };
export async function request<T>(path: string, { method = 'GET', body, token, key, signal }: Options = {}): Promise<T> {
  if (!apiOrigin || !(demo && apiOrigin === 'http://localhost:8000') && !/^https:\/\/[^/\s?#]+\/?$/i.test(apiOrigin)) {
    throw new ApiError('CONFIG', 'عنوان الخدمة مش متظبط. كلم الدعم.');
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  if (key) headers['Idempotency-Key'] = key;
  let response: Response;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  const timeout = setTimeout(abort, 15000);
  let result;
  try {
    response = await fetch(apiOrigin.replace(/\/$/, '') + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal, redirect: 'error',
    });
    if (response.status === 204) return undefined as T;
    result = await response.json();
  } catch {
    throw new ApiError('NETWORK', 'الاتصال بالخدمة مش متاح دلوقتي. جرّب تاني.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
  if (!response.ok) throw new ApiError(response.status === 401 ? 'UNAUTHENTICATED' : result?.error?.code ?? 'UNKNOWN');
  return result;
}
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

export function availability(branch: Branch, slot: Slot, partySize: number, mood?: Mood) {
  const query = new URLSearchParams({ ...slot, partySize: String(partySize) });
  if (mood) query.set('mood', mood);
  return '/v1/branches/' + branch.id + '/availability?' + query;
}

export const deadline = (reservation: Reservation) => Math.min(
  Date.parse(reservation.expiresAt), Date.parse(reservation.createdAt) + 10 * 60_000,
);
export const money = (piastres: number) => {
  const digits = String(piastres).padStart(3, '0');
  // Preserve the API integer exactly, including values near MAX_SAFE_INTEGER.
  return (digits.slice(0, -2) + '.' + digits.slice(-2)).replace(/[0-9]/g, digit => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]) + ' ج.م.';
};
export const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit =>
  String(digit.charCodeAt(0) - (digit >= '۰' ? 1776 : 1632)),
);
export function slotLabel(slot: Slot, timeZone = 'Africa/Cairo') {
  const formatter = new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone });
  const start = new Date(slot.startAt);
  const end = new Date(slot.endAt);
  return formatter.formatRange ? formatter.formatRange(start, end) : formatter.format(start) + ' – ' + formatter.format(end);
}

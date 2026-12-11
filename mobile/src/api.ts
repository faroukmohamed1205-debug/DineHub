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
export const apiOrigin = process.env.EXPO_PUBLIC_API_ORIGIN?.trim();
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

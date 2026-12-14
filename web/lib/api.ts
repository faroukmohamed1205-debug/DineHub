export type Role = "owner" | "manager" | "reception" | "kitchen";
export type Session = {
  refreshToken?: string;
  sessionToken: string;
  expiresAt: string;
  principal: { type: "staff"; staffId?: string; branchId: string; role: Role };
};
export type Page<T> = { items: T[]; nextCursor: string | null };
export type Restaurant = { id: string; name: string };
export type Branch = { id: string; name: string; timeZone: string };
export type ServiceWindow = { opensAt: string; closesAt: string };
export type ServiceHours = { timeZone: string; days: (ServiceWindow | null)[] | null };
export type Table = { id: string; label: string; capacity: number };
// The Stage 11 state machine: `held` is the search-step hold, the two awaiting
// states belong to a transfer deposit, and `rejected` is reception's refusal.
export type ReservationStatus =
  | "held" | "awaiting_transfer" | "awaiting_review" | "confirmed"
  | "seated" | "completed" | "cancelled" | "expired" | "rejected";
export type DepositMethodType = "instapay" | "vodafone_cash" | "etisalat_cash" | "orange_cash";
export type DepositMethod = {
  method: DepositMethodType;
  accountLabel: string;
  accountNumber: string | null;
  instapayAddress: string | null;
  qrImageUrl: string;
};
export type DepositTransfer = {
  id: string;
  status: "awaiting_review" | "confirmed" | "rejected" | "expired";
  method: DepositMethodType;
  reference: string;
  rejectionReason: string | null;
  receiptImageUrl: string | null;
};
export type Reservation = {
  id: string;
  tableId: string;
  customerPhone: string | null;
  noShow: boolean;
  extendedUntil: string | null;
  releasedAt: string | null;
  balanceDuePiastres: number;
  partySize: number;
  slot: { startAt: string; endAt: string };
  status: ReservationStatus;
  durationMinutes: number;
  depositPiastres: number;
  expiresAt: string;
  transferExpiresAt: string | null;
  depositTransfer?: DepositTransfer | null;
};
// One guest's claim, as reception's review queue sees it: the account they were
// told to pay, the reference their bank gave them, and the receipt to look at.
export type Transfer = {
  id: string;
  reservationId: string;
  paymentId: string;
  method: DepositMethodType;
  accountLabel: string;
  accountNumber: string | null;
  instapayAddress: string | null;
  amountPiastres: number;
  transferReference: string;
  receiptImageUrl: string | null;
  status: "awaiting_review" | "confirmed" | "rejected" | "expired";
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
  partySize: number;
  slot: { startAt: string; endAt: string };
  tableId: string;
  branchId: string;
  customerPhone: string | null;
  customerName: string | null;
};
export type OrderStatus = "placed" | "preparing" | "ready" | "served" | "cancelled";
export type Order = {
  id: string;
  reservationId: string;
  status: OrderStatus;
  releaseAt: string;
  preparationEtaAt: string | null;
  items: {
    lineId: string;
    nameAr: string | null;
    notes: string | null;
    lineTotalPiastres: number;
    selectedOptions: {
      groupId: string; groupAr: string; groupEn: string;
      id: string; labelAr: string; labelEn: string;
    }[];
    menuItemId: string; name: string; quantity: number; status: "placed" | "preparing" | "ready" }[];
};

export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export async function api<T>(path: string, options: {
  token?: string;
  method?: "PUT" | "POST" | "PATCH" | "DELETE";
  body?: object;
  key?: string;
  signal?: AbortSignal;
} = {}): Promise<T> {
  const headers = new Headers();
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  if (options.key) headers.set("Idempotency-Key", options.key);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${apiRoot()}/${path}`, {
    method: options.method ?? "GET",
    body: options.body ? JSON.stringify(options.body) : undefined,
    headers,
    signal: options.signal,
    cache: "no-store",
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new ApiError(failure?.error?.code ?? "SERVICE_UNAVAILABLE");
  }
  return response.status === 204 ? undefined as T : response.json();
}

export async function all<T>(path: string, token?: string, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const separator = path.includes("?") ? "&" : "?";
    const page: Page<T> = await api(`${path}${separator}${query}`, { token, signal });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export function describe(error: unknown) {
  if (typeof document !== "undefined" && document.documentElement.lang === "en") {
    const messages: Record<string, string> = {
      UNAUTHENTICATED: "Your session expired or the sign-in token is invalid.",
      FORBIDDEN: "Your account cannot perform this action.",
      INVALID_STATE: "The current state does not allow this action. Reload and try again.",
      INVALID_REQUEST: "Check the values you entered.",
      HOLD_EXPIRED: "This reservation hold expired.",
      EXTENSION_CONFLICT: "The extension overlaps another reservation.",
      OUTSIDE_SERVICE_HOURS: "This visit falls outside branch service hours.",
      TABLE_OCCUPIED: "Move the seated party or release the table after they leave.",
      SLOT_UNAVAILABLE: "This table is unavailable.",
      PAYMENT_EXISTS: "A payment request already exists for this deposit.",
      TRANSFER_EXISTS: "A receipt already exists for this reservation.",
      RATE_LIMITED: "Too many requests. Try again later.",
    };
    return error instanceof ApiError && Object.hasOwn(messages, error.code)
      ? messages[error.code] : "Could not reach the service. Try again.";
  }
  const messages: Record<string, string> = {
    UNAUTHENTICATED: "انتهت الجلسة أو رمز الدخول غير صالح.",
    FORBIDDEN: "لا يملك هذا الحساب صلاحية تنفيذ الإجراء.",
    INVALID_STATE: "الحالة الحالية لا تسمح بتنفيذ الإجراء.",
    INVALID_REQUEST: "تحقق من البيانات المدخلة.",
    HOLD_EXPIRED: "انتهت مهلة الحجز المؤقت.",
    EXTENSION_CONFLICT: "التمديد يتعارض مع حجز آخر للطاولة.",
    OUTSIDE_SERVICE_HOURS: "مدة الجلسة تقع خارج مواعيد خدمة الفرع.",
    TABLE_OCCUPIED: "الطاولة ما زالت مشغولة. انقل المجموعة الحالية أو حرّر الطاولة بعد مغادرتها.",
    SLOT_UNAVAILABLE: "الطاولة غير متاحة.",
    PAYMENT_EXISTS: "يوجد بالفعل طلب دفع لهذا العربون.",
    TRANSFER_EXISTS: "يوجد بالفعل إيصال تحويل مسجل لهذا الحجز.",
    RATE_LIMITED: "طلبات كثيرة. حاول مرة أخرى بعد قليل.",
  };
  return error instanceof ApiError && Object.hasOwn(messages, error.code)
    ? messages[error.code]
    : "تعذّر الاتصال بالخدمة. حاول مرة أخرى.";
}

export function money(piastres: number, language: "ar" | "en" = "ar") {
  const amount = BigInt(piastres);
  const locale = language === "ar" ? "ar-EG" : "en-EG";
  const format = new Intl.NumberFormat(locale, { style: "currency", currency: "EGP" });
  const fraction = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });
  return format.formatToParts(amount / 100n).map(part =>
    part.type === "fraction" ? fraction.format(amount % 100n) : part.value
  ).join("");
}

export function apiRoot() {
  const tenant = window.location.pathname.match(/^\/r\/([a-z0-9-]+)\//);
  return "/api/dinehub" + (tenant ? "/r/" + tenant[1] : "");
}

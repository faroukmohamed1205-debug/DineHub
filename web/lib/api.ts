export type Role = "manager" | "reception" | "kitchen";
export type Session = {
  sessionToken: string;
  expiresAt: string;
  principal: { type: "staff"; staffId: string; branchId: string; role: Role };
};
export type Page<T> = { items: T[]; nextCursor: string | null };
export type Restaurant = { id: string; name: string };
export type Branch = { id: string; name: string; timeZone: string };
export type Table = { id: string; label: string; capacity: number };
export type ReservationStatus = "pending" | "confirmed" | "seated" | "completed" | "cancelled" | "expired";
export type Reservation = {
  id: string;
  tableId: string;
  customerPhone: string | null;
  noShow: boolean;
  partySize: number;
  slot: { startAt: string; endAt: string };
  status: ReservationStatus;
  depositPiastres: number;
};
export type OrderStatus = "placed" | "preparing" | "ready" | "served" | "cancelled";
export type Order = {
  id: string;
  reservationId: string;
  status: OrderStatus;
  releaseAt: string;
  preparationEtaAt: string | null;
  items: { menuItemId: string; name: string; quantity: number; status: "placed" | "preparing" | "ready" }[];
};

export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export async function api<T>(path: string, options: {
  token?: string;
  method?: "POST" | "PATCH" | "DELETE";
  body?: object;
  key?: string;
  signal?: AbortSignal;
} = {}): Promise<T> {
  const headers = new Headers();
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  if (options.key) headers.set("Idempotency-Key", options.key);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/dinehub/${path}`, {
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
  const messages: Record<string, string> = {
    UNAUTHENTICATED: "انتهت الجلسة أو رمز الدخول غير صالح.",
    FORBIDDEN: "لا يملك هذا الحساب صلاحية تنفيذ الإجراء.",
    INVALID_STATE: "الحالة الحالية لا تسمح بتنفيذ الإجراء.",
    INVALID_REQUEST: "تحقق من البيانات المدخلة.",
    HOLD_EXPIRED: "انتهت مهلة الحجز المؤقت.",
    SLOT_UNAVAILABLE: "الطاولة غير متاحة.",
    PAYMENT_EXISTS: "يوجد بالفعل طلب دفع لهذا العربون.",
    RATE_LIMITED: "طلبات كثيرة. حاول مرة أخرى بعد قليل.",
  };
  return error instanceof ApiError && Object.hasOwn(messages, error.code)
    ? messages[error.code]
    : "تعذّر الاتصال بالخدمة. حاول مرة أخرى.";
}

export function money(piastres: number) {
  const amount = BigInt(piastres);
  const format = new Intl.NumberFormat("ar-EG", { style: "currency", currency: "EGP" });
  const fraction = new Intl.NumberFormat("ar-EG", { minimumIntegerDigits: 2 });
  return format.formatToParts(amount / 100n).map(part =>
    part.type === "fraction" ? fraction.format(amount % 100n) : part.value
  ).join("");
}

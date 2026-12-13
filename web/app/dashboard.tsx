"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  api, ApiError, describe, money,
  type Branch, type OrderStatus, type ReservationStatus, type Session,
} from "../lib/api";
import { useLabels } from "../lib/labels";

// The aggregate endpoint returns the whole record, not the narrow projection the
// staff order screen uses, so the fields this screen reads are named here.
type DashboardTransfer = {
  id: string;
  status: "awaiting_review" | "confirmed" | "rejected" | "expired";
  amountPiastres: number;
  transferReference: string;
  receiptImageUrl: string | null;
};

type DashboardReservation = {
  id: string;
  tableId: string;
  tableLabel: string;
  zone: string;
  customerPhone: string | null;
  partySize: number;
  slot: { startAt: string; endAt: string };
  status: ReservationStatus;
  noShow: boolean;
  depositPiastres: number;
  expiresAt: string;
  transferExpiresAt: string | null;
  createdAt: string;
  depositTransfer: DashboardTransfer | null;
};

type DashboardDeposit = {
  id: string;
  reservationId: string;
  status: "awaiting_review" | "confirmed" | "rejected" | "expired";
  method: string;
  accountLabel: string;
  amountPiastres: number;
  transferReference: string;
  receiptImageUrl: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
  partySize: number;
  tableLabel: string;
  zone: string;
  slot: { startAt: string; endAt: string };
  customerPhone: string | null;
  customerName: string | null;
};

type DashboardOrder = {
  id: string;
  reservationId: string;
  status: OrderStatus;
  totalPiastres: number;
  releaseAt: string;
  preparationEtaAt: string | null;
  tableLabel: string | null;
  zone: string | null;
  items: { menuItemId: string; name: string; quantity: number; status: "placed" | "preparing" | "ready" }[];
};

type DashboardTable = {
  id: string;
  label: string;
  capacity: number;
  zone: string;
  state: "occupied" | "held" | "free";
  reservationId: string | null;
  partySize: number | null;
  until: string | null;
};

type Dashboard = {
  date: string;
  generatedAt: string;
  branch: { id: string; name: string; timeZone: string };
  reservations: DashboardReservation[];
  deposits: DashboardDeposit[];
  orders: DashboardOrder[];
  occupancy: DashboardTable[];
};

const reservationLabels: Record<ReservationStatus, string> = {
  held: "بانتظار العربون",
  awaiting_transfer: "بانتظار تحويل العربون",
  awaiting_review: "تحويل بانتظار المراجعة",
  confirmed: "مؤكد",
  seated: "تم الجلوس",
  completed: "مكتمل",
  cancelled: "ملغى",
  expired: "انتهت المهلة",
  rejected: "التحويل مرفوض",
};

const reservationChips: Record<ReservationStatus, string> = {
  held: "status-tone status-amber",
  awaiting_transfer: "status-tone status-amber",
  awaiting_review: "status-tone status-amber",
  confirmed: "status-tone status-blue",
  seated: "status-tone status-violet",
  completed: "status-tone status-emerald",
  cancelled: "border-line bg-panel text-muted",
  expired: "border-line bg-panel text-muted",
  rejected: "status-tone status-rose",
};

const depositLabels: Record<DashboardDeposit["status"], string> = {
  awaiting_review: "بانتظار المراجعة",
  confirmed: "مؤكد",
  rejected: "مرفوض",
  expired: "انتهت المهلة",
};

const orderText: Record<OrderStatus, string> = {
  placed: "تم الطلب",
  preparing: "قيد التحضير",
  ready: "جاهز",
  served: "تم التقديم",
  cancelled: "ملغى",
};

const orderChips: Record<OrderStatus, string> = {
  placed: "status-tone status-amber",
  preparing: "status-tone status-blue",
  ready: "status-tone status-emerald",
  served: "border-line bg-panel text-muted",
  cancelled: "status-tone status-rose",
};

// `zone` is the table's mood in the schema, which is the only grouping the data
// carries; the labels below are how the floor names those groups.
const zoneLabels: Record<string, string> = {
  quiet: "هادئة",
  family: "عائلية",
  friends: "الأصدقاء",
  window: "النافذة",
  study: "الدراسة",
};

const tableStates: Record<DashboardTable["state"], { label: string; colors: string }> = {
  occupied: { label: "مشغولة", colors: "status-tone status-violet" },
  held: { label: "محجوزة", colors: "status-tone status-amber" },
  free: { label: "متاحة", colors: "status-tone status-emerald" },
};

const methodLabels: Record<string, string> = {
  instapay: "إنستاباي",
  vodafone_cash: "فودافون كاش",
  etisalat_cash: "اتصالات كاش",
  orange_cash: "أورنج كاش",
};

// The receipt needs the staff token, which an <img> tag cannot send, so the image
// is fetched with the session and shown from a blob URL.
function Receipt({ url, token }: { url: string | null; token: string }) {
  const {tr,locale,language}=useLabels();
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url || !url.startsWith("/")) return;
    const controller = new AbortController();
    let objectUrl = "";
    fetch(`/api/dinehub${url}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: "no-store",
    }).then(response => {
      if (!response.ok) throw new Error(String(response.status));
      return response.blob();
    }).then(blob => {
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    }).catch(() => setFailed(true));
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, token]);
  if (!url) return null;
  if (!url.startsWith("/")) {
    return <a className="text-sm underline" href={url} target="_blank" rel="noreferrer">{tr("صورة الإيصال")}</a>;
  }
  if (source) return <img src={source} alt={tr("إيصال التحويل")} className="h-28 w-28 rounded-lg border border-line object-cover" />;
  return <span className="text-sm text-muted">{failed ? tr("تعذّر تحميل الإيصال.") : tr("جارٍ تحميل الإيصال…")}</span>;
}

function Chip({ colors, children }: { colors: string; children: ReactNode }) {
  return <span className={`rounded-full border px-3 py-1 text-xs font-bold ${colors}`}>{children}</span>;
}

function Tile({ label, value }: { label: string; value: number }) {
  const {tr,locale,language}=useLabels();
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold brand">{value.toLocaleString(locale)}</p>
    </div>
  );
}

export function Dashboard({ session, branch, onExpired }: { session: Session; branch: Branch; onExpired: () => void }) {
  const {tr,locale,language}=useLabels();
  const orderLabels = Object.fromEntries(Object.entries(orderText).map(([k,v])=>[k,tr(v)]));
  const token = session.sessionToken;
  // An empty choice means "today in the branch's own time zone", which the API
  // answers itself; picking a day turns the view into that fixed day.
  const [chosen, setChosen] = useState("");
  const [tick, setTick] = useState(0);
  const [snapshot, setSnapshot] = useState<Dashboard>();
  const [error, setError] = useState("");
  const path = chosen ? `dashboard/${chosen}` : "dashboard";

  useEffect(() => {
    const controller = new AbortController();
    let stopped = false;
    void (async () => {
      try {
        const data = await api<Dashboard>(path, { token, signal: controller.signal });
        if (stopped) return;
        setSnapshot(data);
        setError("");
      } catch (failure) {
        if (stopped || controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.code === "UNAUTHENTICATED") {
          onExpired();
          return;
        }
        setError(describe(failure));
      }
    })();
    // The floor moves without anyone touching this screen, so it re-reads itself.
    const timer = setInterval(() => setTick(value => value + 1), 30_000);
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [path, tick, token, onExpired]);

  const timeZone = snapshot?.branch.timeZone ?? branch.timeZone;
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit" });
  const dayLabel = snapshot
    ? new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "full" }).format(new Date(`${snapshot.date}T12:00:00Z`))
    : "";

  const reservations = snapshot?.reservations ?? [];
  const deposits = snapshot?.deposits ?? [];
  const review = deposits.filter(row => row.status === "awaiting_review");
  const decided = deposits.filter(row => row.status === "confirmed" || row.status === "rejected");
  const awaiting = reservations.filter(row => ["held", "awaiting_transfer", "awaiting_review"].includes(row.status));
  const confirmed = reservations.filter(row => row.status === "confirmed");
  const seated = reservations.filter(row => row.status === "seated");
  const noShows = reservations.filter(row => row.noShow);
  const orders = snapshot?.orders ?? [];
  const occupancy = snapshot?.occupancy ?? [];
  const occupied = occupancy.filter(table => table.state === "occupied");
  const zones = [...new Set(occupancy.map(table => table.zone))];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold sm:text-4xl">{tr("لوحة المدير")}</h1>
          <p className="mt-2 text-muted">
            {snapshot ? <><bdi>{snapshot.branch.name}</bdi> · {dayLabel}</> : tr("جارٍ تحميل الصورة الشاملة…")}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">{tr("اليوم")}
            <input
              type="date" className="field w-auto"
              value={chosen || snapshot?.date || ""}
              onChange={event => { setSnapshot(undefined); setChosen(event.target.value); }}
            />
          </label>
          {chosen && <button className="secondary" onClick={() => { setSnapshot(undefined); setChosen(""); }}>{tr("اليوم الحالي")}</button>}
          <button className="secondary" onClick={() => setTick(value => value + 1)}>{tr("تحديث")}</button>
        </div>
      </div>

      {error && <p className="notice" role="alert">{error} <button className="underline" onClick={() => setTick(value => value + 1)}>{tr("إعادة المحاولة")}</button></p>}

      {snapshot && <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Tile label={tr("حجوزات اليوم")} value={reservations.length} />
        <Tile label={tr("بانتظار العربون")} value={awaiting.length} />
        <Tile label={tr("مؤكدة")} value={confirmed.length} />
        <Tile label={tr("تم الجلوس")} value={seated.length} />
        <Tile label={tr("تحويلات للمراجعة")} value={review.length} />
        <Tile label={tr("طلبات جارية")} value={orders.length} />
        <Tile label={tr("طاولات مشغولة")} value={occupied.length} />
        <Tile label={tr("لم يحضر")} value={noShows.length} />
      </div>

      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("عربون بانتظار المراجعة")}</h2>
          <span className="text-sm text-muted">{snapshot ? `${review.length.toLocaleString(locale)} ${tr("تحويل")}` : "…"}</span>
        </div>
        <div className="divide-y divide-line">
          {review.map(row => (
            <article key={row.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">{row.customerName ?? tr("ضيف")} · <bdi>{row.customerPhone ?? "—"}</bdi></p>
                <p className="text-sm text-muted">
                  {tr("طاولة")} <bdi>{row.tableLabel}</bdi> · {tr(zoneLabels[row.zone] ?? row.zone)} · {time.format(new Date(row.slot.startAt))} · {row.partySize.toLocaleString(locale)} {tr("ضيوف")}
                </p>
                <p className="text-sm">{tr("المبلغ:")} <bdi>{money(row.amountPiastres,language)}</bdi> · {tr(methodLabels[row.method] ?? row.method)}</p>
                <p className="text-sm">{tr("مرجع التحويل:")} <bdi>{row.transferReference}</bdi> · {tr("أُرسل")} {time.format(new Date(row.submittedAt))}</p>
              </div>
              <Receipt url={row.receiptImageUrl} token={token} />
            </article>
          ))}
        </div>
        {!review.length && <p className="py-6 text-muted">{snapshot ? tr("لا توجد تحويلات بانتظار المراجعة.") : tr("جارٍ تحميل التحويلات…")}</p>}
        <p className="mt-4 text-sm text-muted">{tr("هذه اللوحة للقراءة فقط؛ تأكيد التحويل أو رفضه يُسجَّل من شاشة الاستقبال.")}</p>
      </section>

      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("قرارات العربون في هذا اليوم")}</h2>
          <span className="text-sm text-muted">{snapshot ? `${decided.length.toLocaleString(locale)} ${tr("تحويل")}` : "…"}</span>
        </div>
        <div className="divide-y divide-line">
          {decided.map(row => (
            <article key={row.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
              <div className="space-y-1">
                <p className="font-bold">{row.customerName ?? tr("ضيف")} · <bdi>{money(row.amountPiastres,language)}</bdi></p>
                <p className="text-sm text-muted">
                  {tr("طاولة")} <bdi>{row.tableLabel}</bdi> · {time.format(new Date(row.slot.startAt))}
                  {row.reviewedAt && <> · {tr("حُسم")} {time.format(new Date(row.reviewedAt))}</>}
                </p>
                {row.rejectionReason && <p className="text-sm">{tr("سبب الرفض:")} {row.rejectionReason}</p>}
              </div>
              <Chip colors={row.status === "confirmed" ? "status-tone status-emerald" : "status-tone status-rose"}>
                {tr(depositLabels[row.status])}
              </Chip>
            </article>
          ))}
        </div>
        {!decided.length && <p className="py-6 text-muted">{snapshot ? tr("لا توجد قرارات عربون في هذا اليوم.") : tr("جارٍ تحميل القرارات…")}</p>}
      </section>

      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("الإشغال الآن")}</h2>
          <span className="text-sm text-muted">
            {snapshot ? `${occupied.length.toLocaleString(locale)} ${tr("من")} ${occupancy.length.toLocaleString(locale)} ${tr("طاولة")}` : "…"}
          </span>
        </div>
        <div className="space-y-5">
          {zones.map(zone => (
            <div key={zone}>
              <p className="mb-2 text-sm font-bold">{tr(zoneLabels[zone] ?? zone)}</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {occupancy.filter(table => table.zone === zone).map(table => (
                  <div key={table.id} className={`rounded-xl border p-3 ${tableStates[table.state].colors}`}>
                    <span className="block text-lg font-bold" dir="auto">{table.label}</span>
                    <span className="block text-sm">{tr(tableStates[table.state].label)}</span>
                    <span className="block text-xs">{table.capacity.toLocaleString(locale)} {tr("مقاعد")}</span>
                    {table.state !== "free" && table.partySize !== null && (
                      <span className="block text-xs">
                        {table.partySize.toLocaleString(locale)} {tr("ضيوف")}
                        {table.until && <> · {tr("حتى")} {time.format(new Date(table.until))}</>}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        {!occupancy.length && <p className="py-6 text-muted">{snapshot ? tr("لا توجد طاولات في هذا الفرع.") : tr("جارٍ تحميل الإشغال…")}</p>}
      </section>

      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("طلبات المطبخ الجارية")}</h2>
          <span className="text-sm text-muted">{snapshot ? `${orders.length.toLocaleString(locale)} ${tr("طلب")}` : "…"}</span>
        </div>
        <div className="divide-y divide-line">
          {orders.map(row => (
            <article key={row.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">
                  {tr("طاولة")} <bdi>{row.tableLabel ?? "—"}</bdi>
                  {row.zone && <> · {tr(zoneLabels[row.zone] ?? row.zone)}</>}
                  <> · <bdi>{money(row.totalPiastres,language)}</bdi></>
                </p>
                <ul className="text-sm text-muted">
                  {row.items.map(item => (
                    <li key={item.menuItemId}>
                      {item.name} × {item.quantity.toLocaleString("ar-EG")} · {orderLabels[item.status]}
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-muted">
                  {tr("خرج للمطبخ")} {time.format(new Date(row.releaseAt))}
                  {row.preparationEtaAt && <> · {tr("متوقع")} {time.format(new Date(row.preparationEtaAt))}</>}
                </p>
              </div>
              <Chip colors={orderChips[row.status]}>{orderLabels[row.status]}</Chip>
            </article>
          ))}
        </div>
        {!orders.length && <p className="py-6 text-muted">{snapshot ? tr("لا توجد طلبات جارية الآن.") : tr("جارٍ تحميل الطلبات…")}</p>}
      </section>

      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("حجوزات اليوم")}</h2>
          <span className="text-sm text-muted">{snapshot ? `${reservations.length.toLocaleString(locale)} ${tr("حجز")}` : "…"}</span>
        </div>
        <div className="divide-y divide-line">
          {reservations.map(row => (
            <article key={row.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
              <div className="space-y-1">
                <p className="font-bold">
                  {tr("طاولة")} <bdi>{row.tableLabel}</bdi> · {time.format(new Date(row.slot.startAt))}
                  <> · {tr(zoneLabels[row.zone] ?? row.zone)}</>
                </p>
                <p className="text-sm text-muted">
                  {row.partySize.toLocaleString(locale)} {tr("ضيوف ·")} <bdi>{row.customerPhone ?? tr("دون حجز")}</bdi>
                  {row.noShow && " · " + tr("لم يحضر")}
                </p>
                <p className="text-sm">{tr("العربون:")} <bdi>{money(row.depositPiastres,language)}</bdi>
                  {row.depositTransfer && <> · {tr(depositLabels[row.depositTransfer.status])}</>}
                </p>
              </div>
              <Chip colors={reservationChips[row.status]}>{tr(reservationLabels[row.status])}</Chip>
            </article>
          ))}
        </div>
        {!reservations.length && <p className="py-6 text-muted">{snapshot ? tr("لا توجد حجوزات في هذا اليوم.") : tr("جارٍ تحميل الحجوزات…")}</p>}
      </section>

      </>}
      {snapshot && <p className="text-sm text-muted">{tr("آخر قراءة")} {time.format(new Date(snapshot.generatedAt))} · {tr("تتحدث تلقائيًا كل نصف دقيقة.")}</p>}
    </div>
  );
}

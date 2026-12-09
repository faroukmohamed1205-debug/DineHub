"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { all, api, ApiError, describe, money, type Branch, type Reservation, type Session, type Table } from "../lib/api";
import { Connection, useLive } from "../lib/live";

const reservationLabels = {
  pending: "بانتظار العربون",
  confirmed: "مؤكد",
  seated: "تم الجلوس",
  completed: "مكتمل",
  cancelled: "ملغى",
  expired: "انتهت المهلة",
};

const tableStates = {
  available: { label: "متاحة", colors: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  held: { label: "محجوزة مؤقتًا", colors: "border-amber-200 bg-amber-50 text-amber-900" },
  booked: { label: "محجوزة", colors: "border-blue-200 bg-blue-50 text-blue-900" },
  seated: { label: "مشغولة", colors: "border-violet-200 bg-violet-50 text-violet-900" },
};

export function Reception({ session, branch, onExpired }: { session: Session; branch: Branch; onExpired: () => void }) {
  const token = session.sessionToken;
  const topics = useMemo(() => [`branch.${branch.id}.availability`, `branch.${branch.id}.reservations`], [branch.id]);
  const tableCatalog = useRef(new Map<string, Table>());
  const load = useCallback(async (signal: AbortSignal) => {
    const start = Date.now() + 5_000;
    const query = new URLSearchParams({
      startAt: new Date(start).toISOString(),
      endAt: new Date(start + 60_000).toISOString(),
      partySize: "1",
    });
    const [reservations, available] = await Promise.all([
      all<Reservation>("reservations", token, signal),
      all<Table>(`branches/${branch.id}/availability?${query}`, token, signal),
    ]);
    signal.throwIfAborted();
    for (const table of available) tableCatalog.current.set(table.id, table);
    return { reservations, available, catalog: new Map(tableCatalog.current), start, end: start + 60_000 };
  }, [branch.id, token]);
  const { snapshot, error, connection, refresh } = useLive(session, topics, load, onExpired);
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState("");
  const [selectedTable, setSelectedTable] = useState("");
  const paymentKeys = useRef(new Map<string, string>());

  // The availability endpoint supplies labels only for tables it returns.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: branch.timeZone, dateStyle: "short" });
  const now = new Date();
  const today = snapshot?.reservations.filter(row => day.format(new Date(row.slot.startAt)) === day.format(now)) ?? [];
  const time = new Intl.DateTimeFormat("ar-EG", { timeZone: branch.timeZone, hour: "numeric", minute: "2-digit" });
  const catalog = snapshot?.catalog;
  const tables = new Map<string, keyof typeof tableStates>();
  if (snapshot) {
    for (const table of snapshot.available) tables.set(table.id, "available");
    for (const row of snapshot.reservations) {
      if (row.status === "seated") {
        tables.set(row.tableId, "seated");
      } else if (
        tables.get(row.tableId) !== "seated" &&
        Date.parse(row.slot.startAt) < snapshot.end && Date.parse(row.slot.endAt) > snapshot.start
      ) {
        if (row.status === "pending") tables.set(row.tableId, "held");
        if (row.status === "confirmed") tables.set(row.tableId, "booked");
      }
    }
  }

  async function mutate(row: Reservation, action: "confirm" | "cancelled" | "seated") {
    if (busy || connection !== "online") return;
    if (action === "confirm" && !window.confirm(`هل استلمت العربون نقدًا بقيمة ${money(row.depositPiastres)}؟`)) return;
    if (action === "cancelled" && !window.confirm("هل تريد إلغاء هذا الحجز؟")) return;
    setBusy(row.id);
    setFeedback("");
    try {
      if (action === "confirm") {
        const key = paymentKeys.current.get(row.id) ?? crypto.randomUUID();
        paymentKeys.current.set(row.id, key);
        await api(`reservations/${row.id}/payments`, {
          method: "POST", token, key, body: { purpose: "deposit", method: "cash" },
        });
      } else {
        await api(`reservations/${row.id}`, { method: "PATCH", token, body: { status: action } });
      }
      setFeedback("تم تنفيذ الإجراء.");
      refresh();
    } catch (error) {
      if (error instanceof ApiError && error.code === "UNAUTHENTICATED") onExpired();
      else setFeedback(describe(error));
    } finally {
      setBusy("");
    }
  }

  const tableName = (id: string) => catalog?.get(id)?.label ?? id.slice(0, 8).toUpperCase();
  const canAct = connection === "online" && !busy;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold sm:text-4xl">لوحة الاستقبال</h1>
          <p className="mt-2 text-muted">{new Intl.DateTimeFormat("ar-EG", { dateStyle: "full", timeZone: branch.timeZone }).format(now)}</p>
        </div>
        <Connection state={connection} />
      </div>
      {error && <p className="notice" role="alert">{error} <button className="underline" onClick={refresh}>إعادة التحميل</button></p>}
      <section className="panel">
        <h2 className="text-xl font-bold">خريطة الطاولات</h2>
        <div className="my-4 flex flex-wrap gap-2 text-xs font-bold">
          {Object.values(tableStates).map(({ label, colors }) => <span key={label} className={`rounded-full border px-3 py-1 ${colors}`}>{label}</span>)}
          <span className="rounded-full border border-line px-3 py-1 text-muted">عدم الحضور · غير متاح عبر الخدمة</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[...tables].map(([id, state]) => (
            <button key={id} aria-pressed={selectedTable === id} onClick={() => setSelectedTable(selectedTable === id ? "" : id)}
              className={`rounded-xl border p-3 text-start ${tableStates[state].colors} ${selectedTable === id ? "ring-2 ring-brand" : ""}`}>
              <span className="block text-lg font-bold" dir="auto">{tableName(id)}</span>
              <span className="block text-sm">{tableStates[state].label}</span>
              {catalog?.has(id) && <span className="text-xs">{catalog?.get(id)?.capacity.toLocaleString("ar-EG")} مقاعد</span>}
            </button>
          ))}
        </div>
        {!tables.size && <p className="text-sm text-muted">{snapshot ? "لا توجد طاولات في نتيجة التوفّر الحالية." : "جارٍ تحميل خريطة الطاولات…"}</p>}
        <p className="mt-4 text-sm text-muted">الجلوس دون حجز ونقل الطاولات غير متاحين عبر الخدمة الحالية.</p>
      </section>
      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">حجوزات اليوم</h2>
          {selectedTable && <button className="secondary" onClick={() => setSelectedTable("")}>عرض جميع الطاولات</button>}
        </div>
        {feedback && <p className="notice mb-4" role="status">{feedback}</p>}
        <div className="divide-y divide-line">
          {today.filter(row => !selectedTable || row.tableId === selectedTable)
            .sort((a, b) => Date.parse(a.slot.startAt) - Date.parse(b.slot.startAt)).map(row => (
            <article key={row.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">طاولة <bdi>{tableName(row.tableId)}</bdi> · {time.format(new Date(row.slot.startAt))}</p>
                <p className="text-sm text-muted">{reservationLabels[row.status]} · {row.partySize.toLocaleString("ar-EG")} ضيوف · <bdi>{row.customerPhone}</bdi></p>
                <p className="text-sm">العربون: <bdi>{money(row.depositPiastres)}</bdi></p>
              </div>
              <div className="flex flex-wrap gap-2">
                {row.status === "pending" && row.depositPiastres > 0 && <button className="action" disabled={!canAct} onClick={() => void mutate(row, "confirm")}>تأكيد باستلام العربون</button>}
                {row.status === "confirmed" && <button className="action" disabled={!canAct} onClick={() => void mutate(row, "seated")}>تسجيل الجلوس</button>}
                {["pending", "confirmed"].includes(row.status) && <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "cancelled")}>رفض الحجز</button>}
              </div>
            </article>
          ))}
        </div>
        {!today.some(row => !selectedTable || row.tableId === selectedTable) && <p className="py-6 text-muted">{snapshot ? "لا توجد حجوزات اليوم لهذا العرض." : "جارٍ تحميل الحجوزات…"}</p>}
      </section>
    </div>
  );
}

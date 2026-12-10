"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { all, api, ApiError, describe, money, type Branch, type Reservation, type Session, type Table, type Transfer } from "../lib/api";
import { Connection, useLive } from "../lib/live";

const reservationLabels = {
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

const methodLabels: Record<string, string> = {
  instapay: "إنستاباي",
  vodafone_cash: "فودافون كاش",
  etisalat_cash: "اتصالات كاش",
  orange_cash: "أورنج كاش",
};

const tableStates = {
  available: { label: "متاحة", colors: "border-emerald-200 bg-emerald-50 text-emerald-900" },
  held: { label: "محجوزة مؤقتًا", colors: "border-amber-200 bg-amber-50 text-amber-900" },
  booked: { label: "محجوزة", colors: "border-blue-200 bg-blue-50 text-blue-900" },
  seated: { label: "مشغولة", colors: "border-violet-200 bg-violet-50 text-violet-900" },
};

// The receipt endpoint needs the staff token, which an <img> tag cannot send, so the
// image is fetched with the session and shown from a blob URL.
function Receipt({ transfer, token }: { transfer: Transfer; token: string }) {
  const target = transfer.receiptImageUrl;
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!target || !target.startsWith("/")) return;
    const controller = new AbortController();
    let objectUrl = "";
    fetch(`/api/dinehub${target}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: "no-store",
    }).then(response => {
      if (!response.ok) throw new Error(String(response.status));
      return response.blob();
    }).then(blob => {
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => setFailed(true));
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [target, token]);
  if (!target) return null;
  if (!target.startsWith("/")) {
    return <a className="text-sm underline" href={target} target="_blank" rel="noreferrer">صورة الإيصال</a>;
  }
  if (url) return <img src={url} alt="إيصال التحويل" className="h-28 w-28 rounded-lg border border-line object-cover" />;
  return <span className="text-sm text-muted">{failed ? "تعذّر تحميل الإيصال." : "جارٍ تحميل الإيصال…"}</span>;
}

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
    // A kitchen account may open this screen without review rights; only the queue
    // call is optional, the rest must still fail loudly.
    const queue = all<Transfer>("transfers?status=awaiting_review", token, signal).catch(error => {
      if (error instanceof ApiError && error.code === "FORBIDDEN") return [] as Transfer[];
      throw error;
    });
    const [reservations, available, transfers] = await Promise.all([
      all<Reservation>("reservations", token, signal),
      all<Table>(`branches/${branch.id}/availability?${query}`, token, signal),
      queue,
    ]);
    signal.throwIfAborted();
    for (const table of available) tableCatalog.current.set(table.id, table);
    return { reservations, available, transfers, catalog: new Map(tableCatalog.current), start, end: start + 60_000 };
  }, [branch.id, token]);
  const { snapshot, error, connection, refresh } = useLive(session, topics, load, onExpired);
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState("");
  const [selectedTable, setSelectedTable] = useState("");
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [moveSource, setMoveSource] = useState("");
  const [dragSource, setDragSource] = useState("");
  const actionKeys = useRef(new Map<string, string>());
  const paymentKeys = useRef(new Map<string, string>());

  // The availability endpoint supplies labels only for tables it returns.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: branch.timeZone, dateStyle: "short" });
  const now = new Date();
  const today = snapshot?.reservations.filter(row => row.status === "seated" || day.format(new Date(row.slot.startAt)) === day.format(now)) ?? [];
  const transfers = snapshot?.transfers ?? [];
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
        // A held search slot, a guest inside the transfer window and a claim a
        // receptionist is reviewing all keep the table out of availability.
        if (row.status === "held" || row.status === "awaiting_transfer" || row.status === "awaiting_review") {
          tables.set(row.tableId, "held");
        }
        if (row.status === "confirmed") tables.set(row.tableId, "booked");
      }
    }
  }

  async function postAction(path: string, body?: object) {
    const signature = JSON.stringify([path, body]);
    const key = actionKeys.current.get(signature) ?? crypto.randomUUID();
    actionKeys.current.set(signature, key);
    try {
      await api(path, { method: "POST", token, key, body });
      actionKeys.current.delete(signature);
    } catch (error) {
      if (error instanceof ApiError && !["INTERNAL_ERROR", "SERVICE_UNAVAILABLE"].includes(error.code)) {
        actionKeys.current.delete(signature);
      }
      throw error;
    }
  }

  async function mutate(row: Reservation, action: "confirm" | "cancelled" | "seated" | "no-show" | "completed") {
    if (busy || connection !== "online") return;
    if (action === "confirm" && !window.confirm(`هل استلمت العربون نقدًا بقيمة ${money(row.depositPiastres)}؟`)) return;
    if (action === "cancelled" && !window.confirm("هل تريد إلغاء هذا الحجز؟")) return;
    if (action === "no-show" && !window.confirm("هل تريد تسجيل عدم حضور هذه المجموعة؟")) return;
    setBusy(row.id);
    setFeedback("");
    try {
      if (action === "confirm") {
        const key = paymentKeys.current.get(row.id) ?? crypto.randomUUID();
        paymentKeys.current.set(row.id, key);
        await api(`reservations/${row.id}/payments`, {
          method: "POST", token, key, body: { purpose: "deposit", method: "cash" },
        });
      } else if (action === "no-show") {
        await postAction(`reservations/${row.id}/no-show`);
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

  // Reception's decision on a transfer. Confirm settles the deposit and keeps the
  // table for the slot; reject needs a reason, releases the table and the guest sees
  // that reason on their own reservation.
  async function decide(transfer: Transfer, action: "confirm" | "reject") {
    if (busy || connection !== "online") return;
    let reason = "";
    if (action === "reject") {
      reason = window.prompt("سبب رفض التحويل (مطلوب، ٣ أحرف على الأقل)")?.trim() ?? "";
      if (!reason) return;
      if (reason.length < 3) {
        setFeedback("اكتب سبب الرفض (٣ أحرف على الأقل).");
        return;
      }
    }
    const guest = transfer.customerName ?? transfer.customerPhone ?? "الضيف";
    if (action === "confirm" && !window.confirm(`هل وصل تحويل ${money(transfer.amountPiastres)} من ${guest}؟`)) return;
    setBusy(transfer.id);
    setFeedback("");
    try {
      await postAction(`transfers/${transfer.id}/${action}`, action === "reject" ? { reason } : undefined);
      setFeedback(action === "confirm" ? "تم تأكيد التحويل." : "تم رفض التحويل وإبلاغ الضيف بالسبب.");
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

  const available = [...tables].filter(([, state]) => state === "available").map(([id]) => id);
  const movable = snapshot?.reservations.filter(row => row.status === "seated") ?? [];
  const partyAt = (table: string) => movable.find(row => row.tableId === table);

  async function runSeatingAction(path: string, body: object) {
    setBusy(path);
    setFeedback("");
    try {
      await postAction(path, body);
      setSelectedTable("");
      setFeedback("تم تنفيذ الإجراء.");
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === "UNAUTHENTICATED") onExpired();
      else setFeedback(describe(error));
      return false;
    } finally {
      refresh();
      setBusy("");
    }
  }

  async function walkIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAct) return;
    const data = new FormData(event.currentTarget);
    if (await runSeatingAction("reservations/walk-in", {
      tableId: String(data.get("tableId")),
      partySize: Number(data.get("partySize")),
      durationMinutes: Number(data.get("durationMinutes")),
    })) setShowWalkIn(false);
  }

  async function move(tableId: string, destinationTableId: string) {
    const party = partyAt(tableId);
    if (!canAct || !party || !available.includes(destinationTableId)) return;
    if (await runSeatingAction(`tables/${tableId}/move`, {
      reservationId: party.id, destinationTableId,
    })) setMoveSource("");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold sm:text-4xl">لوحة الاستقبال</h1>
          <p className="mt-2 text-muted">{new Intl.DateTimeFormat("ar-EG", { dateStyle: "full", timeZone: branch.timeZone }).format(now)}</p>
        </div>
        <Connection state={connection} />
      </div>
      {error && <p className="notice" role="alert">{error} <button className="underline" onClick={refresh}>إعادة التحميل</button></p>}
      {feedback && <p className="notice" role="status">{feedback}</p>}
      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">تحويلات بانتظار المراجعة</h2>
          <span className="text-sm text-muted">{snapshot ? `${transfers.length.toLocaleString("ar-EG")} تحويل` : "…"}</span>
        </div>
        <div className="divide-y divide-line">
          {transfers.map(transfer => (
            <article key={transfer.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">{transfer.customerName ?? "ضيف"} · <bdi>{transfer.customerPhone ?? "—"}</bdi></p>
                <p className="text-sm text-muted">طاولة <bdi>{tableName(transfer.tableId)}</bdi> · {time.format(new Date(transfer.slot.startAt))} · {transfer.partySize.toLocaleString("ar-EG")} ضيوف</p>
                <p className="text-sm">المبلغ: <bdi>{money(transfer.amountPiastres)}</bdi> · {methodLabels[transfer.method] ?? transfer.method}</p>
                <p className="text-sm">مرجع التحويل: <bdi>{transfer.transferReference}</bdi></p>
                <p className="text-sm text-muted">{transfer.accountLabel} · <bdi>{transfer.method === "instapay" ? transfer.instapayAddress : transfer.accountNumber}</bdi></p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Receipt transfer={transfer} token={token} />
                <button className="action" disabled={!canAct} onClick={() => void decide(transfer, "confirm")}>تأكيد التحويل</button>
                <button className="secondary" disabled={!canAct} onClick={() => void decide(transfer, "reject")}>رفض التحويل</button>
              </div>
            </article>
          ))}
        </div>
        {!transfers.length && <p className="py-6 text-muted">{snapshot ? "لا توجد تحويلات بانتظار المراجعة." : "جارٍ تحميل التحويلات…"}</p>}
      </section>
      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">خريطة الطاولات</h2>
          <button className="action" disabled={!canAct || !available.length} aria-expanded={showWalkIn}
            onClick={() => setShowWalkIn(!showWalkIn)}>جلوس دون حجز</button>
        </div>
        {showWalkIn && <form className="my-4 flex flex-wrap items-end gap-3" onSubmit={walkIn}>
          <label className="grid gap-1">الطاولة
            <select className="secondary" name="tableId" required defaultValue={available.includes(selectedTable) ? selectedTable : ""}>
              <option value="" disabled>اختر طاولة</option>
              {available.map(id => <option key={id} value={id}>{tableName(id)}</option>)}
            </select>
          </label>
          <label className="grid gap-1">عدد الضيوف
            <input className="secondary w-24" name="partySize" type="number" min="1" max="32767" defaultValue="2" required />
          </label>
          <label className="grid gap-1">المدة بالدقائق
            <input className="secondary w-24" name="durationMinutes" type="number" min="1" max="480" defaultValue="90" required />
          </label>
          <button className="action" disabled={!canAct || !available.length}>تسجيل الجلوس</button>
        </form>}
        <div className="my-4 flex flex-wrap gap-2 text-xs font-bold">
          {Object.values(tableStates).map(({ label, colors }) => <span key={label} className={`rounded-full border px-3 py-1 ${colors}`}>{label}</span>)}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[...tables].map(([id, state]) => (
            <button key={id} aria-pressed={selectedTable === id} onClick={() => setSelectedTable(selectedTable === id ? "" : id)}
              draggable={canAct && !!partyAt(id)}
              onDragStart={event => {
                event.dataTransfer.setData("text/plain", id);
                event.dataTransfer.effectAllowed = "move";
                setDragSource(id);
              }}
              onDragEnd={() => setDragSource("")}
              onDragOver={event => {
                if (canAct && dragSource && state === "available") event.preventDefault();
              }}
              onDrop={event => {
                event.preventDefault();
                if (dragSource) void move(dragSource, id);
                setDragSource("");
              }}
              className={`rounded-xl border p-3 text-start ${tableStates[state].colors} ${selectedTable === id ? "ring-2 ring-brand" : ""}`}>
              <span className="block text-lg font-bold" dir="auto">{tableName(id)}</span>
              <span className="block text-sm">{tableStates[state].label}</span>
              {catalog?.has(id) && <span className="text-xs">{catalog?.get(id)?.capacity.toLocaleString("ar-EG")} مقاعد</span>}
            </button>
          ))}
        </div>
        {!tables.size && <p className="text-sm text-muted">{snapshot ? "لا توجد طاولات في نتيجة التوفّر الحالية." : "جارٍ تحميل خريطة الطاولات…"}</p>}
        {movable.length > 0 && available.length > 0 && <form className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={event => {
            event.preventDefault();
            void move(moveSource, String(new FormData(event.currentTarget).get("destination")));
          }}>
          <label className="grid gap-1">نقل من
            <select className="secondary" value={moveSource} onChange={event => setMoveSource(event.target.value)} required>
              <option value="" disabled>اختر طاولة مشغولة</option>
              {movable.map(row => <option key={row.id} value={row.tableId}>{tableName(row.tableId)}</option>)}
            </select>
          </label>
          <label className="grid gap-1">إلى
            <select className="secondary" name="destination" defaultValue="" required>
              <option value="" disabled>اختر طاولة متاحة</option>
              {available.map(id => <option key={id} value={id}>{tableName(id)}</option>)}
            </select>
          </label>
          <button className="secondary" disabled={!canAct}>نقل المجموعة</button>
        </form>}
      </section>
      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">حجوزات اليوم</h2>
          {selectedTable && <button className="secondary" onClick={() => setSelectedTable("")}>عرض جميع الطاولات</button>}
        </div>
        <div className="divide-y divide-line">
          {today.filter(row => !selectedTable || row.tableId === selectedTable)
            .sort((a, b) => Date.parse(a.slot.startAt) - Date.parse(b.slot.startAt)).map(row => (
            <article key={row.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">طاولة <bdi>{tableName(row.tableId)}</bdi> · {time.format(new Date(row.slot.startAt))}</p>
                <p className="text-sm text-muted">{row.noShow ? "لم يحضر" : reservationLabels[row.status]} · {row.partySize.toLocaleString("ar-EG")} ضيوف · <bdi>{row.customerPhone ?? "دون حجز"}</bdi></p>
                <p className="text-sm">العربون: <bdi>{money(row.depositPiastres)}</bdi></p>
              </div>
              <div className="flex flex-wrap gap-2">
                {row.status === "held" && row.depositPiastres > 0 && <button className="action" disabled={!canAct} onClick={() => void mutate(row, "confirm")}>تأكيد باستلام العربون</button>}
                {row.status === "confirmed" && <button className="action" disabled={!canAct} onClick={() => void mutate(row, "seated")}>تسجيل الجلوس</button>}
                {row.status === "confirmed" && Date.parse(row.slot.startAt) <= now.getTime() &&
                  <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "no-show")}>تسجيل عدم الحضور</button>}
                {row.status === "seated" && !row.customerPhone &&
                  <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "completed")}>إنهاء الجلسة</button>}
                {["held", "awaiting_transfer", "confirmed"].includes(row.status) && <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "cancelled")}>رفض الحجز</button>}
              </div>
            </article>
          ))}
        </div>
        {!today.some(row => !selectedTable || row.tableId === selectedTable) && <p className="py-6 text-muted">{snapshot ? "لا توجد حجوزات اليوم لهذا العرض." : "جارٍ تحميل الحجوزات…"}</p>}
      </section>
    </div>
  );
}

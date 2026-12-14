"use client";
import { apiRoot } from "../lib/api";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { all, api, ApiError, describe, money, type Branch, type Reservation, type Session, type ServiceHours, type Table, type Transfer } from "../lib/api";
import { Connection, useLive } from "../lib/live";
import { ServiceHoursEditor } from "./service-hours";
import { useLabels } from "../lib/labels";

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
  unavailable: { label: "غير متاحة الآن", colors: "status-tone status-stone" },
  available: { label: "متاحة", colors: "status-tone status-emerald" },
  held: { label: "محجوزة مؤقتًا", colors: "status-tone status-amber" },
  booked: { label: "محجوزة", colors: "status-tone status-blue" },
  seated: { label: "مشغولة", colors: "status-tone status-violet" },
};

// The receipt endpoint needs the staff token, which an <img> tag cannot send, so the
// image is fetched with the session and shown from a blob URL.
function Receipt({ transfer, token }: { transfer: Transfer; token: string }) {
  const {tr,locale,language}=useLabels();
  const target = transfer.receiptImageUrl;
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!target || !target.startsWith("/")) return;
    const controller = new AbortController();
    let objectUrl = "";
    fetch(`${apiRoot()}${target.replace(/^\/v1/, "")}`, {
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
    return <a className="text-sm underline" href={target} target="_blank" rel="noreferrer">{tr("صورة الإيصال")}</a>;
  }
  if (url) return <img src={url} alt={tr("إيصال التحويل")} className="h-28 w-28 rounded-lg border border-line object-cover" />;
  return <span className="text-sm text-muted">{failed ? tr("تعذّر تحميل الإيصال.") : tr("جارٍ تحميل الإيصال…")}</span>;
}

export function Reception({ session, branch, onExpired }: { session: Session; branch: Branch; onExpired: () => void }) {
  const {tr,locale,language}=useLabels();
  const token = session.sessionToken;
  const topics = useMemo(() => [`branch.${branch.id}.availability`, `branch.${branch.id}.reservations`], [branch.id]);
  const [clock, setClock] = useState(Date.now);
  const load = useCallback(async (signal: AbortSignal) => {
    const start = Date.now();
    const query = new URLSearchParams({
      startAt: new Date(start).toISOString(),
      endAt: new Date(start + 60_000).toISOString(),
      partySize: "1",
      nowOnly: "true",
    });
    // A kitchen account may open this screen without review rights; only the queue
    // call is optional, the rest must still fail loudly.
    const queue = all<Transfer>("transfers?status=awaiting_review", token, signal).catch(error => {
      if (error instanceof ApiError && error.code === "FORBIDDEN") return [] as Transfer[];
      throw error;
    });
    const [reservations, available, transfers, tables, hours] = await Promise.all([
      all<Reservation>("reservations", token, signal),
      all<Table>(`branches/${branch.id}/availability?${query}`, token, signal).catch(error => {
        if (error instanceof ApiError && error.code === "OUTSIDE_SERVICE_HOURS") return [];
        throw error;
      }),
      queue,
      all<Table>(`branches/${branch.id}/tables`, token, signal),
      api<ServiceHours>(`branches/${branch.id}/service-hours`, { token, signal }),
    ]);
    signal.throwIfAborted();
    return { reservations, available, transfers, catalog: new Map(tables.map(table => [table.id, table])), hours };
  }, [branch.id, token]);
  const { snapshot, error, connection, refresh } = useLive(session, topics, load, onExpired);
  useEffect(() => {
    const tick = setInterval(() => setClock(Date.now()), 5_000);
    const reload = setInterval(refresh, 30_000);
    return () => { clearInterval(tick); clearInterval(reload); };
  }, [refresh]);
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState("");
  const [selectedTable, setSelectedTable] = useState("");
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [moveSource, setMoveSource] = useState("");
  const [dragSource, setDragSource] = useState("");
  const actionKeys = useRef(new Map<string, string>());
  const paymentKeys = useRef(new Map<string, string>());

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: branch.timeZone, dateStyle: "short" });
  const now = new Date(clock);
  const today = snapshot?.reservations.filter(row => row.status === "seated" || day.format(new Date(row.slot.startAt)) === day.format(now)) ?? [];
  const transfers = snapshot?.transfers ?? [];
  const time = new Intl.DateTimeFormat(locale, { timeZone: branch.timeZone, hour: "numeric", minute: "2-digit" });
  const catalog = snapshot?.catalog;
  const tables = new Map<string, keyof typeof tableStates>();
  if (snapshot) {
    for (const table of snapshot.catalog.values()) tables.set(table.id, "unavailable");
    for (const table of snapshot.available) tables.set(table.id, "available");
    for (const row of snapshot.reservations) {
      if (row.status === "seated" && !row.releasedAt) {
        tables.set(row.tableId, "seated");
      } else if (
        tables.get(row.tableId) !== "seated" &&
        Date.parse(row.slot.startAt) <= clock && Date.parse(row.extendedUntil ?? row.slot.endAt) > clock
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

  async function mutate(row: Reservation, action: "confirm" | "balance" | "cancelled" | "seated" | "no-show" | "completed") {
    if (busy || connection !== "online") return;
    if (action === "confirm" && !window.confirm(`${tr("هل استلمت العربون نقدًا بقيمة")} ${money(row.depositPiastres,language)}${tr("؟")}`)) return;
    if (action === "balance" && !window.confirm(`${tr("هل استلمت الرصيد نقدًا بقيمة")} ${money(row.balanceDuePiastres,language)}${tr("؟")}`)) return;
    if (action === "cancelled" && !window.confirm(tr("هل تريد إلغاء هذا الحجز؟"))) return;
    if (action === "no-show" && !window.confirm(tr("هل تريد تسجيل عدم حضور هذه المجموعة؟"))) return;
    setBusy(row.id);
    setFeedback("");
    try {
      if (action === "confirm" || action === "balance") {
        const purpose = action === "confirm" ? "deposit" : "balance";
        const signature = `${row.id}:${purpose}`;
        const key = paymentKeys.current.get(signature) ?? crypto.randomUUID();
        paymentKeys.current.set(signature, key);
        await api(`reservations/${row.id}/payments`, {
          method: "POST", token, key, body: { purpose, method: "cash" },
        });
      } else if (action === "no-show") {
        await postAction(`reservations/${row.id}/no-show`);
      } else {
        await api(`reservations/${row.id}`, { method: "PATCH", token, body: { status: action } });
      }
      setFeedback(tr("تم تنفيذ الإجراء."));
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
      reason = window.prompt(tr("سبب رفض التحويل (مطلوب، ٣ أحرف على الأقل)"))?.trim() ?? "";
      if (!reason) return;
      if (reason.length < 3) {
        setFeedback(tr("اكتب سبب الرفض (٣ أحرف على الأقل)."));
        return;
      }
    }
    const guest = transfer.customerName ?? transfer.customerPhone ?? tr("الضيف");
    if (action === "confirm" && !window.confirm(`${tr("هل وصل تحويل")} ${money(transfer.amountPiastres,language)} ${tr("من")} ${guest}${tr("؟")}`)) return;
    setBusy(transfer.id);
    setFeedback("");
    try {
      await postAction(`transfers/${transfer.id}/${action}`, action === "reject" ? { reason } : undefined);
      setFeedback(action === "confirm" ? tr("تم تأكيد التحويل.") : tr("تم رفض التحويل وإبلاغ الضيف بالسبب."));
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
  const moveTargets = [...tables].filter(([, state]) => state === "available" || state === "unavailable").map(([id]) => id);
  const movable = snapshot?.reservations.filter(row => row.status === "seated" && !row.releasedAt) ?? [];
  const partyAt = (table: string) => movable.find(row => row.tableId === table);

  const busyBookings = new Map(movable.map(row => [row.tableId, row]));
  const overrun = (row?: Reservation) => row?.status === "seated" && !row.releasedAt &&
    Date.parse(row.extendedUntil ?? row.slot.endAt) <= clock;
  const blocked = (row: Reservation) => {
    const occupant = busyBookings.get(row.tableId);
    return row.status === "confirmed" && occupant && overrun(occupant);
  };

  async function saveServiceHours(days: ServiceHours["days"]) {
    setBusy("service-hours");
    setFeedback("");
    try {
      await api(`branches/${branch.id}/service-hours`, { method: "PATCH", token, body: { days } });
      setFeedback(tr("تم حفظ مواعيد الخدمة."));
    } catch (error) {
      if (error instanceof ApiError && error.code === "UNAUTHENTICATED") onExpired();
      else setFeedback(describe(error));
    } finally {
      refresh();
      setBusy("");
    }
  }

  async function runSeatingAction(path: string, body?: object) {
    setBusy(path);
    setFeedback("");
    try {
      await postAction(path, body);
      setSelectedTable("");
      setFeedback(tr("تم تنفيذ الإجراء."));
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
    if (!canAct || !party || !moveTargets.includes(destinationTableId)) return;
    if ((catalog?.get(destinationTableId)?.capacity ?? 0) < party.partySize) {
      setFeedback(tr("سعة الطاولة أقل من عدد الضيوف."));
      return;
    }
    if (await runSeatingAction(`tables/${tableId}/move`, {
      reservationId: party.id, destinationTableId,
    })) setMoveSource("");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl font-bold sm:text-4xl">{tr("لوحة الاستقبال")}</h1>
          <p className="mt-2 text-muted">{new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: branch.timeZone }).format(now)}</p>
        </div>
        <Connection state={connection} />
      </div>
      {error && <p className="notice" role="alert">{error} <button className="underline" onClick={refresh}>{tr("إعادة التحميل")}</button></p>}
      {feedback && <p className="notice" role="status">{feedback}</p>}
      {session.principal.role === "manager" && snapshot?.hours && <details className="panel">
        <summary className="cursor-pointer text-xl font-bold">{tr("مواعيد خدمة الفرع")}</summary>
        <ServiceHoursEditor key={JSON.stringify(snapshot.hours)} hours={snapshot.hours}
          busy={!canAct} save={saveServiceHours} />
      </details>}
      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("تحويلات بانتظار المراجعة")}</h2>
          <span className="text-sm text-muted">{snapshot ? `${transfers.length.toLocaleString(locale)} ${tr("تحويل")}` : "…"}</span>
        </div>
        <div className="divide-y divide-line">
          {transfers.map(transfer => (
            <article key={transfer.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">{transfer.customerName ?? tr("ضيف")} · <bdi>{transfer.customerPhone ?? "—"}</bdi></p>
                <p className="text-sm text-muted">{tr("طاولة")} <bdi>{tableName(transfer.tableId)}</bdi> · {time.format(new Date(transfer.slot.startAt))} · {transfer.partySize.toLocaleString(locale)} {tr("ضيوف")}</p>
                <p className="text-sm">{tr("المبلغ:")} <bdi>{money(transfer.amountPiastres,language)}</bdi> · {tr(methodLabels[transfer.method] ?? transfer.method)}</p>
                <p className="text-sm">{tr("مرجع التحويل:")} <bdi>{transfer.transferReference}</bdi></p>
                <p className="text-sm text-muted">{transfer.accountLabel} · <bdi>{transfer.method === "instapay" ? transfer.instapayAddress : transfer.accountNumber}</bdi></p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Receipt transfer={transfer} token={token} />
                <button className="action" disabled={!canAct} onClick={() => void decide(transfer, "confirm")}>{tr("تأكيد التحويل")}</button>
                <button className="secondary" disabled={!canAct} onClick={() => void decide(transfer, "reject")}>{tr("رفض التحويل")}</button>
              </div>
            </article>
          ))}
        </div>
        {!transfers.length && <p className="py-6 text-muted">{snapshot ? tr("لا توجد تحويلات بانتظار المراجعة.") : tr("جارٍ تحميل التحويلات…")}</p>}
      </section>
      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("خريطة الطاولات")}</h2>
          <button className="action" disabled={!canAct || !available.length} aria-expanded={showWalkIn}
            onClick={() => setShowWalkIn(!showWalkIn)}>{tr("جلوس دون حجز")}</button>
        </div>
        {showWalkIn && <form className="my-4 flex flex-wrap items-end gap-3" onSubmit={walkIn}>
          <label className="grid gap-1">{tr("الطاولة")}
            <select className="secondary" name="tableId" required defaultValue={available.includes(selectedTable) ? selectedTable : ""}>
              <option value="" disabled>{tr("اختر طاولة")}</option>
              {available.map(id => <option key={id} value={id}>{tableName(id)}</option>)}
            </select>
          </label>
          <label className="grid gap-1">{tr("عدد الضيوف")}
            <input className="secondary w-24" name="partySize" type="number" min="1" max="32767" defaultValue="2" required />
          </label>
          <label className="grid gap-1">{tr("المدة بالدقائق")}
            <input className="secondary w-24" name="durationMinutes" type="number" min="1" max="480" defaultValue="90" required />
          </label>
          <button className="action" disabled={!canAct || !available.length}>{tr("تسجيل الجلوس")}</button>
        </form>}
        <div className="my-4 flex flex-wrap gap-2 text-xs font-bold">
          {Object.values(tableStates).map(({ label, colors }) => <span key={tr(label)} className={`rounded-full border px-3 py-1 ${colors}`}>{tr(label)}</span>)}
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
                if (canAct && dragSource && moveTargets.includes(id)) event.preventDefault();
              }}
              onDrop={event => {
                event.preventDefault();
                if (dragSource) void move(dragSource, id);
                setDragSource("");
              }}
              className={`rounded-xl border p-3 text-start ${tableStates[state].colors} ${selectedTable === id ? "ring-2 ring-brand" : ""}`}>
              <span className="block text-lg font-bold" dir="auto">{tableName(id)}</span>
              <span className="block text-sm">{overrun(partyAt(id)) ? tr("تجاوز وقت الجلسة") : tr(tableStates[state].label)}</span>
              {catalog?.has(id) && <span className="text-xs">{catalog?.get(id)?.capacity.toLocaleString(locale)} {tr("مقاعد")}</span>}
            </button>
          ))}
        </div>
        {!tables.size && <p className="text-sm text-muted">{snapshot ? tr("لا توجد طاولات في نتيجة التوفّر الحالية.") : tr("جارٍ تحميل خريطة الطاولات…")}</p>}
        {movable.length > 0 && moveTargets.length > 0 && <form className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={event => {
            event.preventDefault();
            void move(moveSource, String(new FormData(event.currentTarget).get("destination")));
          }}>
          <label className="grid gap-1">{tr("نقل من")}
            <select className="secondary" value={moveSource} onChange={event => setMoveSource(event.target.value)} required>
              <option value="" disabled>{tr("اختر طاولة مشغولة")}</option>
              {movable.map(row => <option key={row.id} value={row.tableId}>{tableName(row.tableId)}</option>)}
            </select>
          </label>
          <label className="grid gap-1">{tr("إلى")}
            <select className="secondary" name="destination" defaultValue="" required>
              <option value="" disabled>{tr("اختر طاولة متاحة")}</option>
              {moveTargets.filter(id => (catalog?.get(id)?.capacity ?? 0) >= (partyAt(moveSource)?.partySize ?? 0))
                .map(id => <option key={id} value={id}>{tableName(id)}</option>)}
            </select>
          </label>
          <button className="secondary" disabled={!canAct}>{tr("نقل المجموعة")}</button>
        </form>}
      </section>
      <section className="panel">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{tr("حجوزات اليوم")}</h2>
          {selectedTable && <button className="secondary" onClick={() => setSelectedTable("")}>{tr("عرض جميع الطاولات")}</button>}
        </div>
        <div className="divide-y divide-line">
          {today.filter(row => !selectedTable || row.tableId === selectedTable)
            .sort((a, b) => Date.parse(a.slot.startAt) - Date.parse(b.slot.startAt)).map(row => (
            <article key={row.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-bold">{tr("طاولة")} <bdi>{tableName(row.tableId)}</bdi> · {time.format(new Date(row.slot.startAt))}</p>
                <p className="text-sm text-muted">{row.noShow ? tr("لم يحضر") : tr(reservationLabels[row.status])} · {row.partySize.toLocaleString(locale)} {tr("ضيوف ·")} <bdi>{row.customerPhone ?? tr("دون حجز")}</bdi></p>
                {overrun(row) && <p className="font-bold">{tr("تجاوز وقت الجلسة · كانت تنتهي")} {time.format(new Date(row.extendedUntil ?? row.slot.endAt))}
                  {snapshot?.reservations.some(other => other.id !== row.id && other.tableId === row.tableId && other.status === "confirmed") && " · " + tr("يوجد حجز تالي متأثر")}
                </p>}
                {blocked(row) && <p className="font-bold">{tr("الحجز متأثر: المجموعة السابقة ما زالت على الطاولة")}</p>}
                {row.status === "seated" && row.releasedAt && <p className="font-bold">{tr("الطاولة اتفرغت · الحساب مفتوح لحد التسوية")}</p>}
                {row.status === "seated" && row.balanceDuePiastres > 0 &&
                  <p className="text-sm">{tr("الرصيد المستحق:")} <bdi>{money(row.balanceDuePiastres,language)}</bdi></p>}
                <p className="text-sm">{tr("العربون:")} <bdi>{money(row.depositPiastres,language)}</bdi></p>
              </div>
              <div className="flex flex-wrap gap-2">
                {row.status === "held" && row.depositPiastres > 0 && <button className="action" disabled={!canAct} onClick={() => void mutate(row, "confirm")}>{tr("تأكيد باستلام العربون")}</button>}
                {row.status === "confirmed" && <button className="action" disabled={!canAct} onClick={() => void mutate(row, "seated")}>{tr("تسجيل الجلوس")}</button>}
                {row.status === "confirmed" && Date.parse(row.slot.startAt) <= now.getTime() &&
                  <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "no-show")}>{tr("تسجيل عدم الحضور")}</button>}
                {row.status === "seated" && !row.releasedAt && <>
                  <button className="secondary" disabled={!canAct} onClick={() => {
                    const input = window.prompt(tr("مدة التمديد بالدقائق"), "15");
                    if (!input) return;
                    const minutes = Number(input);
                    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) {
                      setFeedback(tr("اختار مدة صحيحة من دقيقة إلى ٤٨٠ دقيقة."));
                      return;
                    }
                    void runSeatingAction(`reservations/${row.id}/extend`, { minutes });
                  }}>{tr("تمديد الجلسة")}</button>
                  <button className="secondary" disabled={!canAct} onClick={() => {
                    if (window.confirm(tr("هل غادرت المجموعة الطاولة؟ الحساب سيبقى متاحًا للتسوية."))) {
                      void runSeatingAction(`reservations/${row.id}/release`);
                    }
                  }}>{tr("تحرير الطاولة")}</button>
                </>}
                {row.status === "seated" && row.balanceDuePiastres > 0 &&
                  <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "balance")}>{tr("تسجيل سداد الرصيد")}</button>}
                {row.status === "seated" &&
                  <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "completed")}>{tr("إغلاق الحساب بعد التسوية")}</button>}
                {["held", "awaiting_transfer", "confirmed"].includes(row.status) && <button className="secondary" disabled={!canAct} onClick={() => void mutate(row, "cancelled")}>{tr("رفض الحجز")}</button>}
              </div>
            </article>
          ))}
        </div>
        {!today.some(row => !selectedTable || row.tableId === selectedTable) && <p className="py-6 text-muted">{snapshot ? tr("لا توجد حجوزات اليوم لهذا العرض.") : tr("جارٍ تحميل الحجوزات…")}</p>}
      </section>
    </div>
  );
}

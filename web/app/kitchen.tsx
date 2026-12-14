"use client";

import { OrderLine } from "./order-line";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { all, api, ApiError, describe, type Branch, type Order, type OrderStatus, type Session } from "../lib/api";
import { useLabels } from "../lib/labels";
import { Connection, useLive } from "../lib/live";
import { useTenantTheme } from "../lib/theme";

const statuses = {
  placed: { label: "جديد", colors: "status-tone status-blue" },
  preparing: { label: "قيد التحضير", colors: "status-tone status-amber" },
  ready: { label: "جاهز", colors: "status-tone status-emerald" },
  served: { label: "تم التقديم", colors: "status-tone status-violet" },
  cancelled: { label: "ملغى", colors: "status-tone status-stone" },
};

function sound(context: AudioContext) {
  const now = context.currentTime;
  for (const [index, pitch] of [660, 880].entries()) {
    const start = now + index * 0.15;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = pitch;
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(0.16, start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.21);
  }
}

export function Kitchen({ session, branch, onExpired }: { session: Session; branch: Branch; onExpired: () => void }) {
  const {tr,locale,language}=useLabels();
  const token = session.sessionToken;
  const topics = useMemo(() => [`branch.${branch.id}.kitchen`], [branch.id]);
  const {language:lineLanguage}=useTenantTheme();
  const previous = useRef<{ active: Order[]; served: Order[] }>({ active: [], served: [] });
  const load = useCallback(async (signal: AbortSignal) => {
    const active = await all<Order>(`branches/${branch.id}/kitchen/orders`, token, signal);
    const ids = new Set(active.map(order => order.id));
    const gone = previous.current.active.filter(order => !ids.has(order.id));
    const resolved = await Promise.allSettled(gone.map(order => api<Order>(`orders/${order.id}`, { token, signal })));
    signal.throwIfAborted();
    const served = resolved.flatMap(result =>
      result.status === "fulfilled" && result.value.status === "served" ? [result.value] : [],
    );
    previous.current = { active, served: [...served, ...previous.current.served].slice(0, 20) };
    return previous.current;
  }, [branch.id, token]);
  const { snapshot, connection, error, refresh } = useLive(session, topics, load, onExpired);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!snapshot) return;
    const ids = snapshot.active.map(order => order.id);
    if (seen.current && ids.some(id => !seen.current?.has(id)) && soundEnabled && audio.current?.state === "running") {
      sound(audio.current);
    }
    seen.current ??= new Set();
    for (const id of ids) seen.current.add(id);
  }, [snapshot, soundEnabled]);

  useEffect(() => () => {
    if (audio.current) void audio.current.close();
    audio.current = null;
  }, []);

  async function toggleSound() {
    setFeedback("");
    if (soundEnabled) {
      setSoundEnabled(false);
      return;
    }
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      sound(audio.current);
      setSoundEnabled(true);
    } catch {
      setFeedback(tr("تعذّر تفعيل صوت التنبيه في هذا المتصفح."));
    }
  }

  async function advance(orderId: string, status: OrderStatus, lineId?: string) {
    if (busy || connection !== "online") return;
    setBusy(orderId);
    setFeedback("");
    try {
      const path = lineId ? `orders/${orderId}/items/${lineId}` : `orders/${orderId}`;
      await api(path, { token, method: "PATCH", body: { status } });
      refresh();
    } catch (error) {
      if (error instanceof ApiError && error.code === "UNAUTHENTICATED") onExpired();
      else setFeedback(describe(error));
    } finally {
      setBusy("");
    }
  }

  const time = new Intl.DateTimeFormat(locale, { timeZone: branch.timeZone, hour: "numeric", minute: "2-digit" });
  const orders = [...snapshot?.active ?? [], ...snapshot?.served ?? []];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-3xl font-bold sm:text-4xl">{tr("شاشة المطبخ")}</h1>
          <div className="mt-2"><Connection state={connection} /></div>
        </div>
        <button className="secondary" aria-pressed={soundEnabled} onClick={() => void toggleSound()}>
          {soundEnabled ? tr("كتم التنبيه") : tr("تفعيل التنبيه الصوتي")}
        </button>
      </div>
      {error && <p className="notice" role="alert">{error} <button className="underline" onClick={refresh}>{tr("إعادة التحميل")}</button></p>}
      {feedback && <p className="notice" role="status">{feedback}</p>}
      {!orders.length && <div className="panel py-12 text-center text-muted">{snapshot ? tr("لا توجد طلبات نشطة.") : tr("جارٍ تحميل الطلبات…")}</div>}
      <section aria-label={tr("طلبات المطبخ")} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {orders.map(order => (
          <article key={order.id} className="panel flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h2 className="text-lg font-bold">{tr("طلب")} <bdi>{order.id.slice(0, 8).toUpperCase()}</bdi></h2>
                <p className="mt-1 text-sm text-muted">{tr("وقت الإرسال للمطبخ")} {time.format(new Date(order.releaseAt))}</p>
                {order.preparationEtaAt && <p className="mt-1 text-sm">{tr("وقت الجاهزية المتوقع")} {time.format(new Date(order.preparationEtaAt))}</p>}
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${statuses[order.status].colors}`}>{tr(statuses[order.status].label)}</span>
            </div>
            <ul className="divide-y divide-line border-y border-line">
              {order.items.map(item => (
                <li key={item.lineId} className="flex items-center justify-between gap-2 py-3">
                  <OrderLine item={item} />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <span className="text-xs text-muted">{tr(statuses[item.status].label)}</span>
                    {(order.status === "placed" || order.status === "preparing") && item.status !== "ready" &&
                      <button className="secondary" disabled={!!busy || connection !== "online"}
                        onClick={() => void advance(order.id, item.status === "placed" ? "preparing" : "ready", item.lineId)}>
                        {lineLanguage === "en" ? (item.status === "placed" ? "Start item" : "Mark ready") : item.status === "placed" ? "بدء تحضير الصنف" : "الصنف جاهز"}
                      </button>}
                  </div>
                </li>
              ))}
            </ul>
            {order.status === "ready" && session.principal.role === "manager" &&
              <button className="action mt-auto" disabled={!!busy || connection !== "online"} onClick={() => void advance(order.id, "served")}>
                {tr("تسجيل التقديم")}
              </button>}
          </article>
        ))}
      </section>
    </div>
  );
}

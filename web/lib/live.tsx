"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, describe, type Session } from "./api";
import { useLabels } from "../lib/labels";

export function useLive<T>(
  session: Session,
  topics: string[],
  load: (signal: AbortSignal) => Promise<T>,
  onExpired: () => void,
) {
  const [snapshot, setSnapshot] = useState<T>();
  const [connection, setConnection] = useState<"connecting" | "online" | "offline">("connecting");
  const [error, setError] = useState("");
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | undefined;
    let reconnect: ReturnType<typeof setTimeout>;
    let handshake: ReturnType<typeof setTimeout>;
    let attempts = 0;
    let pending = false;
    let dirty = false;
    let subscribed = false;
    let request: AbortController | undefined;

    async function invalidate() {
      if (!subscribed || stopped) return;
      dirty = true;
      if (pending) return;
      pending = true;
      try {
        while (dirty && subscribed && !stopped) {
          dirty = false;
          const current = new AbortController();
          request = current;
          try {
            const data = await load(current.signal);
            if (!stopped && !current.signal.aborted) {
              setConnection("online");
              setSnapshot(data);
              setError("");
            }
          } catch (error) {
            if (stopped || current.signal.aborted) continue;
            if (error instanceof ApiError && error.code === "UNAUTHENTICATED") {
              onExpired();
              return;
            }
            if (session.refreshToken) setConnection("offline");
            setError(describe(error));
          }
        }
      } finally {
        pending = false;
      }
    }

    function connect() {
      if (stopped) return;
      setConnection("connecting");
      const address = new URL("/live", window.location.href);
      address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
      const current = new WebSocket(address, "dinehub.v1");
      socket = current;
      const authId = crypto.randomUUID();
      const outstanding = new Map<string, string>();
      handshake = setTimeout(() => current.close(), 12_000);
      current.onopen = () => {
        current.send(JSON.stringify({ type: "authenticate", id: authId, sessionToken: session.sessionToken }));
      };
      current.onmessage = ({ data }) => {
        if (stopped || socket !== current || typeof data !== "string") return;
        let frame;
        try { frame = JSON.parse(data); } catch { return; }
        if (!frame || typeof frame !== "object") return;
        if (frame.type === "authenticated" && frame.id === authId) {
          for (const topic of topics) {
            const id = crypto.randomUUID();
            outstanding.set(id, topic);
            current.send(JSON.stringify({ type: "subscribe", id, topic }));
          }
        } else if (frame.type === "subscribed" && outstanding.get(frame.id) === frame.topic) {
          outstanding.delete(frame.id);
          if (outstanding.size === 0) {
            clearTimeout(handshake);
            subscribed = true;
            attempts = 0;
            setConnection("online");
            void invalidate();
          }
        } else if (frame.type === "changed" && topics.includes(frame.topic)) {
          void invalidate();
        } else if (frame.type === "error") {
          if (frame.code === "UNAUTHENTICATED" || frame.code === "FORBIDDEN") {
            clearTimeout(handshake);
            onExpired();
          } else {
            setError(describe(new ApiError(frame.code)));
            current.close();
          }
        }
      };
      current.onclose = ({ code }) => {
        if (stopped || socket !== current) return;
        clearTimeout(handshake);
        subscribed = false;
        request?.abort();
        setConnection("offline");
        if (code === 4401) {
          onExpired();
          return;
        }
        const delay = code === 4408 ? 60_000 : Math.min(30_000, 1_000 * 2 ** Math.min(attempts++, 5));
        reconnect = setTimeout(connect, delay);
      };
    }

    refreshRef.current = () => void invalidate();
    // The Next websocket rewrite has no /r/{slug} routing context.
    const polling = !!session.refreshToken || location.pathname.startsWith("/r/");
    if (polling) {
      subscribed = true;
      void invalidate();
    } else connect();
    const poll = polling ? setInterval(invalidate, 8000) : undefined;
    return () => {
      clearInterval(poll);
      stopped = true;
      clearTimeout(reconnect);
      clearTimeout(handshake);
      request?.abort();
      socket?.close();
    };
  }, [session, topics, load, onExpired]);

  return { snapshot, connection, error, refresh };
}

export function Connection({ state }: { state: "connecting" | "online" | "offline" }) {
  const {tr,locale,language}=useLabels();
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm font-medium text-muted">
      <span aria-hidden="true" className={`size-2 rounded-full ${state === "online" ? "bg-emerald-500" : "bg-amber-500"}`} />
      {{ connecting: tr("جارٍ الاتصال"), online: tr("تحديث مباشر"), offline: tr("انقطع الاتصال · جارٍ إعادة المحاولة") }[state]}
    </span>
  );
}

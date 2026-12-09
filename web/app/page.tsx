"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type Branch, type Session } from "../lib/api";
import { Kitchen } from "./kitchen";
import { Login } from "./login";
import { Reception } from "./reception";

const roleLabels = { manager: "المالك / المدير", reception: "الاستقبال", kitchen: "المطبخ" };

export default function Home() {
  const [auth, setAuth] = useState<{ session: Session; branch: Branch }>();
  const [view, setView] = useState<"reception" | "kitchen">("reception");
  const [notice, setNotice] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const expire = useCallback(() => {
    setAuth(undefined);
    setNotice("انتهت الجلسة أو تغيّرت صلاحياتها. سجّل الدخول من جديد.");
  }, []);

  useEffect(() => {
    if (!auth) return;
    const timer = setTimeout(expire, Math.max(0, Date.parse(auth.session.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [auth, expire]);

  if (!auth) {
    return <Login notice={notice} onLogin={(session, branch) => {
      setView(session.principal.role === "kitchen" ? "kitchen" : "reception");
      setNotice("");
      setAuth({ session, branch });
    }} />;
  }

  const { session, branch } = auth;
  const role = session.principal.role;
  async function logout() {
    setLoggingOut(true);
    try {
      await api("sessions/current", { token: session.sessionToken, method: "DELETE" });
      setNotice("");
    } catch {
      setNotice("تم تسجيل الخروج من الشاشة. تعذّر تأكيد إغلاق الجلسة عبر الخدمة.");
    } finally {
      setAuth(undefined);
      setLoggingOut(false);
    }
  }

  return (
    <>
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-5 py-4 sm:px-8">
          <div className="me-auto">
            <p className="text-lg font-bold text-brand">داين هب</p>
            <p className="text-xs text-muted"><bdi>{branch.name}</bdi> · {roleLabels[role]}</p>
          </div>
          {role === "manager" && (
            <nav aria-label="أقسام المطعم" className="flex gap-2">
              <button className={view === "reception" ? "action" : "secondary"} aria-current={view === "reception" ? "page" : undefined} onClick={() => setView("reception")}>الاستقبال</button>
              <button className={view === "kitchen" ? "action" : "secondary"} aria-current={view === "kitchen" ? "page" : undefined} onClick={() => setView("kitchen")}>المطبخ</button>
            </nav>
          )}
          <button className="secondary" onClick={() => void logout()} disabled={loggingOut}>تسجيل الخروج</button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
        {role === "kitchen" || (role === "manager" && view === "kitchen")
          ? <Kitchen session={session} branch={branch} onExpired={expire} />
          : <Reception session={session} branch={branch} onExpired={expire} />}
      </main>
    </>
  );
}

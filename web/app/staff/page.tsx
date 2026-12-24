"use client";

import { BrandLogo } from "../BrandLogo";

import { useRef, useCallback, useEffect, useState } from "react";
import { logout as signOut, rotate } from "../../lib/password";
import { type Branch, type Session } from "../../lib/api";
import { useTenantTheme } from "../../lib/theme";
import { Operations } from "../operations";
import { Dashboard } from "../dashboard";
import { Kitchen } from "../kitchen";
import { Login } from "../login";
import { Reception } from "../reception";

const roleLabels = { owner:"المالك", manager: "المالك / المدير", reception: "الاستقبال", kitchen: "المطبخ" };

export default function Home() {
  const { language:lang,toggleLanguage }=useTenantTheme();
  const [auth, setAuth] = useState<{ session: Session; branch: Branch }>();
  const [view, setView] = useState<"reception" | "kitchen" | "dashboard">("reception");
  const [notice, setNotice] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const { tenant, theme, language } = useTenantTheme();
  const expire = useCallback(() => {
    setAuth(undefined);
    setNotice("انتهت الجلسة أو تغيّرت صلاحياتها. سجّل الدخول من جديد.");
  }, []);

  useEffect(() => {
    if (!auth || loggingOut) return;
    const { session } = auth;
    const timer = setTimeout(async () => {
      if (!session.refreshToken) return expire();
      try {
        rotation.current = rotate(session);
        const next = await rotation.current;
        setAuth(current => current === auth ? {...current, session:next} : current);
      } catch { expire(); }
      finally { rotation.current = undefined; }
    }, Math.max(0, Date.parse(session.expiresAt) - Date.now() - (session.refreshToken ? 60000 : 0)));
    return () => clearTimeout(timer);
  }, [auth, expire, loggingOut]);
  const rotation = useRef<Promise<Session> | undefined>(undefined);

  if (!auth) {
    return <div className="staff" lang={language} dir={language==="ar"?"rtl":"ltr"}><Login notice={notice} onLogin={(session, branch) => {
      setView(session.principal.role === "kitchen" ? "kitchen" : session.principal.role === "manager" ? "dashboard" : "reception");
      setNotice("");
      setAuth({ session, branch });
    }} /></div>;
  }

  const { session, branch } = auth;
  const role = session.principal.role;
  async function logout() {
    setLoggingOut(true);
    try {
      await signOut(await (rotation.current ?? session));
      setNotice("");
    } catch {
      setNotice("تم تسجيل الخروج من الشاشة. تعذّر تأكيد إغلاق الجلسة عبر الخدمة.");
    } finally {
      setAuth(undefined);
      setLoggingOut(false);
    }
  }

  const en=lang==="en";
  return (
    <div className="staff" lang={lang} dir={en?"ltr":"rtl"}>
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-5 py-4 sm:px-8">
          <div className="me-auto flex items-center gap-3">
            {<BrandLogo slug={tenant.slug} url={theme.logoUrl} className="size-9 object-contain" />}
            <div>
              <p className="text-lg font-bold brand">{tenant.name}</p>
              <p className="text-xs text-muted"><bdi>{branch.name}</bdi> · {en?role:roleLabels[role]}</p>
            </div>
          </div>
          <button className="secondary" onClick={toggleLanguage}>{en?"العربية":"English"}</button>
          <button className="secondary" onClick={() => void logout()} disabled={loggingOut}>{en?"Sign out":"تسجيل الخروج"}</button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
        <Operations session={session} branch={branch} onExpired={expire}>

        {role === "kitchen" || (role === "manager" && view === "kitchen")
          ? <Kitchen session={session} branch={branch} onExpired={expire} />
          : role === "owner"
            ? (session.principal.branchId ? <Dashboard session={session} branch={branch} onExpired={expire} /> : <p>{branch.name} · {branch.timeZone}</p>)
          : role === "manager" && view === "dashboard"
            ? <Dashboard session={session} branch={branch} onExpired={expire} />
            : <Reception session={session} branch={branch} onExpired={expire} />}
        </Operations>
      </main>
    </div>
  );
}

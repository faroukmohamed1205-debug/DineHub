"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BrandLogo } from "./BrandLogo";
import { all, api, describe, type Branch, type Restaurant, type Session } from "../lib/api";
import { useTenantTheme } from "../lib/theme";

import { passwordLogin } from "../lib/password";

const demo = process.env.NEXT_PUBLIC_DEV_AUTH === "1";

type Venue = { restaurantId: string; slug: string; name: { ar: string; en: string } };

async function demoDirectory(signal: AbortSignal) {
  const venues = new Map<string, Venue>();
  for (let page = 1; ; page++) {
    const response = await fetch("/api/dinehub/directory/restaurants?pageSize=100&page=" + page, { signal });
    if (!response.ok) break; // Single-tenant demo without the directory.
    const { items, total }: {items: Venue[]; total: number} = await response.json();
    for (const row of items) {
      if (/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(row.slug)) venues.set(row.slug, row);
    }
    if (!items.length || page * 100 >= total) break;
  }
  return Array.from(venues.values());
}

export function Login({ onLogin, notice }: { onLogin: (session: Session, branch: Branch) => void; notice: string }) {
  const [password, mode] = useState(!demo);
  const { tenant, theme, language, toggleLanguage } = useTenantTheme();
  const en = language === "en";
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  useEffect(() => {
    if (!demo || password) return;
    const controller = new AbortController();
    demoDirectory(controller.signal).then(rows => {
      if (!controller.signal.aborted) setVenues(rows);
    }).catch(() => { if (!controller.signal.aborted) setVenues([]); });
    return () => controller.abort();
  }, [retry, password]);

  const [restaurant, setRestaurant] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (password) return;
    const controller = new AbortController();
    all<Restaurant>("restaurants", undefined, controller.signal).then(rows => {
      setRestaurants(rows);
      setRestaurant(previous => previous || rows[0]?.id || "");
      setCatalogError(rows.length ? "" : "لا توجد مطاعم متاحة.");
    }).catch(error => {
      if (!controller.signal.aborted) setCatalogError(describe(error));
    });
    return () => controller.abort();
  }, [retry,password]);

  useEffect(() => {
    if (!restaurant) return;
    if (password) return;
    const controller = new AbortController();
    all<Branch>(`restaurants/${restaurant}/branches`, undefined, controller.signal).then(rows => {
      setBranches(rows);
      setBranchId(rows[0]?.id ?? "");
      setCatalogError(rows.length ? "" : "لا توجد فروع لهذا المطعم.");
    }).catch(error => {
      if (!controller.signal.aborted) setCatalogError(describe(error));
    });
    return () => controller.abort();
  }, [restaurant, retry,password]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const branch = branches.find(row => row.id === branchId);
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (password) {
        const result = await passwordLogin(form);
        onLogin(result.session, result.branch);
        return;
      }
      if (!branch) return;
      const session = await api<Session>(demo ? "dev/sessions" : "sessions", {
        method: "POST",
        body: demo ? { branchId, role: form.get("role") } : { branchId, identityToken: String(form.get("identity")).trim() },
      });
      if (session.principal.type !== "staff" || session.principal.branchId !== branch.id ||
          !["manager", "reception", "kitchen"].includes(session.principal.role)) {
        setError("يلزم استخدام حساب موظف مخوّل لهذا الفرع.");
        return;
      }
      onLogin(session, branch);
    } catch (error) {
      setError(en?"Sign-in failed. Check your credentials and restaurant.":describe(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl items-center px-5 py-10">
      <div className="grid w-full overflow-hidden border border-line bg-panel shadow-lg md:grid-cols-2" style={{ borderRadius: "var(--dh-radius)" }}>
        <section
          className="flex flex-col justify-between gap-12 p-9 md:p-12"
          style={{ backgroundColor: "var(--dh-primary)", color: "var(--dh-on-primary, var(--dh-surface))" }}
        >
          <div className="flex items-center gap-3 text-lg font-bold">
            <BrandLogo slug={tenant.slug} url={theme.logoUrl} className="size-10 object-contain" />
            <span>{tenant.name}</span>
          </div>
          <div>
            <p className="mb-4 text-sm font-bold" style={{ color: "var(--dh-accent)" }}>{en?"Restaurant operations":"تشغيل المطعم"}</p>
            <h1 className="text-4xl font-bold leading-tight">{en?"Reception and kitchen":"الاستقبال والمطبخ"}</h1>
            <p className="mt-5 max-w-xs leading-loose opacity-85">{en?"Follow bookings, tables and kitchen tickets in one place.":"تابع الحجوزات والطاولات وطلبات المطبخ لحظة بلحظة."}</p>
          </div>
        </section>
        <form onSubmit={login} className="space-y-5 p-8 md:p-12">
          <h2 className="text-2xl font-bold">{en?"Staff sign-in":"دخول الموظفين"}</h2>
          {notice && <p role="status" className="notice">{notice}</p>}
          <div className="flex gap-4 text-sm underline">
            <button type="button" disabled={busy} onClick={()=>mode(!password)}>{password ? (demo?"دخول العرض":"رمز الهوية · Identity") : "البريد · Email"}</button>
            <button type="button" onClick={toggleLanguage}>{language==="en"?"العربية":"English"}</button>
          </div>
          {!password && catalogError && <div className="notice" role="status">{catalogError} <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>إعادة المحاولة</button></div>}
          {error && <p role="alert" className="notice">{error}</p>}
          {password ? <>
            <label className="block">{language==="en"?"Email":"البريد الإلكتروني"}<input name="email" dir="ltr" className="field mt-2" type="email" required autoComplete="username" /></label>
            <label className="block">{language==="en"?"Password":"كلمة المرور"}<input name="password" dir="ltr" className="field mt-2" type="password" required maxLength={256} autoComplete="current-password" /></label>
          </> : <>
          <label className="block space-y-2 text-sm font-bold">{en?"Restaurant":"المطعم"}
            <select className="field mt-2" value={restaurant} disabled={busy || !restaurants.length} onChange={event => {
              const venue = venues.find(row => event.target.value === "venue:" + row.slug);
              if (venue) {
                window.location.assign("/r/" + venue.slug + "/staff");
                return;
              }
              setBranches([]);
              setBranchId("");
              setRestaurant(event.target.value);
            }}>
              {!restaurants.length && <option value="">اختيار المطعم</option>}
              {restaurants.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              {venues.filter(v => v.slug !== tenant.slug && !restaurants.some(r => r.id === v.restaurantId))
                .map(v => <option key={v.slug} value={"venue:" + v.slug}>{en ? v.name.en : v.name.ar}</option>)}
            </select>
          </label>
          <label className="block space-y-2 text-sm font-bold">{en?"Branch":"الفرع"}
            <select className="field mt-2" value={branchId} disabled={busy || !branches.length} onChange={event => setBranchId(event.target.value)}>
              {!branches.length && <option value="">اختيار الفرع</option>}
              {branches.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
          {demo ? <label className="block space-y-2 text-sm font-bold">حساب العرض المحلي
            <select className="field mt-2" name="role" disabled={busy}>
              <option value="manager">المدير</option>
              <option value="reception">الاستقبال</option>
              <option value="kitchen">المطبخ</option>
            </select>
          </label> : <>
          <label className="block space-y-2 text-sm font-bold">{en?"Staff identity token":"رمز هوية الموظف"}
            <input className="field mt-2" name="identity" type="password" dir="ltr" autoComplete="off" spellCheck={false} required disabled={busy} />
          </label>
          <p className="text-sm text-muted">{en?"Use a token issued by your restaurant’s identity provider.":"استخدم الرمز الصادر من مزوّد الهوية المعتمد لمطعمك."}</p>
          </>}
          </>}
          <button className="action w-full" disabled={(!password && !branchId) || busy}>{busy ? "…" : en?"Sign in":"تسجيل الدخول"}</button>
        </form>
      </div>
    </main>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { all, money, type Branch, type Restaurant } from "../lib/api";
import { useTenantTheme } from "../lib/theme";

type MenuItem = {
  id: string;
  name: string;
  description?: string | null;
  pricePiastres: number;
  imageUrl?: string | null;
  taglineAr?: string | null;
  taglineEn?: string | null;
  storyAr?: string | null;
  storyEn?: string | null;
};

async function loadMenu(signal: AbortSignal) {
  const restaurants = await all<Restaurant>("restaurants", undefined, signal);
  for (const restaurant of restaurants) {
    const branches = await all<Branch>(`restaurants/${restaurant.id}/branches`, undefined, signal);
    if (branches.length) return all<MenuItem>(`branches/${branches[0].id}/menu`, undefined, signal);
  }
  return [];
}

export default function GuestMenu() {
  const { tenant, theme, ready, error: themeError, language, dark, preferencesReady, toggleLanguage, toggleMode } = useTenantTheme();
  const en = language === "en";
  const [items, setItems] = useState<MenuItem[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadMenu(controller.signal).then(menu => {
      if (!controller.signal.aborted) setItems(menu);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [ready, attempt]);

  return (
    <>
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-5 py-4 sm:px-8">
          <div className="me-auto flex items-center gap-3">
            {ready && theme.logoUrl && <img onError={event => { event.currentTarget.style.display = "none"; }} src={theme.logoUrl} alt="" className="size-12 object-contain" />}
            {ready && <h1 className="text-xl font-bold"><bdi>{tenant.name}</bdi></h1>}
          </div>
          <button className="secondary" onClick={toggleLanguage} disabled={!preferencesReady}>
            <span lang={en ? "ar" : "en"}>{en ? "العربية" : "English"}</span>
          </button>
          <button className="secondary" onClick={toggleMode} disabled={!preferencesReady} aria-pressed={dark}>
            {en ? "Dark mode" : "الوضع الداكن"}
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8">
        <h2 className="mb-5 text-2xl font-bold">{en ? "Menu" : "المنيو"}</h2>
        {themeError ? <p role="alert" className="notice">{en ? "Could not load the restaurant." : "تعذّر تحميل بيانات المطعم."}</p>
          : error ? (
            <div role="alert" className="notice">
              <p>{en ? "Could not load the menu." : "تعذّر تحميل المنيو."}</p>
              <button className="secondary mt-2" onClick={() => { setError(false); setAttempt(value => value + 1); }}>
                {en ? "Try again" : "جرّب تاني"}
              </button>
            </div>
          ) : !items ? <p role="status">{en ? "Loading…" : "جاري التحميل…"}</p>
            : items.length === 0 ? <p>{en ? "No menu items available." : "مفيش أصناف متاحة دلوقتي."}</p>
              : <ul className="grid gap-4 sm:grid-cols-2">
                {items.map(item => {
                  const tagline = en ? item.taglineEn : item.taglineAr;
                  const story = (en ? item.storyEn : item.storyAr) || item.description;
                  return <li className="panel space-y-2" key={item.id}>
                    {item.imageUrl && <img onError={event => { event.currentTarget.style.display = "none"; }} src={item.imageUrl} alt="" loading="lazy" className="menu-photo aspect-video w-full object-cover" />}
                    <h3 className="text-lg font-bold"><bdi>{item.name}</bdi></h3>
                    {tagline && <p className="font-semibold">{tagline}</p>}
                    {story && <p className="text-muted">{story}</p>}
                    <p><bdi>{money(item.pricePiastres, language)}</bdi></p>
                  </li>;
                })}
              </ul>}
      </main>
      <footer className="mx-auto max-w-5xl px-5 pb-6 sm:px-8">
        <Link href="/staff" className="text-muted underline">{en ? "Staff sign-in" : "دخول فريق العمل"}</Link>
      </footer>
    </>
  );
}

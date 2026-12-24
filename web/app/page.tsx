"use client";

import { BrandLogo } from "./BrandLogo";

import { dishImage, illustration } from "../lib/dish-image";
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

function DishPhoto({item,en}: {item: MenuItem; en: boolean}) {
  const photo = dishImage(item.name, item.imageUrl);
  const [failed, fail] = useState<string[]>([]);
  const uri = [photo.uri, item.imageUrl].find(path => path && !failed.includes(path));
  const [loaded, show] = useState("");
  const visible = !!uri && loaded === uri;
  return <div className="relative overflow-hidden rounded-xl">
    <img src={illustration(item.name)} alt="" width={460} height={250}
      className="menu-photo block h-auto w-full" />
    {uri && <img key={uri} src={uri} alt={item.name} loading="lazy" referrerPolicy="no-referrer"
      className="absolute inset-0 size-full object-cover" style={{opacity:visible ? 1 : 0}}
      onLoad={() => show(uri)} onError={() => fail(old => [...old, uri])} />}
    {(!visible || (photo.sample && uri === photo.uri)) && <span className="absolute bottom-3 end-3 rounded-full bg-black/75 px-3 py-1 text-xs text-white">
      {en ? "Illustrative photo" : "صورة توضيحية"}</span>}
  </div>;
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
            {ready && <BrandLogo slug={tenant.slug} url={theme.logoUrl} className="size-12 object-contain" />}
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
                    <DishPhoto item={item} en={en} />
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

"use client";

import { useState } from "react";

const marks = new Set(["golden-jewel", "nile-table", "cedar-grill", "canal-cafe"]);

export function BrandLogo({slug, url, className}: {slug: string; url: string | null; className: string}) {
  const [broken, mark] = useState<string[]>([]);
  const local = marks.has(slug) ? "/brands/" + slug + ".svg" : null;
  const logo = slug === "golden-jewel" && url?.endsWith("/assets/golden-jewel.svg") ? local : url;
  const src = [logo, local].find(s => s && !s.startsWith("https://demo.invalid/") && !broken.includes(s));
  return src ? <img key={src} src={src} alt="" className={className} onError={() => mark(old => [...old, src])} />
    : <span aria-hidden="true" className="font-bold">{slug.slice(0, 1).toUpperCase()}</span>;
}

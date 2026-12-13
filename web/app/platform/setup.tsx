import { useTenantTheme } from "../../lib/theme";
export type Data = {
  [key: string]: string | number | Data | Array<Data | null> | null | undefined;
};
export function useText() {
  const { language } = useTenantTheme();
  return (ar: string, en: string) => (language === "ar" ? ar : en);
}
type Field = [string, string, string, string?, number?, number?];
const pair = (key: string, ar: string, en: string, tag = false): Field[] => [
  [key + ".ar", ar + " · عربي", en + " · عربي"],
  [key + ".en", ar + " · English", en + " · English"],
  ...(tag
    ? [[key + ".slug", ar + " · رمز", en + " · Slug", "tag"] as Field]
    : []),
];
export const profile: Field[] = [
  ...pair("profile.name", "الاسم", "Name"),
  ...pair("profile.description", "الوصف", "Description"),
  ...pair("profile.city", "المدينة", "City"),
  ...pair("profile.area", "المنطقة", "Area", true),
  ...pair("profile.cuisine", "المطبخ", "Cuisine", true),
  ["profile.logoUrl", "رابط الشعار", "Logo URL", "url"],
  ["profile.coverUrl", "رابط الغلاف", "Cover URL", "url"],
  ["profile.priceRange", "فئة الأسعار", "Price band", "number", 1, 4],
  ["profile.coordinates.latitude", "خط العرض", "Latitude", "number", -90, 90],
  [
    "profile.coordinates.longitude",
    "خط الطول",
    "Longitude",
    "number",
    -180,
    180,
  ],
];
const contact: Field[] = [
  ["address", "العنوان", "Address"],
  ["contact", "التواصل", "Contact"],
  ["ownerEmail", "بريد المالك", "Owner email", "email"],
  ["managerEmail", "بريد المدير", "Manager email", "email"],
  ["defaultLanguage", "اللغة", "Default language", "ar|en"],
  ["branchName", "اسم الفرع", "Branch name"],
  ["branchAddress", "عنوان الفرع", "Branch address"],
  ["timeZone", "المنطقة الزمنية", "IANA time zone"],
];
const rules: Field[] = [
  [
    "durationMinutes",
    "مدة الحجز بالدقائق",
    "Booking duration (minutes)",
    "number",
    15,
    480,
  ],
  ["capacity", "السعة", "Capacity", "number", 1, 100000],
  [
    "cancellationNoticeMinutes",
    "مهلة الإلغاء بالدقائق",
    "Cancellation notice (minutes)",
    "number",
    0,
    525600,
  ],
];
const payment: Field[] = [
  [
    "payment.method",
    "وسيلة الدفع",
    "Method",
    "instapay|vodafone_cash|etisalat_cash|orange_cash",
  ],
  ["payment.accountLabel", "اسم الحساب", "Account label"],
  ["payment.destination", "وجهة التحويل", "Destination"],
  ["payment.qrImageUrl", "رابط رمز الدفع", "QR image URL", "url"],
];
const amount: Field = [
  "depositPiastres",
  "العربون بالقروش",
  "Deposit in EGP piastres",
  "number",
  0,
];
const arrays: Record<string, Field[]> = {
  tables: [
    ["label", "الطاولة", "Table label"],
    ["capacity", "المقاعد", "Seats", "number", 1, 32767],
    ["mood", "المنطقة", "Zone", "quiet|family|friends|window|study"],
  ],
  menu: [
    ["nameAr", "اسم الصنف بالعربية", "Arabic dish name"],
    ["name", "اسم الصنف بالإنجليزية", "English dish name"],
    ["pricePiastres", "السعر بالقروش", "Price in EGP piastres", "number", 0],
  ],
  closures: [
    ["startAt", "بداية الإغلاق · RFC3339", "Start · RFC3339"],
    ["endAt", "نهاية الإغلاق · RFC3339", "End · RFC3339"],
  ],
};
const days = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const arDays = [
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
  "الأحد",
];
export function steps(t: ReturnType<typeof useText>) {
  return [
    t("الملف", "Profile"),
    t("الفرع", "Branch"),
    t("الخدمة", "Schedule"),
    t("الطاولات", "Tables"),
    t("القائمة", "Menu"),
    t("العربون", "Deposit"),
    t("المراجعة", "Review"),
  ];
}
export function read(data: Data, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (v, k) => (v && typeof v === "object" ? (v as Data)[k] : undefined),
      data,
    );
}
export function update(data: Data, path: string, value: unknown) {
  const copy = structuredClone(data);
  let node = copy;
  const keys = path.split(".");
  for (const key of keys.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== "object") node[key] = {};
    node = node[key] as Data;
  }
  node[keys.at(-1)!] = value as Data[string];
  if (path === "depositPiastres" && value === 0) copy.payment = null;
  const coords = read(copy, "profile.coordinates") as Data | undefined;
  if (coords && coords.latitude == null && coords.longitude == null)
    (copy.profile as Data).coordinates = null;
  return copy;
}
type Props = { data: Data; change?: (next: Data) => void };
export function Fields({
  data,
  change,
  fields,
  prefix = "",
}: Props & { fields: Field[]; prefix?: string }) {
  const t = useText();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map(([key, ar, en, type = "text", min, max]) => {
        const path = prefix + key,
          value = read(data, path),
          title = t(ar, en);
        const control = {
          className: "field",
          name: path,
          value: String(value ?? ""),
          onChange: (
            e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
          ) => {
            const v = e.target.value;
            change?.(
              update(
                data,
                path,
                type === "number" ? (v === "" ? null : Number(v)) : v,
              ),
            );
          },
        };
        if (!change)
          return (
            <div className="min-w-0 border-b border-line pb-2" key={key}>
              <p className="text-xs text-muted">{title}</p>
              <bdi className="wrap-anywhere">{String(value ?? "—")}</bdi>
            </div>
          );
        return (
          <label key={key} className="grid min-w-0 gap-1 text-sm font-semibold">
            {title}
            {type.includes("|") ? (
              <select {...control}>
                <option value="">—</option>
                {type.split("|").map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            ) : (
              <input
                {...control}
                dir="auto"
                type={type === "tag" ? "text" : type}
                min={min}
                max={
                  max ??
                  (type === "number" ? Number.MAX_SAFE_INTEGER : undefined)
                }
                step={key.includes("coordinates") ? "any" : undefined}
                pattern={
                  type === "tag"
                    ? "[a-z0-9][a-z0-9\\-]{0,63}"
                    : type === "url"
                      ? "https://.+"
                      : undefined
                }
              />
            )}
          </label>
        );
      })}
    </div>
  );
}
function List({ name, data, change }: Props & { name: string }) {
  const rows = (Array.isArray(data[name]) ? data[name] : []) as Data[];
  const t = useText();
  return (
    <div className="space-y-4">
      {!rows.length && (
        <p className="text-muted">{t("لا توجد بيانات", "No entries")}</p>
      )}
      {rows.map((row, i) => (
        <div className="space-y-3 rounded-xl border border-line p-4" key={i}>
          <Fields
            fields={arrays[name]}
            data={data}
            prefix={name + "." + i + "."}
            change={change}
          />
          {change && (
            <button
              type="button"
              className="underline"
              onClick={() =>
                change({ ...data, [name]: rows.filter((_, j) => i !== j) })
              }
            >
              {t("إزالة", "Remove")}
            </button>
          )}
        </div>
      ))}
      {change && (
        <button
          type="button"
          className="secondary"
          onClick={() => change({ ...data, [name]: [...rows, {}] })}
        >
          {t("إضافة", "Add entry")}
        </button>
      )}
    </div>
  );
}
function Schedule({ data, change }: Props) {
  const t = useText();
  const value = read(data, "serviceHours.days");
  const week = (
    Array.isArray(value) ? value : Array(7).fill(null)
  ) as (Data | null)[];
  return (
    <div className="space-y-4">
      <Fields fields={rules} data={data} change={change} />
      <p className="text-sm text-muted">
        {t("بالتوقيت المحلي للفرع", "Branch local time")}
      </p>
      {days.map((day, i) => (
        <div
          key={day}
          className="grid grid-cols-[8rem_1fr] items-center gap-2 border-t border-line pt-2"
        >
          <label>
            {change && (
              <input
                type="checkbox"
                checked={!!week[i]}
                onChange={(e) =>
                  change({
                    ...data,
                    serviceHours: {
                      days: days.map((_, j) =>
                        i === j
                          ? e.target.checked
                            ? {}
                            : null
                          : (week[j] ?? null),
                      ),
                    },
                  })
                }
              />
            )}{" "}
            {t(arDays[i], day)}
          </label>
          {week[i] ? (
            <Fields
              data={data}
              change={change}
              prefix={"serviceHours.days." + i + "."}
              fields={[
                ["opensAt", "يفتح", "Open", "time"],
                ["closesAt", "يغلق", "Close", "time"],
              ]}
            />
          ) : (
            t("مغلق", "Closed")
          )}
        </div>
      ))}
      <h3 className="font-bold">{t("إغلاقات مؤقتة", "Temporary closures")}</h3>
      <List name="closures" data={data} change={change} />
    </div>
  );
}
export function Setup({ step, data, change }: Props & { step: number }) {
  const t = useText(),
    titles = steps(t);
  const part = (index: number) => {
    switch (index) {
      case 0:
        return <Fields fields={profile} data={data} change={change} />;
      case 1:
        return <Fields fields={contact} data={data} change={change} />;
      case 2:
        return <Schedule data={data} change={change} />;
      case 3:
      case 4:
        return (
          <List
            name={index === 3 ? "tables" : "menu"}
            data={data}
            change={change}
          />
        );
      default:
        return (
          <div className="space-y-4">
            <Fields fields={[amount]} data={data} change={change} />
            {(Number(data.depositPiastres) > 0 || !!data.payment) && (
              <Fields fields={payment} data={data} change={change} />
            )}
            <p className="text-sm text-muted">
              {t(
                "المراجعة إدارية فقط ولا تعني التحقق البنكي.",
                "Operator review only. No bank verification.",
              )}
            </p>
          </div>
        );
    }
  };
  if (step === 6)
    return (
      <div className="space-y-6">
        {titles.slice(0, 6).map((title, i) => (
          <section className="space-y-4" key={i}>
            <h3 className="text-lg font-bold brand">{title}</h3>
            {part(i)}
          </section>
        ))}
      </div>
    );
  return part(step);
}

// Allow incomplete saves. Point reviewers back to the relevant step before submit.
export function incomplete(data: Data): number | null {
  const missing = (object: Data, fields: Field[]) =>
    fields.some(([key, , , kind, min, max]) => {
      const v = read(object, key);
      if (key === "defaultLanguage" && v === undefined) return false;
      if (key.includes("coordinates") && !read(object, "profile.coordinates"))
        return false;
      if (kind === "number")
        return (
          typeof v !== "number" ||
          v < (min ?? 0) ||
          v > (max ?? Number.MAX_SAFE_INTEGER) ||
          (!key.includes("coordinates") && !Number.isSafeInteger(v))
        );
      if (typeof v !== "string" || !v.trim()) return true;
      if (kind === "url") return !/^https:\/\/[^\s]+$/.test(v);
      if (kind === "email") return !/^[^@\s]+@[^@\s]+$/.test(v);
      if (kind === "tag") return !/^[a-z0-9][a-z0-9-]{0,63}$/.test(v);
      return false;
    });
  if (missing(data, profile)) return 0;
  if (
    missing(data, contact) ||
    String(data.ownerEmail).toLowerCase() ===
      String(data.managerEmail).toLowerCase()
  )
    return 1;
  const days = read(data, "serviceHours.days");
  if (
    missing(data, rules) ||
    !Array.isArray(days) ||
    days.length !== 7 ||
    !days.some(Boolean) ||
    days.some((d) => d && (!d.opensAt || !d.closesAt))
  )
    return 2;
  if (
    Array.isArray(data.closures) &&
    data.closures.some(
      (row) =>
        !row ||
        !(Date.parse(String(row.startAt)) < Date.parse(String(row.endAt))),
    )
  )
    return 2;
  const tables = data.tables;
  if (
    !Array.isArray(tables) ||
    !tables.length ||
    tables.some((r) => !r || missing(r, arrays.tables)) ||
    new Set(tables.map((r) => r?.label)).size !== tables.length ||
    tables.reduce((n, r) => n + Number(r?.capacity), 0) < Number(data.capacity)
  )
    return 3;
  if (
    !Array.isArray(data.menu) ||
    !data.menu.length ||
    data.menu.some((r) => !r || missing(r, arrays.menu))
  )
    return 4;
  if (
    missing(data, [amount]) ||
    ((Number(data.depositPiastres) > 0 || !!data.payment) &&
      missing(data, payment))
  )
    return 5;
  return null;
}

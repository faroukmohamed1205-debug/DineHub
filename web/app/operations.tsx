"use client";
import { useEffect, useState, type ReactNode, type FormEvent } from "react";
import {
  api,
  all,
  ApiError,
  money,
  type Branch,
  type ServiceHours,
  type Session,
} from "../lib/api";
import { useTenantTheme } from "../lib/theme";
import { Reception } from "./reception";
import { Kitchen } from "./kitchen";
import { Dashboard } from "./dashboard";
import { Catalogue } from "./catalogue";

type Location = Branch & { restaurantId: string; address: string };
type Config = Location & {
  revision: number;
  profile: Profile | null;
  published: boolean | null;
  accepting: boolean | null;
  pausedUntil: string | null;
  depositPiastres: number;
  serviceHours: ServiceHours;
};
type Pair = { en: string; ar: string; slug?: string };
type Profile = {
  name: Pair;
  city: Pair;
  area: Pair;
  cuisine: Pair;
  description: Pair;
  priceRange: number;
  logoUrl: string;
  coverUrl: string;
  coordinates?: { latitude: number; longitude: number } | null;
};
type Table = { id: string; label: string; mood: string; capacity: number };
type Staff = {
  id: string;
  role: string;
  email: string | null;
  enabled: boolean;
  branchId: string;
};
type Result = { id: string; token?: string; expiresAt?: string };
export type Save = (
  path: string,
  method: "POST" | "PUT" | "PATCH",
  body: object,
) => Promise<void>;
const root = "management/branches";
const sections = {
  overview: ["نظرة عامة", "Overview"],
  reservations: ["الحجوزات والإشغال", "Reservations & floor"],
  kitchen: ["المطبخ", "Kitchen"],
  branches: ["الفروع", "Branches"],
  menu: ["قائمة الطعام", "Menu"],
  categories: ["التصنيفات", "Categories"],
  tables: ["الطاولات", "Tables"],
  hours: ["مواعيد الخدمة", "Service hours"],
  pause: ["الإغلاق المؤقت", "Temporary closure"],
  staff: ["الموظفون", "Staff"],
  deposit: ["العربون", "Deposit"],
  settings: ["إعدادات المطعم", "Restaurant settings"],
  publication: ["النشر", "Publication"],
};
type Section = keyof typeof sections;
const weekdays = [
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
  "الأحد",
];
const week = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export function useText() {
  const { language } = useTenantTheme();
  return (ar: string, en: string) => (language === "ar" ? ar : en);
}
export function Field({
  title,
  name,
  value,
  type = "text",
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  optional = false,
  pattern,
  step,
}: {
  title: string;
  name: string;
  value?: string | number | null;
  type?: string;
  min?: number;
  max?: number;
  optional?: boolean;
  pattern?: string;
  step?: string;
}) {
  return (
    <label className="grid min-w-0 gap-2 text-sm font-semibold">
      {title}
      <input
        className="field"
        dir="auto"
        name={name}
        type={type}
        required={!optional}
        defaultValue={value ?? ""}
        min={type === "number" ? min : undefined}
        max={type === "number" ? max : undefined}
        step={step}
        pattern={pattern ?? (type === "text" ? ".*\\S.*" : undefined)}
      />
    </label>
  );
}
export function Select({
  title,
  name,
  value,
  options,
}: {
  title: string;
  name: string;
  value?: string;
  options: [string, string][];
}) {
  return (
    <label className="grid min-w-0 gap-2 text-sm font-semibold">
      {title}
      <select required className="field" name={name} defaultValue={value ?? ""}>
        <option value="" disabled>
          —
        </option>
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Edit({
  children,
  submit,
  title,
}: {
  children: ReactNode;
  submit: (data: FormData) => void;
  title?: string;
}) {
  const t = useText();
  return (
    <form
      className="panel space-y-5"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        submit(new FormData(e.currentTarget));
      }}
    >
      {title && <h2 className="text-lg font-bold">{title}</h2>}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
      <button className="action">{t("حفظ التغييرات", "Save changes")}</button>
    </form>
  );
}
export const str = (d: FormData, key: string) =>
  String(d.get(key) ?? "").trim();
export const num = (d: FormData, key: string) => Number(str(d, key));
function Hours({ schedule }: { schedule?: ServiceHours }) {
  const t = useText();
  return (
    <div className="col-span-full space-y-3">
      <p className="text-sm text-muted">
        {t(
          "التوقيت المحلي للفرع. تساوي الوقتين يعني ٢٤ ساعة.",
          "Branch local time. Equal times mean 24 hours.",
        )}
      </p>
      {weekdays.map((day, i) => (
        <Day
          key={day}
          day={t(day, week[i])}
          index={i}
          window={schedule?.days?.[i]}
        />
      ))}
    </div>
  );
}
function Day({
  day,
  index,
  window,
}: {
  day: string;
  index: number;
  window?: { opensAt: string; closesAt: string } | null;
}) {
  const [open, set] = useState(!!window);
  const t = useText();
  return (
    <div className="grid grid-cols-3 items-center gap-2 border-t border-line pt-3">
      <label>
        <input
          type="checkbox"
          name={"day" + index}
          checked={open}
          onChange={(e) => set(e.target.checked)}
        />{" "}
        {day}
      </label>
      {open && (
        <>
          <Field
            title={t("من", "From")}
            type="time"
            name={"from" + index}
            value={window?.opensAt}
          />
          <Field
            title={t("إلى", "To")}
            type="time"
            name={"to" + index}
            value={window?.closesAt}
          />
        </>
      )}
    </div>
  );
}
function readHours(d: FormData) {
  return {
    days: weekdays.map((_, i) =>
      d.has("day" + i)
        ? { opensAt: str(d, "from" + i), closesAt: str(d, "to" + i) }
        : null,
    ),
  };
}
function ProfileEditor({
  profile: p,
  submit,
}: {
  profile: Profile | null;
  submit: (body: object) => void;
}) {
  const t = useText();
  const names = {
    name: t("الاسم", "Name"),
    city: t("المدينة", "City"),
    description: t("الوصف", "Description"),
    area: t("المنطقة", "Area"),
    cuisine: t("المطبخ", "Cuisine"),
  };
  const keys = Object.keys(names) as (keyof typeof names)[];
  return (
    <Edit
      title={t(
        "الحفظ يلغي النشر لحين المراجعة",
        "Saving unpublishes this listing pending review",
      )}
      submit={(d) => {
        if (!confirm(t("حفظ وإلغاء النشر؟", "Save and unpublish?"))) return;
        const profile = {
          ...Object.fromEntries(
            keys.map((k) => [
              k,
              {
                ar: str(d, k + "ar"),
                en: str(d, k + "en"),
                slug: str(d, k + "slug") || undefined,
              },
            ]),
          ),
          logoUrl: str(d, "logoUrl"),
          coverUrl: str(d, "coverUrl"),
          priceRange: num(d, "priceRange"),
          coordinates:
            str(d, "latitude") || str(d, "longitude")
              ? {
                  latitude: str(d, "latitude") ? num(d, "latitude") : null,
                  longitude: str(d, "longitude") ? num(d, "longitude") : null,
                }
              : null,
        };
        submit({ profile });
      }}
    >
      {keys.map((k) => (
        <div key={k} className="col-span-full grid gap-3 sm:grid-cols-2">
          <Field
            title={names[k] + " · عربي"}
            name={k + "ar"}
            value={p?.[k].ar}
          />
          <Field
            title={names[k] + " · English"}
            name={k + "en"}
            value={p?.[k].en}
          />
          {(k === "area" || k === "cuisine") && (
            <Field
              title={names[k] + " · Slug"}
              pattern="[a-z0-9][a-z0-9\\-]{0,63}"
              name={k + "slug"}
              value={p?.[k].slug}
            />
          )}
        </div>
      ))}
      <Field
        title={t("الشعار", "Logo URL")}
        type="url"
        name="logoUrl"
        pattern="https://.+"
        value={p?.logoUrl}
      />
      <Field
        title={t("الغلاف", "Cover URL")}
        type="url"
        name="coverUrl"
        pattern="https://.+"
        value={p?.coverUrl}
      />
      <Field
        title={t("فئة الأسعار", "Price band")}
        type="number"
        min={1}
        max={4}
        name="priceRange"
        value={p?.priceRange}
      />
      <Field
        title={t("خط العرض", "Latitude")}
        type="number"
        step="any"
        optional
        min={-90}
        max={90}
        name="latitude"
        value={p?.coordinates?.latitude}
      />
      <Field
        title={t("خط الطول", "Longitude")}
        type="number"
        step="any"
        optional
        min={-180}
        max={180}
        name="longitude"
        value={p?.coordinates?.longitude}
      />
    </Edit>
  );
}

export function Operations({
  session,
  branch,
  onExpired,
  children,
}: {
  session: Session;
  branch: Branch;
  onExpired: () => void;
  children: ReactNode;
}) {
  const { language, tenant } = useTenantTheme(),
    t = useText();
  const role: string = session.principal.role,
    owner = role === "owner",
    editor = owner || role === "manager";
  const token = session.sessionToken;
  const [id, choose] = useState(branch.id);
  const [section, go] = useState<Section>("overview");
  const [version, reload] = useState(0);
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [message, notify] = useState("");
  const [link, show] = useState<Result>();
  const [data, set] = useState<{
    branches: Location[];
    config: Config;
    tables: Table[];
    staff: Staff[];
  }>();
  const path = root + "/" + id;
  const floor = role === "manager" && id === session.principal.branchId;
  const items = (Object.keys(sections) as Section[])
    .filter((k) => owner || !["deposit", "settings", "staff"].includes(k))
    .filter((k) => floor || !["reservations", "kitchen"].includes(k));
  function problem(e: unknown) {
    if (e instanceof ApiError && e.code === "UNAUTHENTICATED")
      return onExpired();
    const code = e instanceof ApiError ? e.code : "";
    fail(
      code === "INVALID_STATE"
        ? t(
            "تعذّر تطبيق التغيير. أعد تحميل البيانات وتحقق من الحالة.",
            "Change blocked. Reload and check the current state.",
          )
        : code === "INVALID_REQUEST"
          ? t(
              "راجع القيم ومواعيد الخدمة وقواعد التسعير.",
              "Check values, opening hours and pricing rules.",
            )
          : t(
              "تعذّر تنفيذ الطلب. تحقق من الصلاحيات والاتصال.",
              "Request failed. Check permissions and connection.",
            ) +
            " " +
            code,
    );
  }
  useEffect(() => {
    if (!editor) return;
    const controller = new AbortController(),
      signal = controller.signal;
    set(undefined);
    fail("");
    Promise.all([
      all<Location>(root, token, signal),
      api<Config>(path, { token, signal }),
      section === "tables" ? all<Table>(path + "/tables", token, signal) : [],
      section === "staff" && owner
        ? all<Staff>(path + "/staff", token, signal)
        : [],
    ])
      .then(([branches, config, tables, staff]) => {
        if (!signal.aborted) set({ branches, config, tables, staff });
      })
      .catch((e) => {
        if (!signal.aborted) problem(e);
      });
    return () => controller.abort();
  }, [token, path, version, section, editor, owner]);
  if (!editor) return children;
  const c = data?.config;
  const save: Save = async (url, method, body) => {
    if (busy) return;
    lock(true);
    fail("");
    show(undefined);
    notify("");
    try {
      const result = await api<Result>(url, { token, method, body });
      if (result.token) show(result);
      if (method === "POST") choose(result.id);
      notify(t("تم الحفظ", "Changes saved"));
      reload((i) => i + 1);
    } catch (e) {
      problem(e);
    } finally {
      lock(false);
      window.scrollTo(0, 0);
    }
  };
  const patch = (body: object) =>
    save(path, "PATCH", { revision: c?.revision, ...body });
  const roles: [string, string][] = [
    ["manager", t("مدير", "Manager")],
    ["reception", t("استقبال", "Reception")],
    ["kitchen", t("مطبخ", "Kitchen")],
  ];
  function reset() {
    show(undefined);
    notify("");
    fail("");
    set(undefined);
  }
  const empty = (
    <p className="panel">{t("لا توجد سجلات.", "No records yet.")}</p>
  );
  const published = c?.published
    ? t("منشور", "Published")
    : t("غير منشور", "Unpublished");
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <nav
        className="flex gap-1 overflow-auto rounded-2xl border border-line bg-panel p-2 lg:sticky lg:top-4 lg:flex-col"
        aria-label={t("إدارة المطعم", "Restaurant operations")}
      >
        {items.map((k) => (
          <button
            key={k}
            disabled={busy}
            className={
              (k === section ? "action" : "secondary border-transparent") +
              " whitespace-nowrap text-start"
            }
            aria-current={section === k ? "page" : undefined}
            onClick={() => {
              if (k !== section) {
                reset();
                go(k);
              }
            }}
          >
            {t(sections[k][0],sections[k][1])}
          </button>
        ))}
      </nav>
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold brand">
            {t(sections[section][0],sections[section][1])}
          </h1>
          <div className="flex gap-2">
            {data && (
              <select
                className="field"
                aria-label={t("الفرع", "Branch")}
                disabled={busy}
                value={id}
                onChange={(e) => {
                  reset();
                  choose(e.target.value);
                }}
              >
                {data.branches.map((b) => (
                  <option value={b.id} key={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                notify("");
                reload((i) => i + 1);
              }}
            >
              {t("تحديث", "Refresh")}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="notice">
            {message}
          </p>
        )}
        {link && (
          <div className="panel space-y-2">
            {t("شارك الرابط سرًا قبل", "Share privately before")}{" "}
            <bdi>{link.expiresAt}</bdi>
            <input
              readOnly
              dir="ltr"
              className="field"
              onFocus={(e) => e.target.select()}
              value={
                location.origin +
                "/r/" +
                tenant.slug +
                "/activate?kind=staff#token=" +
                encodeURIComponent(link.token!)
              }
            />
            <button onClick={() => show(undefined)}>
              {t("إخفاء", "Dismiss")}
            </button>
          </div>
        )}
        {!data || !c ? (
          !error && <p role="status">{t("جارٍ التحميل…", "Loading…")}</p>
        ) : (
          <fieldset
            key={id + section + version}
            disabled={busy}
            className="min-w-0 space-y-4"
          >
            {section === "overview" &&
              (floor ? (
                <Dashboard session={session} branch={c} onExpired={onExpired} />
              ) : (
                <div className="panel space-y-4">
                  <h2 className="text-xl font-bold">{c.name}</h2>
                  <p>
                    {c.address} · {c.timeZone}
                  </p>
                  <p>
                    {published} · {t("العربون", "Deposit")}{" "}
                    <bdi>{money(c.depositPiastres, language)}</bdi>
                  </p>
                  <p>
                    {t(
                      "الحجوزات والإشغال والمطبخ متاحة لمدير الفرع.",
                      "Sign in as the assigned manager for reservations, occupancy and kitchen.",
                    )}
                  </p>
                </div>
              ))}
            {section === "reservations" && floor && (
              <Reception session={session} branch={c} onExpired={onExpired} />
            )}
            {section === "kitchen" && floor && (
              <Kitchen session={session} branch={c} onExpired={onExpired} />
            )}
            {(section === "branches" || section === "hours") &&
              [false, ...(owner && section === "branches" ? [true] : [])].map(
                (create) => {
                  const b = create ? undefined : c;
                  return (
                    <Edit
                      key={String(create)}
                      title={create ? t("إضافة فرع", "Add branch") : c.name}
                      submit={(d) => {
                        const branch = {
                          name: str(d, "name"),
                          address: str(d, "address"),
                          timeZone: str(d, "timeZone"),
                          serviceHours: readHours(d),
                        };
                        if (!branch.serviceHours.days.some(Boolean)) {
                          fail(
                            t(
                              "اختر يوم خدمة واحدًا على الأقل.",
                              "Choose at least one open day.",
                            ),
                          );
                          window.scrollTo(0, 0);
                          return;
                        }
                        if (create)
                          void save(root, "POST", {
                            ...branch,
                            restaurantId: data.branches.find(
                              (row) => row.id === id,
                            )?.restaurantId,
                          });
                        else void patch({ branch });
                      }}
                    >
                      <Field
                        title={t("الاسم", "Name")}
                        name="name"
                        value={b?.name}
                      />
                      <Field
                        title={t("العنوان", "Address")}
                        name="address"
                        value={b?.address}
                      />
                      <Field
                        title={t("المنطقة الزمنية", "IANA time zone")}
                        name="timeZone"
                        value={b?.timeZone}
                      />
                      <Hours schedule={b?.serviceHours} />
                    </Edit>
                  );
                },
              )}
            {section === "pause" && (
              <>
                <p className="notice">
                  {c.pausedUntil && Date.parse(c.pausedUntil) > Date.now()
                    ? t("متوقف حتى ", "Paused until ") + c.pausedUntil
                    : t("لا يوجد إيقاف مؤقت", "No active pause")}
                </p>
                <Edit
                  submit={(d) =>
                    patch({
                      pausedUntil: new Date(str(d, "until")).toISOString(),
                    })
                  }
                >
                  <Field
                    title={t(
                      "إيقاف الحجوزات حتى (توقيت الجهاز)",
                      "Pause bookings until (device time)",
                    )}
                    name="until"
                    type="datetime-local"
                  />
                </Edit>
                {c.pausedUntil && (
                  <button
                    className="secondary"
                    onClick={() => patch({ pausedUntil: null })}
                  >
                    {t("استئناف", "Resume")}
                  </button>
                )}
              </>
            )}
            {section === "tables" && (
              <>
                {!data.tables.length && empty}
                {[undefined, ...data.tables].map((row) => (
                  <Edit
                    key={row?.id ?? "new"}
                    title={row?.label ?? t("طاولة جديدة", "Add table")}
                    submit={(d) =>
                      patch({
                        table: {
                          id: row?.id,
                          label: str(d, "label"),
                          capacity: num(d, "capacity"),
                          mood: str(d, "mood"),
                        },
                      })
                    }
                  >
                    <Field
                      title={t("الطاولة", "Label")}
                      name="label"
                      value={row?.label}
                    />
                    <Field
                      title={t("المقاعد", "Seats")}
                      name="capacity"
                      type="number"
                      min={1}
                      max={32767}
                      value={row?.capacity}
                    />
                    <Select
                      title={t("المنطقة", "Zone")}
                      name="mood"
                      value={row?.mood}
                      options={[
                        ["quiet", t("هادئة", "Quiet")],
                        ["friends", t("أصدقاء", "Friends")],
                        ["family", t("عائلية", "Family")],
                        ["study", t("دراسة", "Study")],
                        ["window", t("نافذة", "Window")],
                      ]}
                    />
                  </Edit>
                ))}
              </>
            )}
            {section === "staff" && owner && (
              <>
                <Edit
                  title={t(
                    "دعوة أو إعادة إصدار بعد الإلغاء أو الانتهاء",
                    "Invite or reissue after revocation or expiry",
                  )}
                  submit={(d) =>
                    patch({
                      invite: { email: str(d, "email"), role: str(d, "role") },
                    })
                  }
                >
                  <Field
                    title={t("البريد", "Email")}
                    name="email"
                    type="email"
                  />
                  <Select
                    title={t("الدور", "Role")}
                    name="role"
                    options={roles}
                  />
                </Edit>
                {!data.staff.length && empty}
                {data.staff
                  .filter((r) => r.role !== "owner")
                  .map((row) => (
                    <Edit
                      key={row.id}
                      title={row.email ?? row.id}
                      submit={(d) =>
                        patch({
                          staff: {
                            id: row.id,
                            branchId: str(d, "branchId"),
                            role: str(d, "role"),
                            enabled: d.has("enabled"),
                          },
                        })
                      }
                    >
                      <Select
                        title={t("الفرع", "Branch")}
                        name="branchId"
                        options={data.branches.map((b) => [b.id, b.name])}
                        value={row.branchId}
                      />
                      <Select
                        title={t("الدور", "Role")}
                        name="role"
                        options={roles}
                        value={row.role}
                      />
                      <label>
                        <input
                          type="checkbox"
                          name="enabled"
                          defaultChecked={row.enabled}
                        />{" "}
                        {t(
                          "مفعّل · الحفظ مع التعطيل يلغي الدعوة المعلقة",
                          "Enabled · saving disabled revokes pending invitation",
                        )}
                      </label>
                    </Edit>
                  ))}
              </>
            )}
            {section === "deposit" && owner && (
              <Edit
                title={money(c.depositPiastres, language)}
                submit={(d) => patch({ depositPiastres: num(d, "amount") })}
              >
                <Field
                  title={t(
                    "العربون بالقروش · المبلغ الموجب يتطلب وجهة نشطة",
                    "Deposit in piastres · positive amounts require an active destination",
                  )}
                  name="amount"
                  type="number"
                  value={c.depositPiastres}
                />
              </Edit>
            )}
            {section === "settings" && owner && (
              <ProfileEditor profile={c.profile} submit={patch} />
            )}
            {section === "publication" && (
              <div className="panel space-y-4">
                <h2 className="text-xl font-bold">{published}</h2>
                <p>
                  {t(
                    "النشر من صلاحية إدارة المنصة.",
                    "Only platform administrators can publish.",
                  )}
                </p>
                {c.profile ? (
                  <button
                    className="action"
                    onClick={() => patch({ accepting: !c.accepting })}
                  >
                    {c.accepting
                      ? t("إيقاف قبول الحجوزات", "Stop accepting reservations")
                      : t("قبول الحجوزات", "Accept reservations")}
                  </button>
                ) : (
                  t("لم يكتمل الملف", "Profile missing")
                )}
              </div>
            )}
            {(section === "menu" || section === "categories") && (
              <Catalogue
                branch={id}
                token={token}
                categoriesOnly={section === "categories"}
                save={save}
                problem={problem}
              />
            )}
          </fieldset>
        )}
      </div>
    </div>
  );
}

"use client";
import { useEffect, useState, useRef, type FormEvent } from "react";
import { useTenantTheme } from "../../lib/theme";
import {
  Setup,
  incomplete,
  steps,
  useText,
  Fields,
  profile,
  type Data,
} from "./setup";

type Pair = { accessToken: string; refreshToken: string; expiresIn: number };
type Session = Pair & { slug: string; publishing: boolean };
type Row = { id: string; slug: string; revision: number; state: string };
type Draft = Row & {
  payload: Data;
  destinationApproved: boolean;
  invitations?: { role: string; expiresAt: string; link: string }[];
};
type Branch = {
  id: string;
  name: string;
  revision: number;
  published: boolean;
  profile: Data | null;
};
const root = "platform/onboarding",
  branches = "management/branches";

async function request<T>(
  slug: string,
  path: string,
  token?: string,
  body?: object,
  method = body ? "POST" : "GET",
): Promise<T> {
  const headers = new Headers();
  if (token) headers.set("Authorization", "Bearer " + token);
  if (body) headers.set("Content-Type", "application/json");
  const result = await fetch("/api/control/" + slug + "/" + path, {
    headers,
    method,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (result.status === 204) return undefined as T;
  const json = await result.json();
  if (!result.ok) throw new Error(json.error?.code ?? "SERVICE_UNAVAILABLE");
  return json;
}
export default function Platform() {
  const { language, toggleLanguage } = useTenantTheme(),
    t = useText();
  const [session, set] = useState<Session>(),
    [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [pub, publish] = useState(false),
    [slug, select] = useState("");
  const rotation = useRef<Promise<Pair> | null>(null);
  function expired() {
    set(undefined);
    fail(
      t("انتهت الجلسة. سجّل الدخول مجددًا.", "Session expired. Sign in again."),
    );
  }
  useEffect(() => {
    if (!session || busy) return;
    const timer = setTimeout(
      async () => {
        try {
          rotation.current = request<Pair>(
            session.slug,
            "auth/refresh",
            undefined,
            { refreshToken: session.refreshToken },
          );
          const pair = await rotation.current;
          set((prev) => (prev === session ? { ...session, ...pair } : prev));
        } catch {
          expired();
        } finally {
          rotation.current = null;
        }
      },
      (session.expiresIn - 60) * 1000,
    );
    return () => clearTimeout(timer);
  }, [session, busy]);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    lock(true);
    fail("");
    const d = new FormData(e.currentTarget),
      context = pub ? slug : "admin";
    try {
      const pair = await request<Pair & { principal: { role: string } }>(
        context,
        "auth/login",
        undefined,
        {
          scope: "platform",
          email: d.get("email"),
          password: d.get("password"),
        },
      );
      if (pair.principal.role !== "platform_admin") throw new Error();
      set({ ...pair, slug: context, publishing: pub });
    } catch {
      fail(
        t(
          "تعذّر الدخول. راجع بيانات المنصة والمطعم.",
          "Sign-in failed. Check platform credentials and restaurant.",
        ),
      );
    } finally {
      lock(false);
    }
  }
  async function logout() {
    if (!session) return;
    lock(true);
    fail("");
    try {
      const pair = await (rotation.current ?? session);
      await request(session.slug, "auth/logout", pair.accessToken, {
        refreshToken: pair.refreshToken,
      });
    } catch {
      fail(
        t(
          "تم الخروج محليًا فقط.",
          "Signed out locally. Server logout could not be confirmed.",
        ),
      );
    } finally {
      set(undefined);
      lock(false);
    }
  }
  return (
    <main
      className="mx-auto min-h-screen max-w-6xl space-y-7 p-5 sm:p-10"
      lang={language}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-line pb-5">
        <div className="me-auto">
          <p className="text-sm font-bold brand">DineHub</p>
          <h1 className="text-2xl font-bold">
            {t("إدارة المنصة", "Platform administration")}
          </h1>
        </div>
        <button className="secondary" onClick={toggleLanguage}>
          {language === "ar" ? "English" : "العربية"}
        </button>
        {session && (
          <button disabled={busy} className="secondary" onClick={logout}>
            {t("خروج", "Sign out")}
          </button>
        )}
      </header>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {!session ? (
        <form className="panel mx-auto max-w-lg space-y-5" onSubmit={login}>
          <h2 className="text-xl font-bold">
            {t("دخول مسؤول المنصة", "Administrator sign-in")}
          </h2>
          <label className="block">
            {t("مساحة العمل", "Workspace")}
            <select
              className="field mt-2"
              value={pub ? "publication" : "onboarding"}
              onChange={(e) => publish(e.target.value === "publication")}
            >
              <option value="onboarding">
                {t("ضم المطاعم والمراجعة", "Onboarding and review")}
              </option>
              <option value="publication">
                {t("نشر المطعم", "Restaurant publication")}
              </option>
            </select>
          </label>
          {pub && (
            <label className="block">
              {t("رمز المطعم", "Restaurant slug")}
              <input
                className="field mt-2"
                required
                dir="ltr"
                pattern="[a-z0-9][a-z0-9\\-]{0,39}"
                value={slug}
                onChange={(e) => select(e.target.value)}
              />
            </label>
          )}
          <label className="block">
            {t("البريد الإلكتروني", "Email")}
            <input
              className="field mt-2"
              required
              name="email"
              type="email"
              dir="ltr"
              autoComplete="username"
            />
          </label>
          <label className="block">
            {t("كلمة المرور", "Password")}
            <input
              className="field mt-2"
              required
              name="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
            />
          </label>
          <button className="action w-full" disabled={busy}>
            {busy ? "…" : t("دخول", "Sign in")}
          </button>
        </form>
      ) : (
        <Workspace session={session} expired={expired} />
      )}
    </main>
  );
}
function Workspace({
  session,
  expired,
}: {
  session: Session;
  expired: () => void;
}) {
  const t = useText(),
    titles = steps(t);
  const { slug, accessToken, publishing } = session;
  const [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [message, notify] = useState("");
  const [rows, list] = useState<Row[]>([]),
    [locations, store] = useState<Branch[]>([]),
    [branch, inspect] = useState<Branch>();
  const [draft, open] = useState<Draft>(),
    [data, edit] = useState<Data>({}),
    [step, go] = useState(0),
    [dirty, mark] = useState(false);
  const call = <T,>(path: string, body?: object, method?: string) =>
    request<T>(slug, path, accessToken, body, method);
  const [members, setMembers] = useState<{total: number; recent: number; latest: string | null}>();
  useEffect(() => {
    if (publishing) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await request<{members: {total: number; recent: number; latest: string | null}}>(slug, root, accessToken);
        if (active) setMembers(data.members);
      } catch {
        if (active) setMembers(undefined);
      } finally {
        if (active) timer = setTimeout(refresh, 15000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [accessToken, slug, publishing]);
  const states: Record<string, string> = {
    draft: t("مسودة", "Draft"),
    pending_review: t("قيد المراجعة", "Pending review"),
    approved: t("معتمد", "Approved"),
    active: t("نشط", "Active"),
    suspended: t("موقوف", "Suspended"),
    rejected: t("مرفوض", "Rejected"),
  };
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail("");
    notify("");
    try {
      await fn();
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      if (code === "UNAUTHENTICATED") return expired();
      const errors: Record<string, string> = {
        INVALID_STATE: t(
          "تغيّرت الحالة أو لا يُسمح بالإجراء. أعد فتح السجل.",
          "Conflict or unavailable action. Reopen the record.",
        ),
        INVALID_REQUEST: t(
          "راجع الحقول والوقت والسعة والوجهة وعناوين البريد.",
          "Check required fields, times, seating capacity, destination and distinct emails.",
        ),
        SLUG_TAKEN: t("الرمز محجوز.", "Slug already reserved."),
        FORBIDDEN: t("ليست لديك الصلاحية.", "Permission denied."),
      };
      fail(
        errors[code] ??
          t(
            "تعذّر إتمام الطلب. حدّث البيانات.",
            "Request failed. Reload before retrying.",
          ),
      );
      window.scrollTo(0, 0);
    } finally {
      lock(false);
    }
  }
  async function load() {
    if (publishing) {
      let cursor: string | null = null;
      const all: Branch[] = [];
      do {
        const page: { items: Branch[]; nextCursor: string | null } = await call(
          branches +
            "?limit=100" +
            (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
        );
        all.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      store(all);
    } else {
      let after: string | null = null;
      const all: Row[] = [];
      do {
        const page: { items: Row[]; next: string | null } = await call(
          root + (after ? "?after=" + after : ""),
        );
        all.push(...page.items);
        after = page.next;
      } while (after);
      list(all);
    }
  }
  useEffect(() => {
    void run(load);
  }, []);
  function discard() {
    return (
      !dirty ||
      confirm(t("تجاهل التغييرات غير المحفوظة؟", "Discard unsaved changes?"))
    );
  }
  function show(record: Draft, index = 0) {
    open(record);
    edit(record.payload);
    mark(false);
    go(record.state === "draft" ? index : 6);
    list((prev) =>
      [record, ...prev.filter((r) => r.id !== record.id)].map(
        ({ id, slug, state, revision }) => ({ id, slug, state, revision }),
      ),
    );
    window.scrollTo(0, 0);
  }
  function change(action: string, label: string, role?: string, next = step) {
    if (action === "submit") {
      const invalid = incomplete(data);
      if (invalid !== null) {
        go(invalid);
        fail(
          t(
            "راجع الحقول المطلوبة والقيم في قسم ",
            "Check required fields and values in ",
          ) + titles[invalid],
        );
        window.scrollTo(0, 0);
        return;
      }
    }
    if (
      !draft ||
      (action !== "save" && !confirm(label + " · " + draft.slug + "?"))
    )
      return;
    void run(async () => {
      const result = await call<Draft>(
        root + "/" + draft.id,
        {
          revision: draft.revision,
          action,
          role,
          payload: action === "save" ? data : undefined,
        },
        "PATCH",
      );
      show(result, next);
      notify(t("تم تحديث السجل", "Record updated"));
    });
  }
  function action(key: string, text: string, role?: string) {
    return (
      <button
        className={
          ["suspend", "reject", "revoke"].includes(key) ? "secondary" : "action"
        }
        onClick={() => change(key, text, role)}
      >
        {text}
      </button>
    );
  }
  const editable = draft?.state === "draft";
  const selected = publishing ? branch : draft;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {busy && <p role="status">{t("جارٍ التنفيذ…", "Working…")}</p>}
      {!publishing && <section className="panel space-y-2">
        <h2 className="text-lg font-bold">{t("حسابات العملاء بالبريد الإلكتروني", "Customer email accounts")}</h2>
        {members ? <div className="grid gap-3 sm:grid-cols-3">
          <p>{t("إجمالي الحسابات", "Total accounts")} <strong>{members.total}</strong></p>
          <p>{t("جديد خلال ٢٤ ساعة", "New in 24 hours")} <strong>{members.recent}</strong></p>
          <p>{t("آخر تسجيل بتوقيت القاهرة", "Last signup in Cairo time")} <bdi>{members.latest ? new Date(members.latest).toLocaleString(t("ar-EG", "en-GB"), { timeZone: "Africa/Cairo" }) : "—"}</bdi></p>
        </div> : <p>{t("في انتظار بيانات التسجيل", "Waiting for registration data")}</p>}
      </section>}
      <div className="grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="panel space-y-4">
          <h2 className="text-lg font-bold">
            {publishing ? slug : t("المطاعم", "Restaurants")}
          </h2>
          {!publishing && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!discard()) return;
                const form = e.currentTarget;
                void run(async () => {
                  show(
                    await call<Draft>(root, {
                      slug: new FormData(form).get("slug"),
                    }),
                  );
                  form.reset();
                });
              }}
            >
              <label className="text-sm">
                {t("رمز مطعم جديد", "New restaurant slug")}
                <input
                  dir="ltr"
                  className="field mt-1"
                  name="slug"
                  required
                  pattern="[a-z0-9][a-z0-9\\-]{0,39}"
                />
              </label>
              <button className="action w-full">
                {t("إنشاء مسودة", "Create draft")}
              </button>
            </form>
          )}
          <button className="text-sm underline" onClick={() => run(load)}>
            {t("تحديث القائمة", "Refresh list")}
          </button>
          {!busy && !(publishing ? locations : rows).length && (
            <p>{t("لا توجد سجلات", "No records")}</p>
          )}
          <div className="max-h-[55vh] space-y-2 overflow-auto">
            {publishing
              ? locations.map((b) => (
                  <button
                    className={
                      branch?.id === b.id ? "action w-full" : "secondary w-full"
                    }
                    key={b.id}
                    onClick={() =>
                      run(async () =>
                        inspect(await call<Branch>(branches + "/" + b.id)),
                      )
                    }
                  >
                    {b.name}
                  </button>
                ))
              : rows.map((row) => (
                  <button
                    className={
                      (draft?.id === row.id ? "action" : "secondary") +
                      " w-full text-start wrap-anywhere"
                    }
                    key={row.id}
                    onClick={() => {
                      if (discard())
                        void run(async () =>
                          show(await call<Draft>(root + "/" + row.id)),
                        );
                    }}
                  >
                    <bdi>{row.slug}</bdi>
                    <span className="block text-xs opacity-80">
                      {states[row.state]} · v{row.revision}
                    </span>
                  </button>
                ))}
          </div>
        </aside>
        <div className="min-w-0 space-y-5">
          {!selected && (
            <p className="panel text-muted">
              {publishing
                ? t(
                    "اختر فرعًا لمراجعة النشر",
                    "Select a branch to review publication",
                  )
                : t(
                    "أنشئ مسودة أو افتح سجلًا لاستكمال العمل.",
                    "Create a draft or select a record to resume.",
                  )}
            </p>
          )}
          {branch && (
            <section className="panel space-y-5">
              <h2 className="text-xl font-bold">
                {branch.name} ·{" "}
                {branch.published
                  ? t("منشور", "Published")
                  : t("غير منشور", "Unpublished")}
              </h2>
              {branch.profile ? (
                <>
                  <Fields fields={profile} data={{ profile: branch.profile }} />
                  <button
                    className="action"
                    onClick={() => {
                      if (
                        confirm(
                          (branch.published
                            ? t("إلغاء النشر", "Unpublish")
                            : t("نشر", "Publish")) +
                            " · " +
                            branch.name +
                            "?",
                        )
                      )
                        void run(async () => {
                          const url = branches + "/" + branch.id;
                          await call(
                            url,
                            {
                              revision: branch.revision,
                              published: !branch.published,
                            },
                            "PATCH",
                          );
                          inspect(await call<Branch>(url));
                        });
                    }}
                  >
                    {branch.published
                      ? t("إلغاء النشر", "Unpublish")
                      : t("نشر", "Publish")}
                  </button>
                </>
              ) : (
                t("لا يوجد ملف للنشر.", "No profile to publish.")
              )}
            </section>
          )}
          {draft && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-2xl font-bold brand">
                  <bdi>{draft.slug}</bdi> · {states[draft.state]}
                </h2>
                <button
                  className="secondary"
                  onClick={() => {
                    if (discard())
                      void run(async () =>
                        show(await call<Draft>(root + "/" + draft.id)),
                      );
                  }}
                >
                  {t("إعادة فتح السجل", "Reload record")}
                </button>
              </div>
              {!!draft.invitations?.length && (
                <div className="panel space-y-3">
                  <p>
                    {t(
                      "شارك الروابط سرًا عبر HTTPS قبل انتهاء صلاحيتها. لن تظهر مجددًا.",
                      "Deliver privately over HTTPS before expiry. These links appear only once.",
                    )}
                  </p>
                  {draft.invitations.map((inv) => (
                    <label key={inv.role} className="block">
                      {inv.role} · <bdi>{inv.expiresAt}</bdi>
                      <input
                        className="field"
                        dir="ltr"
                        readOnly
                        type="password"
                        autoComplete="off"
                        value={location.origin + inv.link}
                        onFocus={(e) => e.target.select()}
                      />
                      <button
                        className="secondary mt-2"
                        onClick={() =>
                          run(async () => {
                            await navigator.clipboard.writeText(
                              location.origin + inv.link,
                            );
                            notify(t("تم النسخ", "Copied"));
                          })
                        }
                      >
                        {t("نسخ", "Copy")} · {inv.role}
                      </button>
                    </label>
                  ))}
                  <button onClick={() => open({ ...draft, invitations: [] })}>
                    {t("إخفاء", "Dismiss")}
                  </button>
                </div>
              )}
              {editable && (
                <nav className="flex flex-wrap gap-2">
                  {titles.map((label, i) => (
                    <button
                      key={i}
                      className={i === step ? "action" : "secondary"}
                      onClick={() => go(i)}
                    >
                      {i + 1} · {label}
                    </button>
                  ))}
                </nav>
              )}
              <section className="panel space-y-5">
                <h2 className="text-xl font-bold">
                  {titles[step]} {dirty && "*"}
                </h2>
                <Setup
                  data={data}
                  step={step}
                  change={
                    editable && step !== 6
                      ? (next) => {
                          edit(next);
                          mark(true);
                          notify("");
                        }
                      : undefined
                  }
                />
              </section>
              <div className="panel flex flex-wrap items-center gap-3">
                {editable && (
                  <>
                    {step > 0 && (
                      <button
                        className="secondary"
                        onClick={() => go(step - 1)}
                      >
                        {t("السابق", "Previous")}
                      </button>
                    )}
                    <button
                      className="secondary"
                      onClick={() => change("save", "")}
                    >
                      {t("حفظ المسودة", "Save draft")}
                    </button>
                    {step < 6 ? (
                      <button
                        className="action"
                        onClick={() => change("save", "", undefined, step + 1)}
                      >
                        {t("حفظ ومتابعة", "Save and continue")}
                      </button>
                    ) : dirty ? (
                      t("احفظ قبل الإرسال", "Save before submitting")
                    ) : (
                      action("submit", t("إرسال للمراجعة", "Submit for review"))
                    )}
                  </>
                )}
                {draft.state === "pending_review" && (
                  <>
                    {draft.destinationApproved
                      ? action(
                          "approve",
                          t("اعتماد المطعم", "Approve restaurant"),
                        )
                      : action(
                          "approveDestination",
                          data.depositPiastres === 0
                            ? t(
                                "اعتماد عدم تحصيل عربون",
                                "Approve zero deposit",
                              )
                            : t("اعتماد وجهة الدفع", "Approve destination"),
                        )}
                    {action("reject", t("رفض", "Reject"))}
                  </>
                )}
                {draft.state === "rejected" &&
                  action("reopen", t("إعادة للمسودة", "Reopen draft"))}
                {draft.state === "approved" &&
                  action("activate", t("تفعيل ونشر", "Activate and publish"))}
                {draft.state === "suspended" &&
                  action("resume", t("استئناف", "Resume"))}
                {draft.state === "active" && (
                  <>
                    {action("suspend", t("تعليق المطعم", "Suspend restaurant"))}
                    {(["manager", "owner"] as const).map((role) => (
                      <div className="flex flex-wrap gap-2" key={role}>
                        {action(
                          "reissue",
                          t("إعادة إصدار دعوة ", "Reissue invitation · ") +
                            role,
                          role,
                        )}
                        {action(
                          "revoke",
                          t("إلغاء دعوة ", "Revoke invitation · ") + role,
                          role,
                        )}
                      </div>
                    ))}
                    <p className="text-sm text-muted">
                      {t(
                        "لإدارة النشر سجّل الدخول في مساحة نشر المطعم باستخدام رمز هذا المطعم.",
                        "To change publication, sign in to Restaurant publication with this slug.",
                      )}
                    </p>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </fieldset>
  );
}

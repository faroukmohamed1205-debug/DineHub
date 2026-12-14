"use client";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, describe } from "../../../../lib/api";
import { useTenantTheme } from "../../../../lib/theme";

export default function Activate() {
  const { tenant, language, toggleLanguage, ready } = useTenantTheme();
  const en = language === "en";
  const token = useRef("");
  const [state, set] = useState("loading");
  const [error, fail] = useState("");
  useEffect(() => {
    if (token.current) return;
    token.current =
      new URLSearchParams(location.hash.slice(1)).get("token") || "";
    history.replaceState(null, "", location.pathname + location.search);
    set(token.current.length >= 32 ? "form" : "invalid");
  }, []);
  return (
    <main className="mx-auto max-w-lg px-5 py-20">
      <section className="panel space-y-5">
        <button className="secondary" onClick={toggleLanguage}>
          {en ? "العربية" : "English"}
        </button>
        <h1 className="text-2xl font-bold">
          {en ? "Activate account" : "تفعيل الحساب"} · {tenant.name}
        </h1>
        {state === "done" ? (
          <p role="status">{en ? "Account activated" : "تم تفعيل الحساب"}</p>
        ) : state === "invalid" ? (
          <p role="alert" className="notice">
            {en
              ? "Invalid, expired, revoked or used invitation. Request a new link."
              : "الدعوة غير صالحة أو انتهت أو ألغيت أو استُخدمت. اطلب رابطًا جديدًا."}
          </p>
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (state !== "form") return;
              set("busy");
              fail("");
              const password = new FormData(e.currentTarget).get("password");
              try {
                await api(
                  new URLSearchParams(location.search).get("kind") === "staff"
                    ? "staff/accept"
                    : "activation",
                  { method: "POST", body: { token: token.current, password } },
                );
                token.current = "";
                set("done");
              } catch (err) {
                if (err instanceof ApiError && err.code === "UNAUTHENTICATED") {
                  token.current = "";
                  set("invalid");
                } else {
                  set("form");
                  fail(
                    en
                      ? "Activation failed. Check your password and try again."
                      : describe(err),
                  );
                }
              }
            }}
          >
            <label>
              {en
                ? "New password (12–256 characters)"
                : "كلمة مرور جديدة (١٢–٢٥٦ حرفًا)"}
              <input
                className="field mt-2"
                type="password"
                name="password"
                required
                minLength={12}
                maxLength={256}
                autoComplete="new-password"
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="action" disabled={!ready || state !== "form"}>
              {en ? "Activate" : "تفعيل"}
            </button>
          </form>
        )}
        {ready && (
          <a className="block underline" href={`/r/${tenant.slug}/staff`}>
            {en ? "Staff sign-in" : "دخول الموظفين"}
          </a>
        )}
      </section>
    </main>
  );
}

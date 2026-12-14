import type { ReactNode, FormEvent } from "react";
import { useTenantTheme } from "../lib/theme";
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

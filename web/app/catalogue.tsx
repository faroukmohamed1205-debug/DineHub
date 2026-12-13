import { useState, useEffect } from "react";
import { all, api, money } from "../lib/api";
import { useTenantTheme } from "../lib/theme";
import {
  Field,
  Select,
  Edit,
  str,
  num,
  useText,
  
} from "./fields";

type Category = {
  slug: string;
  nameEn: string;
  nameAr: string;
  sortOrder: number;
  section: string;
  revision: number;
};
type Option = {
  id: string;
  labelAr: string;
  labelEn: string;
  extraPiastres?: number;
  pricePiastres?: number | null;
};
type Group = Option & {
  maxSelections: number;
  required: boolean;
  choices: Option[];
};
type Dish = {
  id: string;
  name: string;
  nameAr: string;
  description: string;
  descriptionAr: string;
  revision: number;
  pricePiastres: number;
  prepMinutes: number;
  categorySlug: string;
  imageUrl: string | null;
  available: boolean;
  soldOutUntil: string | null;
  choiceGroups: Group[];
};
type Entry<T> = { key: string; data?: T };
function rows<T>(values: T[]): Entry<T>[] {
  return values.map((data, i) => ({ key: String(i), data }));
}
function Labels({ prefix, row }: { prefix: string; row?: Option }) {
  return (
    <>
      <Field
        title="ID"
        name={prefix + "id"}
        pattern="[a-z0-9_\\-]{1,64}"
        value={row?.id}
      />
      <Field title="عربي" name={prefix + "ar"} value={row?.labelAr} />
      <Field title="English" name={prefix + "en"} value={row?.labelEn} />
    </>
  );
}
function Options({
  index,
  row,
  remove,
}: {
  index: number;
  row?: Group;
  remove: () => void;
}) {
  const [choices, set] = useState<Entry<Option>[]>(rows(row?.choices ?? []));
  const t = useText();
  const prefix = "group" + index + ".";
  return (
    <fieldset className="col-span-full grid gap-3 rounded-xl border border-line p-4 sm:grid-cols-2">
      <legend>
        {t("مجموعة خيارات", "Choice group")} {index + 1}
      </legend>
      <Labels prefix={prefix} row={row} />
      <Field
        title={t("الحد الأقصى للاختيارات", "Selection limit")}
        type="number"
        name={prefix + "max"}
        min={1}
        max={50}
        value={row?.maxSelections ?? 1}
      />
      <label>
        <input
          name={prefix + "required"}
          type="checkbox"
          defaultChecked={row?.required}
        />{" "}
        {t("إلزامية", "Required")}
      </label>
      <button className="secondary" type="button" onClick={remove}>
        {t("حذف المجموعة", "Remove group")}
      </button>
      <input type="hidden" name={prefix + "count"} value={choices.length} />
      {choices.map(({ key, data }, i) => {
        const p = prefix + i + ".";
        return (
          <div
            key={key}
            className="col-span-full grid gap-3 border-t border-line pt-3 sm:grid-cols-2"
          >
            <Labels prefix={p} row={data} />
            <Field
              title={t(
                "سعر بديل بالقروش (اختياري)",
                "Override in piastres (optional)",
              )}
              name={p + "price"}
              type="number"
              optional
              value={data?.pricePiastres}
            />
            <Field
              title={t("إضافة بالقروش", "Extra in piastres")}
              type="number"
              name={p + "extra"}
              optional
              value={data?.extraPiastres}
            />
            <button
              type="button"
              className="secondary"
              onClick={() => set(choices.filter((c) => c.key !== key))}
            >
              {t("حذف الخيار", "Remove choice")}
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="secondary"
        disabled={choices.length >= 50}
        onClick={() => set([...choices, { key: crypto.randomUUID() }])}
      >
        {t("إضافة خيار", "Add choice")}
      </button>
    </fieldset>
  );
}
function DishForm({
  dish,
  save,
  categories,
}: {
  dish?: Dish;
  save: (id: string, body: object) => void;
  categories: Category[];
}) {
  const t = useText();
  const [groups, set] = useState<Entry<Group>[]>(
    rows(dish?.choiceGroups ?? []),
  );
  const [error, fail] = useState("");
  return (
    <Edit
      submit={(d) => {
        const label = (p: string) => ({
          id: str(d, p + "id"),
          labelAr: str(d, p + "ar"),
          labelEn: str(d, p + "en"),
        });
        const choiceGroups = groups.map((_, i) => {
          const p = "group" + i + ".";
          return {
            ...label(p),
            required: d.has(p + "required"),
            maxSelections: num(d, p + "max"),
            choices: Array.from({ length: num(d, p + "count") }, (_, j) => {
              const q = p + j + ".";
              return {
                ...label(q),
                pricePiastres: str(d, q + "price") ? num(d, q + "price") : null,
                extraPiastres: num(d, q + "extra"),
              };
            }),
          };
        });
        const pricePiastres = num(d, "pricePiastres");
        const priced = choiceGroups.filter((g) =>
          g.choices.some((c) => c.pricePiastres !== null),
        );
        const unique = (list: { id: string }[]) =>
          list.length === new Set(list.map((c) => c.id)).size;
        if (
          !unique(choiceGroups) ||
          choiceGroups.some(
            (g) => !unique(g.choices) || g.maxSelections > g.choices.length,
          ) ||
          priced.length > 1 ||
          priced.some(
            (g) =>
              !g.required ||
              g.maxSelections !== 1 ||
              g.choices.some((c) => c.pricePiastres === null) ||
              Math.min(...g.choices.map((c) => c.pricePiastres!)) !==
                pricePiastres,
          )
        ) {
          fail(
            t(
              "راجع المعرّفات وعدد الاختيارات والأسعار.",
              "Check unique IDs, selection limits and price rules.",
            ),
          );
          return;
        }
        save(dish?.id ?? crypto.randomUUID(), {
          revision: dish?.revision,
          categorySlug: str(d, "categorySlug"),
          name: str(d, "name"),
          nameAr: str(d, "nameAr"),
          description: str(d, "description"),
          descriptionAr: str(d, "descriptionAr"),
          imageUrl: str(d, "imageUrl") || null,
          pricePiastres,
          prepMinutes: num(d, "prepMinutes"),
          available: d.has("available"),
          soldOutUntil: str(d, "soldOutUntil") || null,
          choiceGroups,
        });
      }}
    >
      <Field title="الاسم" name="nameAr" value={dish?.nameAr} />
      <Field title="Name" name="name" value={dish?.name} />
      <Field
        title="الوصف"
        name="descriptionAr"
        optional
        value={dish?.descriptionAr}
      />
      <Field
        title="Description"
        name="description"
        optional
        value={dish?.description}
      />
      <Select
        title={t("التصنيف", "Category")}
        name="categorySlug"
        value={dish?.categorySlug}
        options={categories.map((c) => [c.slug, t(c.nameAr, c.nameEn)])}
      />
      <Field
        title={t("سعر الأساس بالقروش", "Base price in piastres")}
        name="pricePiastres"
        type="number"
        value={dish?.pricePiastres}
      />
      <Field
        title={t("دقائق التحضير", "Prep minutes")}
        name="prepMinutes"
        type="number"
        min={1}
        max={240}
        value={dish?.prepMinutes}
      />
      <Field
        title={t("رابط الصورة", "Image URL")}
        name="imageUrl"
        optional
        value={dish?.imageUrl}
      />
      <Field
        title={t("نفد حتى", "Sold out until") + " · RFC3339"}
        name="soldOutUntil"
        optional
        value={dish?.soldOutUntil}
      />
      <label>
        <input
          type="checkbox"
          name="available"
          defaultChecked={dish?.available}
        />{" "}
        {t("متاح", "Available")}
      </label>
      <p className="notice col-span-full">
        {t(
          "مجموعة سعر واحدة إلزامية باختيار واحد، كل خياراتها مسعّرة وأقلها سعر الأساس. استخدم الإضافات للتفضيلات الأخرى.",
          "Only one required single-select group may override prices. Price every option with the base price as the minimum. Use extras for other preferences.",
        )}
      </p>
      {groups.map((g, i) => (
        <Options
          key={g.key}
          index={i}
          row={g.data}
          remove={() => set(groups.filter((a) => a.key !== g.key))}
        />
      ))}
      <button
        className="secondary"
        type="button"
        disabled={groups.length >= 30}
        onClick={() => set([...groups, { key: crypto.randomUUID() }])}
      >
        {t("إضافة مجموعة", "Add choice group")}
      </button>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
    </Edit>
  );
}
export function Catalogue({
  branch,
  token,
  save,
  problem,
  categoriesOnly,
}: {
  branch: string;
  token: string;
  save: Save;
  problem: (e: unknown) => void;
  categoriesOnly: boolean;
}) {
  const t = useText(),
    { language } = useTenantTheme();
  const [categories, set] = useState<Category[]>(),
    [menu, list] = useState<Dish[]>([]),
    [selected, choose] = useState(""),
    [dish, edit] = useState<Dish>(),
    [query, search] = useState("");
  const base = "menu/" + branch;
  useEffect(() => {
    const c = new AbortController(),
      signal = c.signal;
    Promise.all([
      api<{ items: Category[] }>("branches/" + branch + "/categories", {
        signal,
      }),
      categoriesOnly
        ? []
        : all<Dish>("management/branches/" + branch + "/menu", token, signal),
    ])
      .then(([cats, items]) => {
        if (!signal.aborted) {
          set(cats.items);
          list(items);
        }
      })
      .catch((e) => {
        if (!signal.aborted) problem(e);
      });
    return () => c.abort();
  }, [branch, token, categoriesOnly]);
  useEffect(() => {
    if (!selected || selected === "new" || categoriesOnly) return;
    const c = new AbortController();
    api<Dish>(base + "/items/" + selected, { token, signal: c.signal })
      .then((item) => {
        if (!c.signal.aborted) edit(item);
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          choose("");
          problem(e);
        }
      });
    return () => c.abort();
  }, [selected, token, base, categoriesOnly]);
  if (!categories) return <p>{t("جارٍ التحميل…", "Loading…")}</p>;
  const cat = categories.find((c) => c.slug === selected);
  const filtered = (categoriesOnly ? categories : menu).filter((row) =>
    [row.nameAr, "nameEn" in row ? row.nameEn : row.name]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <div className="space-y-4">
      {!categories.length && !categoriesOnly && (
        <p className="notice">
          {t("أضف تصنيفًا أولًا.", "Create a category first.")}
        </p>
      )}
      {!selected ? (
        <>
          <div className="flex gap-2">
            <input
              type="search"
              className="field"
              placeholder={t("بحث بالاسم", "Search by name")}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button
              type="button"
              className="action"
              onClick={() => choose("new")}
            >
              {t("إضافة", "Add")}
            </button>
          </div>
          {!filtered.length && <p>{t("لا توجد نتائج", "No results")}</p>}
          <div className="divide-y divide-line rounded-2xl border border-line bg-panel">
            {filtered.map((row) => {
              const category = "slug" in row,
                id = category ? row.slug : row.id;
              return (
                <button
                  className="flex w-full flex-wrap justify-between gap-3 p-4 text-start hover:bg-surface"
                  key={id}
                  onClick={() => choose(id)}
                >
                  <strong>
                    {t(row.nameAr, category ? row.nameEn : row.name) ||
                      (!category && row.name)}
                  </strong>
                  <bdi>
                    {category
                      ? row.slug
                      : money(row.pricePiastres, language) +
                        (row.available
                          ? ""
                          : " · " + t("متوقف", "Unavailable"))}
                  </bdi>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <button
            className="secondary"
            onClick={() => {
              choose("");
              edit(undefined);
            }}
          >
            {t("رجوع", "Back")}
          </button>
          {categoriesOnly ? (
            <Edit
              submit={(d) =>
                save(
                  base + "/categories/" + (cat?.slug ?? str(d, "slug")),
                  "PUT",
                  {
                    revision: cat?.revision,
                    nameAr: str(d, "nameAr"),
                    nameEn: str(d, "nameEn"),
                    section: str(d, "section"),
                    sortOrder: num(d, "sortOrder"),
                  },
                )
              }
            >
              {!cat && (
                <Field
                  name="slug"
                  title="Slug"
                  pattern="[a-z][a-z0-9\\-]{0,63}"
                />
              )}
              <Field title="الاسم" name="nameAr" value={cat?.nameAr} />
              <Field title="Name" name="nameEn" value={cat?.nameEn} />
              <Select
                title={t("القسم", "Section")}
                name="section"
                value={cat?.section}
                options={[
                  ["food", t("طعام", "Food")],
                  ["drinks", t("مشروبات", "Drinks")],
                  ["dessert", t("حلويات", "Dessert")],
                ]}
              />
              <Field
                title={t("الترتيب", "Sort order")}
                type="number"
                max={32767}
                name="sortOrder"
                value={cat?.sortOrder}
              />
            </Edit>
          ) : dish || selected === "new" ? (
            <DishForm
              dish={dish}
              categories={categories}
              save={(id, body) => save(base + "/items/" + id, "PUT", body)}
            />
          ) : (
            <p>{t("جارٍ التحميل…", "Loading…")}</p>
          )}
        </>
      )}
    </div>
  );
}

import type {Save} from "./operations";

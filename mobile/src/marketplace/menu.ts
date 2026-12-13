import type { Language } from '../theme';

/**
 * Menu customization v1 (docs/api/menu-customization-v1.md, PR #64).
 *
 * Everything here is pure: the choice groups a dish serves, whether a selection
 * is complete, what it costs, and the exact request body the order route wants.
 * Keeping it pure is what lets the rules be tested without a renderer, and it is
 * why no screen is allowed to compute a price the server has not served.
 *
 * Pricing rule from the contract: only ONE group may replace the base price, and
 * it must be required, single-select and price every choice; its minimum equals
 * the advertised price. Every other group supplies free preferences or per-unit
 * extras. A choice that carries pricePiastres replaces the unit price; a choice
 * that carries extraPiastres adds to it.
 */

export type MenuChoice = {
  id: string;
  labelAr: string;
  labelEn: string;
  /** Added to the unit price, per unit. */
  extraPiastres?: number;
  /** Replaces the advertised price, in the base-price group only. */
  pricePiastres?: number;
};

export type MenuChoiceGroup = {
  id: string;
  labelAr: string;
  labelEn: string;
  required: boolean;
  /** Default 1, which is single select. */
  maxSelections?: number;
  choices: MenuChoice[];
};

/** A dish as the menu route serves it. */
export type MenuDish = {
  id: string;
  categorySlug: string;
  name: string;
  nameAr: string;
  description: string;
  descriptionAr: string;
  pricePiastres: number;
  available: boolean;
  prepMinutes: number;
  choiceGroups: MenuChoiceGroup[];
  imageUrl?: string | null;
  soldOutUntil?: string | null;
  /**
   * The moods a row is tagged with, when the route serves them. Optional because
   * the choice-group projection does not have to carry them: the storefront's
   * mood filter only appears when at least one served dish really has a tag, and
   * nothing is invented for a row that serves none.
   */
  moodTags?: string[] | null;
};

/** group id -> selected choice ids. Omitted entirely for a plain item. */
export type Selections = Record<string, string[]>;

/** The documented order line. Never carries a client price. */
export type OrderLineRequest = {
  menuItemId: string;
  quantity: number;
  selections?: Selections;
  notes?: string;
};

export type OrderRequest = { items: OrderLineRequest[] };

export type Validation = { ok: boolean; missing: string[]; invalid: string[] };

type Copy = { ar: string; en: string };

const LABELS: Record<string, Copy> = {
  customise: { ar: 'خصص طلبك', en: 'Customise your order' },
  required: { ar: 'مطلوب', en: 'Required' },
  optional: { ar: 'اختياري', en: 'Optional' },
  notes: { ar: 'ملاحظات', en: 'Notes' },
  notesHint: { ar: 'مثال: بدون سكر', en: 'e.g. no sugar' },
  total: { ar: 'الإجمالي', en: 'Total' },
  addToCart: { ar: 'أضف للسلة', en: 'Add to cart' },
  back: { ar: 'رجوع', en: 'Back' },
  chooseRequired: { ar: 'اختار كل الحاجات المطلوبة الأول', en: 'Choose every required option first' },
  soldOut: { ar: 'خلص حاليا', en: 'Sold out' },
  quantity: { ar: 'الكمية', en: 'Quantity' },
  unitPrice: { ar: 'سعر الوحدة', en: 'Unit price' },
  choices: { ar: 'الاختيارات', en: 'Choices' },
};

/** Arabic by default, English when the customer is reading English. */
export const menuLabel = (key: string, language: Language): string => {
  const entry = LABELS[key];
  if (!entry) return key;
  return language === 'en' ? entry.en : entry.ar;
};

/** maxSelections defaults to 1, which means single select. */
export const maxSelectable = (group: MenuChoiceGroup): number =>
  group.maxSelections === undefined ? 1 : group.maxSelections;

/** True for the one group that replaces the advertised price. */
export function isBasePriceGroup(group: MenuChoiceGroup): boolean {
  if (!group.required) return false;
  if (maxSelectable(group) !== 1) return false;
  if (group.choices.length === 0) return false;
  return group.choices.every(choice => typeof choice.pricePiastres === 'number');
}

export function basePriceGroup(dish: MenuDish): MenuChoiceGroup | undefined {
  return dish.choiceGroups.find(isBasePriceGroup);
}

export function findGroup(dish: MenuDish, groupId: string): MenuChoiceGroup | undefined {
  return dish.choiceGroups.find(group => group.id === groupId);
}

/** The selected choices of one group, in the order the group serves them. */
export function selectedChoices(group: MenuChoiceGroup, selections: Selections): MenuChoice[] {
  const ids = selections[group.id];
  if (!ids || ids.length === 0) return [];
  return group.choices.filter(choice => ids.indexOf(choice.id) >= 0);
}

/**
 * The unit price the served menu implies for this selection: the base-price
 * choice when the dish has a base-price group, plus every per-unit extra.
 * Display only — an order request never carries a price.
 */
export function unitPrice(dish: MenuDish, selections: Selections): number {
  const base = basePriceGroup(dish);
  let price = dish.pricePiastres;
  if (base) {
    const chosen = selectedChoices(base, selections)[0];
    if (chosen && typeof chosen.pricePiastres === 'number') price = chosen.pricePiastres;
  }
  for (const group of dish.choiceGroups) {
    if (base && group.id === base.id) continue;
    for (const choice of selectedChoices(group, selections)) {
      if (typeof choice.extraPiastres === 'number') price += choice.extraPiastres;
    }
  }
  return price;
}

export const lineTotal = (unit: number, quantity: number): number => unit * quantity;

const unique = (values: string[]): string[] => {
  const out: string[] = [];
  for (const value of values) if (out.indexOf(value) < 0) out.push(value);
  return out;
};

/**
 * Whether the selection may be submitted: every required group has a choice,
 * no group exceeds its limit, no duplicate ids, no id the group does not serve.
 */
export function validateSelections(dish: MenuDish, selections: Selections): Validation {
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const group of dish.choiceGroups) {
    const ids = selections[group.id];
    const picked = ids ? unique(ids) : [];
    if (ids && picked.length !== ids.length) invalid.push(group.id);
    if (picked.length > maxSelectable(group)) invalid.push(group.id);
    for (const id of picked) {
      if (!group.choices.some(choice => choice.id === id)) invalid.push(group.id);
    }
    if (group.required && picked.length === 0) missing.push(group.id);
  }
  for (const groupId of Object.keys(selections)) {
    if (!dish.choiceGroups.some(group => group.id === groupId)) invalid.push(groupId);
  }
  return { ok: missing.length === 0 && invalid.length === 0, missing: unique(missing), invalid: unique(invalid) };
}

/** The canonical selection: known ids only, sorted, empty groups dropped. */
export function normalizeSelections(dish: MenuDish, selections: Selections): Selections {
  const normalized: Selections = {};
  for (const group of dish.choiceGroups) {
    const ids = selections[group.id];
    if (!ids || ids.length === 0) continue;
    const kept = unique(ids.filter(id => group.choices.some(choice => choice.id === id))).sort();
    if (kept.length > 0) normalized[group.id] = kept;
  }
  return normalized;
}

/**
 * A cart line identity: the dish, its normalized selections and its notes. Two
 * Turkish coffees that differ only by size or by notes are different lines; two
 * identical ones are the same line and combine by quantity.
 */
export function variantKey(dishId: string, selections: Selections, notes?: string): string {
  const groups = Object.keys(selections).sort();
  const parts = groups.map(groupId => groupId + ':' + (selections[groupId] ?? []).slice().sort().join(','));
  return dishId + '|' + parts.join(';') + '|' + (notes ?? '').trim();
}

/** Labels of the selected choices, in the language being read. */
export function optionLabels(dish: MenuDish, selections: Selections, language: Language): string[] {
  const labels: string[] = [];
  for (const group of dish.choiceGroups) {
    for (const choice of selectedChoices(group, selections)) {
      labels.push(language === 'en' ? choice.labelEn : choice.labelAr);
    }
  }
  return labels;
}

/**
 * One documented order line. selections is omitted for a plain item (the
 * contract says to omit it, not to send an empty object) and notes is trimmed
 * and capped at the documented 500 characters.
 */
export function orderLine(
  menuItemId: string,
  quantity: number,
  selections: Selections,
  notes?: string,
): OrderLineRequest {
  const line: OrderLineRequest = {
    menuItemId,
    quantity: Math.min(99, Math.max(1, Math.trunc(quantity))),
  };
  const groups = Object.keys(selections).filter(groupId => (selections[groupId] ?? []).length > 0).sort();
  if (groups.length > 0) {
    const body: Selections = {};
    for (const groupId of groups) body[groupId] = (selections[groupId] ?? []).slice().sort();
    line.selections = body;
  }
  const note = (notes ?? '').trim();
  if (note.length > 0) line.notes = note.slice(0, 500);
  return line;
}

/** The documented request body: 1..50 lines, nothing else. */
export function orderRequest(lines: OrderLineRequest[]): OrderRequest {
  return { items: lines.slice(0, 50) };
}

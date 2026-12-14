import type { OrderStatus } from '../api';
import type { Language } from '../theme';

/**
 * Order tracking helpers for menu customization v1 (PR #64).
 *
 * The server now sends a lineId per order line, plus the snapshot of what was
 * chosen (selectedOptions with group and choice labels in both languages), the
 * notes and the per-unit additional charge. Rows written before that migration
 * keep their stored name and price and simply carry none of the added fields, so
 * every added field is optional here and nothing is inferred for them: a legacy
 * row shows the name and price it was bought at, and no invented options.
 */

export type OrderLineOption = {
  groupId: string;
  groupAr: string;
  groupEn: string;
  id: string;
  labelAr: string;
  labelEn: string;
  extraPiastres?: number;
  pricePiastres?: number;
};

export type OrderLine = {
  /** Added by the migration; absent on pre-migration rows. */
  lineId?: string;
  menuItemId: string;
  name: string;
  /** Added by the migration; null when the dish had no Arabic name. */
  nameAr?: string | null;
  quantity: number;
  unitPricePiastres: number;
  lineTotalPiastres: number;
  status: string;
  prepMinutes: number;
  prepStartedAt?: string | null;
  notes?: string | null;
  additionalPiastres?: number;
  selectedOptions?: OrderLineOption[];
};

/** The statuses this app localises, in the contract's own words. */
const ORDER_STATUSES: OrderStatus[] = ['placed', 'preparing', 'ready', 'served', 'cancelled'];

/**
 * True when a served line status is one this app has a sentence for.
 *
 * A row can carry a status a newer service introduced, and an unknown value is
 * printed exactly as served instead of being mapped to a sentence it does not
 * mean. The check is a real membership test, so no cast is involved.
 */
export function isOrderLineStatus(value: string): value is OrderStatus {
  return ORDER_STATUSES.some(status => status === value);
}

/**
 * A stable key for rendering and for tracking one line independently: the
 * served lineId when there is one, and a position-qualified fallback for a
 * pre-migration row that has none.
 */
export function lineKey(line: OrderLine, index: number): string {
  if (line.lineId && line.lineId.length > 0) return line.lineId;
  return line.menuItemId + '#' + String(index);
}

/** The Arabic name when the row has one and Arabic is being read. */
export function lineName(line: OrderLine, language: Language): string {
  if (language === 'ar' && line.nameAr && line.nameAr.length > 0) return line.nameAr;
  return line.name;
}

/** The chosen options as labels, in the language being read. */
export function lineOptions(line: OrderLine, language: Language): string[] {
  const options = line.selectedOptions;
  if (!options || options.length === 0) return [];
  return options.map(option => (language === 'en' ? option.labelEn : option.labelAr));
}

/** The option labels grouped under their group label, e.g. Size: Double. */
export function lineOptionGroups(
  line: OrderLine,
  language: Language,
): { group: string; choices: string[] }[] {
  const options = line.selectedOptions;
  if (!options || options.length === 0) return [];
  const order: string[] = [];
  const groups: Record<string, { group: string; choices: string[] }> = {};
  for (const option of options) {
    const label = language === 'en' ? option.groupEn : option.groupAr;
    const key = option.groupId + '|' + label;
    if (!groups[key]) {
      groups[key] = { group: label, choices: [] };
      order.push(key);
    }
    groups[key].choices.push(language === 'en' ? option.labelEn : option.labelAr);
  }
  return order.map(key => groups[key]);
}

/** Notes as written, or null when the row carries none. */
export function lineNote(line: OrderLine): string | null {
  const note = line.notes;
  if (!note) return null;
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The money a line is read from.
 *
 * A row written before the migration may have no served line total at all, so
 * the input is stated structurally rather than as a full OrderLine: the served
 * total wins whenever it is there, and nothing else is ever sent back.
 */
export type OrderLinePricing = {
  lineTotalPiastres?: number;
  unitPricePiastres: number;
  quantity: number;
};

/** The server's line total; falls back only when a row omits it. */
export function lineTotal(line: OrderLinePricing): number {
  if (typeof line.lineTotalPiastres === 'number') return line.lineTotalPiastres;
  return line.unitPricePiastres * line.quantity;
}

/** Per-unit extras the row was charged, if any. */
export function lineAdditional(line: OrderLine): number {
  return typeof line.additionalPiastres === 'number' ? line.additionalPiastres : 0;
}

import { request, tenantPath } from '../api';
import type { MenuDish } from './menu';

/**
 * The tenant menu route that serves choice groups.
 *
 * docs/api/menu-customization-v1.md puts the catalogue under /r/{slug}/v1, so the
 * menu this app customizes is GET /r/{slug}/v1/branches/{branch}/menu. The legacy
 * /v1/branches/{id}/menu keeps serving the single-restaurant screens with a
 * MenuItem, which carries no choiceGroups; this route serves the Dish, which does.
 * The response is the served array of available items.
 */
export const dishMenuPath = (slug: string, branchId: string): string =>
  tenantPath(slug, '/v1/branches/' + encodeURIComponent(branchId) + '/menu');

/**
 * The served dishes.
 *
 * A cursor page (items plus nextCursor) is accepted too, because the same
 * catalogue serves a paged list elsewhere; anything else is an empty menu rather
 * than an invented dish.
 */
export async function readDishMenu(
  slug: string,
  branchId: string,
  signal: AbortSignal,
): Promise<MenuDish[]> {
  const served = await request<MenuDish[] | { items?: MenuDish[] }>(dishMenuPath(slug, branchId), { signal });
  if (Array.isArray(served)) return served;
  if (served && Array.isArray(served.items)) return served.items;
  return [];
}

/**
 * Sold out right now: the item is not available, or it carries a soldOutUntil
 * instant the server has not passed yet. Nothing is inferred beyond that.
 */
export function isSoldOut(dish: MenuDish, now: number = Date.now()): boolean {
  if (!dish.available) return true;
  const until = dish.soldOutUntil;
  if (!until) return false;
  const at = Date.parse(until);
  return Number.isFinite(at) && at > now;
}

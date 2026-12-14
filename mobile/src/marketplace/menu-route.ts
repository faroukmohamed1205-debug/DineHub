import { ApiError, request, tenantPath } from '../api';
import type { MenuDish } from './menu';

/**
 * The tenant menu route that serves choice groups.
 *
 * docs/api/menu-customization-v1.md puts the catalogue under /r/{slug}/v1, so the
 * menu this app customizes is GET /r/{slug}/v1/branches/{branch}/menu. The legacy
 * /v1/branches/{id}/menu keeps serving the single-restaurant screens with a
 * MenuItem, which carries no choiceGroups; this route serves the Dish, which does.
 *
 * The route is cursor-paged, like every other tenant collection: `limit` defaults
 * to 50 and refuses anything above 100, `cursor` is the opaque `nextCursor` of the
 * page before it, and a page answers {items, nextCursor}. A menu is not a page,
 * though — a restaurant serves every dish it sells — so this module walks the
 * cursor to exhaustion instead of keeping the first answer.
 */

/** The route's own page bounds: page() defaults to 50 and refuses more than 100. */
export const MENU_PAGE_SIZE = 50;
export const MENU_MAX_PAGE_SIZE = 100;
/** A stop for a server that keeps handing out cursors; far past any real menu. */
export const MENU_MAX_PAGES = 200;

export const dishMenuPath = (slug: string, branchId: string): string =>
  tenantPath(slug, '/v1/branches/' + encodeURIComponent(branchId) + '/menu');

/** One served page: the items of this page and the cursor of the next one. */
export type DishMenuPage = { items?: MenuDish[]; nextCursor?: string | null };

/**
 * What one menu read produced.
 *
 * `dishes` is every dish that arrived, in the order the server served them, and
 * it is usable on its own: when a later page fails the dishes of the pages
 * before it stay, and `error` says that the menu is incomplete. An absent
 * `error` is the only thing that means the whole menu was read.
 */
export type MenuRead = { dishes: MenuDish[]; error?: unknown };

/** One page, asked for by cursor; null asks for the first page. */
export type MenuPageFetcher = (cursor: string | null) => Promise<MenuDish[] | DishMenuPage>;

/**
 * Walk the cursor pages of a menu.
 *
 * `stopped` is asked before every page, which is how a read for a restaurant the
 * customer already left stops at the page boundary instead of continuing to
 * fetch a menu nobody is looking at. Everything else here is about not lying:
 * a dish is only kept when it carries an id, a dish served twice is kept once,
 * an empty page ends the walk, and a cursor the server repeats is followed once.
 */
export async function collectDishMenu(
  fetchPage: MenuPageFetcher,
  stopped: () => boolean = () => false,
): Promise<MenuRead> {
  const dishes: MenuDish[] = [];
  const seen: Record<string, true> = {};
  const seenCursors: Record<string, true> = {};
  const add = (items: MenuDish[]): void => {
    for (const dish of items) {
      if (!dish || typeof dish.id !== 'string' || dish.id.length === 0) continue;
      if (seen[dish.id]) continue;
      seen[dish.id] = true;
      dishes.push(dish);
    }
  };

  let cursor: string | null = null;
  for (let page = 0; page < MENU_MAX_PAGES; page += 1) {
    if (stopped()) return { dishes };
    let served: MenuDish[] | DishMenuPage;
    try {
      served = await fetchPage(cursor);
    } catch (error) {
      // The pages that already arrived stay usable; the caller says the menu is
      // incomplete rather than showing an empty one.
      return { dishes, error };
    }
    if (Array.isArray(served)) {
      add(served);
      return { dishes };
    }
    if (!served || !Array.isArray(served.items)) {
      return { dishes, error: new ApiError('INVALID_REQUEST', 'المنيو اللي رجع من الخدمة مش مقروء.') };
    }
    add(served.items);
    const next = served.nextCursor;
    if (!next) return { dishes };
    // An empty page that still carries a cursor has nothing left to give: asking
    // again would only repeat it.
    if (served.items.length === 0) return { dishes };
    if (seenCursors[next]) return { dishes };
    seenCursors[next] = true;
    cursor = next;
  }
  return { dishes, error: new ApiError('INVALID_REQUEST', 'المنيو أكبر من إننا نقراه كله.') };
}

/**
 * The whole served menu of one branch.
 *
 * The first page asks for no cursor; every later page asks with the nextCursor
 * the page before it served. A failed first page answers with no dishes and the
 * error, so the screen can tell a network failure from a refusal.
 */
export function readDishMenu(
  slug: string,
  branchId: string,
  signal: AbortSignal,
  stopped: () => boolean = () => false,
): Promise<MenuRead> {
  return collectDishMenu(
    cursor => request<MenuDish[] | DishMenuPage>(dishMenuPath(slug, branchId), {
      signal,
      query: { limit: MENU_PAGE_SIZE, cursor: cursor === null ? undefined : cursor },
    }),
    stopped,
  );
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

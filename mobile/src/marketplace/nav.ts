import type { Branch, Mood, Reservation } from '../api';
import type { Search } from '../Discovery';

export type Tab = 'home' | 'explore' | 'bookings' | 'favorites' | 'profile';

/** The five tabs, with the labels the product asked for. */
export const TABS: { tab: Tab; labelKey: string }[] = [
  { tab: 'home', labelKey: 'nav.home' },
  { tab: 'explore', labelKey: 'nav.explore' },
  { tab: 'bookings', labelKey: 'nav.bookings' },
  { tab: 'favorites', labelKey: 'nav.favorites' },
  { tab: 'profile', labelKey: 'nav.profile' },
];

/**
 * How a restaurant is addressed.
 *
 * The public directory serves a slug and the tenant catalog only serves an id, so
 * the nav carries either. A screen must never invent the missing one: a listing
 * opened from the directory keeps its slug, and a restaurant opened from the
 * single-restaurant catalog keeps its id.
 */
export type RestaurantRef = { search?: Search } & (
  | { restaurantId: string; slug?: string }
  | { slug: string; restaurantId?: string }
);

export type MarketplaceNav = {
  openExplore: (options?: { query?: string; mood?: Mood }) => void;
  openRestaurant: (target: RestaurantRef) => void;
  /**
   * A branch menu. The slug is the tenant the branch belongs to, and it is what
   * the ordering routes are addressed under (/r/{slug}/v1/...), so a menu opened
   * from the directory keeps it and a menu opened from the id-only catalog
   * passes none rather than guessing one.
   */
  openMenu: (branchId: string, branchName: string, slug?: string) => void;
  /** One order, tracked under the restaurant that issued it. */
  openOrder?: (target: { slug: string; orderId: string }) => void;
  openStorefront: () => void;
  openBookings: () => void;
  openReservationList: () => void;
  openReservation: (reservation: Reservation) => void;
  openFavorites: () => void;
  openProfile: () => void;
  openLogin: () => void;
  reserve: (branch: Branch, search?: Search) => void;
  signOut: () => void;
};

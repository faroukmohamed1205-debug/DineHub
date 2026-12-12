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
 * What a marketplace screen may do. Every one of these lands on a screen that
 * already existed or on a marketplace screen; none of them talks to the API.
 */
export type MarketplaceNav = {
  openExplore: (options?: { query?: string; mood?: Mood }) => void;
  openRestaurant: (restaurantId: string) => void;
  openMenu: (branchId: string, branchName: string) => void;
  openStorefront: () => void;
  openBookings: () => void;
  openReservationList: () => void;
  openReservation: (reservation: Reservation) => void;
  openFavorites: () => void;
  openProfile: () => void;
  openLogin: () => void;
  /** Enters the existing table picker, so booking keeps its current behaviour. */
  reserve: (branch: Branch, search?: Search) => void;
  signOut: () => void;
};

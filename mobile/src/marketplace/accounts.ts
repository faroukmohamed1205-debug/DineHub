import { readAll, request, type Favorite, type MarketplaceBooking, type MarketplaceOrder, type Profile } from '../api';

/**
 * The customer's own routes. Every call needs the verified bearer the session
 * route issued; none of them may name an accountId or a tenantId, because the
 * session already decides whose records these are.
 */

/** GET /v1/me */
export const readProfile = (token: string, signal: AbortSignal) =>
  request<Profile>('/v1/me', { token, signal });

/** PATCH /v1/me — one or both of name (1..100 or null) and locale. */
export const saveProfile = (
  token: string,
  patch: { name?: string | null; locale?: 'ar' | 'en' },
  signal?: AbortSignal,
) => request<Profile>('/v1/me', { method: 'PATCH', token, body: patch, signal });

/** GET /v1/me/bookings — the caller's bookings across every restaurant. */
export const readBookings = (token: string, signal: AbortSignal) =>
  readAll<MarketplaceBooking>('/v1/me/bookings', { token, signal });

/** GET /v1/me/orders — the caller's orders across every restaurant. */
export const readOrders = (token: string, signal: AbortSignal) =>
  readAll<MarketplaceOrder>('/v1/me/orders', { token, signal });

/** GET /v1/me/favorites — ascending restaurantId. */
export const readFavorites = (token: string, signal: AbortSignal) =>
  readAll<Favorite>('/v1/me/favorites', { token, signal });

/** POST /v1/me/favorites — idempotent. */
export const addFavorite = (token: string, restaurantId: string) =>
  request<Favorite>('/v1/me/favorites', { method: 'POST', token, body: { restaurantId } });

/** DELETE /v1/me/favorites/{restaurantId} — 204 even when it was not there. */
export const removeFavorite = (token: string, restaurantId: string) =>
  request<void>('/v1/me/favorites/' + encodeURIComponent(restaurantId), { method: 'DELETE', token });

/** DELETE /v1/me/account — 204, and the service revokes the sessions. */
export const deleteAccount = (token: string) =>
  request<void>('/v1/me/account', { method: 'DELETE', token });

import { ApiError, readPage, request, type DirectoryTag, type Profile } from '../api';

/**
 * Capability is decided by what the server actually serves, never by a literal.
 *
 * The contract says both flags default off and that a disabled operation answers
 * 404 *after* authorization, so a 404 is the honest signal for "not enabled".
 * Anything that is not a definite answer stays 'unknown': the UI then says it
 * could not check, instead of claiming a feature works or is missing.
 */
export type DirectoryState = 'available' | 'flag-off' | 'unknown';
/** 401 means the route answered but this session is not a verified account one. */
export type AccountsState = 'available' | 'flag-off' | 'session-unverified' | 'unknown';
export type FeatureState = 'available' | 'unavailable' | 'unknown';

export type Feature =
  | 'directory'
  | 'accounts'
  | 'favorites'
  | 'profile'
  | 'bookings'
  | 'orders'
  | 'cuisine'
  | 'priceRange'
  | 'openingStatus'
  | 'coverPhotos'
  | 'nearby'
  | 'restaurantDescription'
  | 'ratings'
  | 'reviews'
  | 'cancellationPolicy'
  | 'notificationPreferences'
  | 'privacySettings';

export type Features = Record<Feature, FeatureState>;

/**
 * Map the two probes onto every feature the screens ask about.
 *
 * Ratings, reviews, the cancellation policy, notification preferences and
 * privacy settings have no route in the contract, so they stay unavailable and
 * the screens print the honest "not available yet" row. Ratings in particular
 * are never synthesized: the directory serves `rating: null` until verified
 * visits support a summary, and a pill renders that null as empty.
 */
export function featuresFrom(directory: DirectoryState, accounts: AccountsState): Features {
  const directoryState: FeatureState =
    directory === 'available' ? 'available' : directory === 'unknown' ? 'unknown' : 'unavailable';
  const accountsState: FeatureState =
    accounts === 'available' ? 'available' : accounts === 'unknown' ? 'unknown' : 'unavailable';
  // Favorites need BOTH the account routes and the directory (docs/api/marketplace-v1.md).
  const favorites: FeatureState = directoryState === 'available' && accountsState === 'available'
    ? 'available'
    : directoryState === 'unknown' || accountsState === 'unknown'
      ? 'unknown'
      : 'unavailable';
  return {
    directory: directoryState,
    accounts: accountsState,
    favorites,
    profile: accountsState,
    bookings: accountsState,
    orders: accountsState,
    cuisine: directoryState,
    priceRange: directoryState,
    openingStatus: directoryState,
    coverPhotos: directoryState,
    nearby: directoryState,
    restaurantDescription: directoryState,
    ratings: 'unavailable',
    reviews: 'unavailable',
    cancellationPolicy: 'unavailable',
    notificationPreferences: 'unavailable',
    privacySettings: 'unavailable',
  };
}

/** Before any probe has answered: nothing is claimed either way. */
export const unknownFeatures = (): Features => featuresFrom('unknown', 'unknown');

export const enabled = (features: Features, feature: Feature) => features[feature] === 'available';
/** True while the answer is not known yet, so a screen can wait instead of denying. */
export const pending = (features: Features, feature: Feature) => features[feature] === 'unknown';

/** Every feature name, derived so it can never drift from the map above. */
export const FEATURES = Object.keys(unknownFeatures()) as Feature[];

export function directoryStateOf(error: unknown): DirectoryState {
  if (error instanceof ApiError && error.code === 'NOT_FOUND') return 'flag-off';
  return 'unknown';
}

export function accountsStateOf(error: unknown): AccountsState {
  if (error instanceof ApiError) {
    if (error.code === 'NOT_FOUND') return 'flag-off';
    if (error.code === 'UNAUTHENTICATED') return 'session-unverified';
  }
  return 'unknown';
}

/**
 * GET /v1/directory/areas is public, cheap and carries no Authorization header.
 * 200 means the directory is served (even with nothing published yet); 404 means
 * the flag is off.
 */
export async function probeDirectory(signal: AbortSignal): Promise<DirectoryState> {
  try {
    await readPage<DirectoryTag>('/v1/directory/areas', { signal, query: { pageSize: 1 } });
    return 'available';
  } catch (error) {
    return directoryStateOf(error);
  }
}

/**
 * GET /v1/me needs a verified account session. Without a token there is nothing
 * to probe, so the answer is 'unknown' rather than a guess about the server.
 */
export async function probeAccounts(token: string | undefined, signal: AbortSignal): Promise<AccountsState> {
  if (!token) return 'unknown';
  try {
    await request<Profile>('/v1/me', { token, signal });
    return 'available';
  } catch (error) {
    return accountsStateOf(error);
  }
}

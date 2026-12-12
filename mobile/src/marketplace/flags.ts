export type Feature =
  | 'cuisine'
  | 'priceRange'
  | 'openingStatus'
  | 'ratings'
  | 'reviews'
  | 'coverPhotos'
  | 'nearby'
  | 'restaurantDescription'
  | 'cancellationPolicy'
  | 'customerProfile'
  | 'notificationPreferences'
  | 'privacySettings';

/**
 * Every flag here guards something docs/api-contract.md does not serve yet.
 *
 * A flag left false means the screen never presents the feature as working: it
 * either hides the section or shows an explicit "not available yet" row. Nothing
 * in this app calls a route that does not exist, and no response shape is
 * invented. When the backend lands the endpoint, flip the flag and fill in the
 * section that is already scaffolded behind it.
 */
export const features: Record<Feature, boolean> = {
  // GET /v1/restaurants returns { id, name } only: there is no cuisine field.
  cuisine: false,
  // No price band on Restaurant or Branch. Dish prices exist, but averaging them
  // into a restaurant-level band would be a derived claim, not a served fact.
  priceRange: false,
  // Branch carries no service hours; availability is advisory per slot only.
  openingStatus: false,
  // No rating route, so RatingPill always renders its honest empty label.
  ratings: false,
  // No review route.
  reviews: false,
  // No image URL on Restaurant or Branch. The tenant theme carries a logo only,
  // and that logo belongs to the tenant, not to an arbitrary restaurant row.
  coverPhotos: false,
  // No coordinates, no distance and no city field: the location control picks an
  // area out of the real branch addresses that are already loaded.
  nearby: false,
  // No description field on Restaurant.
  restaurantDescription: false,
  // Branch serves depositPiastres only; no cancellation policy text.
  cancellationPolicy: false,
  // The session principal carries a phone number and nothing else.
  customerProfile: false,
  // No notification preferences route.
  notificationPreferences: false,
  // No privacy settings route.
  privacySettings: false,
};

export const enabled = (feature: Feature): boolean => features[feature];

import type { DirectoryRestaurant } from '../api';
import { enabled, pending, type Features } from './flags';

/**
 * What the customer's own menu entry point may show.
 *
 * The storefront used to be a second ordering implementation: its own cart, its
 * own client-computed total and its own legacy order body, which could not
 * express a required choice. It is now a resolver for the one ordering path, so
 * the decision it makes is worth stating once and testing without a renderer:
 *
 *  - the directory flag is decided by what the server serves, never by a
 *    literal: an unknown answer waits, and a flag the server reported off is
 *    reported as unavailable instead of being retried forever;
 *  - a listing without a slug cannot be ordered (the tenant routes are addressed
 *    /r/{slug}/v1/...), so it is treated as nothing to order rather than guessed;
 *  - a read failure keeps its own state, so a network failure shows the offline
 *    screen and anything else shows the error screen, both with a retry.
 */
export type Storefront =
  /** One published listing that can be ordered, with the slug its routes need. */
  | { state: 'orderable'; listing: DirectoryRestaurant }
  /** The capability probe has not answered yet: nothing is claimed. */
  | { state: 'checking' }
  /** The server reported the directory off. */
  | { state: 'unavailable' }
  /** The directory answered, but serves nothing that can be ordered. */
  | { state: 'empty' }
  /** The listing read is still on its way. */
  | { state: 'loading' }
  /** The listing read failed; `network` picks the offline screen from the error one. */
  | { state: 'error'; network: boolean };

export type StorefrontInput = {
  features: Features;
  /** True while the first capability answer for this session is on its way. */
  checking: boolean;
  /** The served listings, or undefined while the read has not answered. */
  listings?: DirectoryRestaurant[];
  /** The code of the read's failure, when it failed. */
  errorCode?: string;
};

/** The one state the storefront may render, from what the server answered. */
export function resolveStorefront(input: StorefrontInput): Storefront {
  const { features, checking, listings, errorCode } = input;
  if (errorCode !== undefined) return { state: 'error', network: errorCode === 'NETWORK' };
  if (!enabled(features, 'directory')) {
    return pending(features, 'directory') || checking ? { state: 'checking' } : { state: 'unavailable' };
  }
  if (listings === undefined) return { state: 'loading' };
  for (const listing of listings) {
    if (listing.slug.length > 0 && listing.branchId.length > 0) return { state: 'orderable', listing };
  }
  return { state: 'empty' };
}

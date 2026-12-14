import { useCallback } from 'react';
import type { DirectoryRestaurant } from './api';
import { useRead } from './hooks';
import { pick, readDirectory } from './marketplace/catalog';
import { useCapabilities } from './marketplace/capabilities';
import { useCopy } from './marketplace/copy';
import { enabled } from './marketplace/flags';
import { MEmpty, MError, MLoading, MOffline, T } from './marketplace/kit';
import { menuText } from './marketplace/menu-copy';
import { useMarketplace } from './marketplace/provider';
import { OrderableMenu } from './marketplace/screens/OrderableMenu';
import { resolveStorefront } from './marketplace/storefront';
import { View } from 'react-native';

const NO_LISTINGS: DirectoryRestaurant[] = [];

/**
 * The customer's own menu entry point.
 *
 * It used to be a second ordering implementation: its own `Record<string, number>`
 * cart, its own client-computed total, and its own legacy
 * POST /v1/reservations/{id}/orders body `{items: [{menuItemId, quantity}]}`,
 * which cannot express a required choice — so a Turkish coffee could only ever be
 * ordered at its base price, and the same app had two different answers to "add
 * this to my order".
 *
 * There is now one ordering path. This screen resolves which restaurant the
 * customer's storefront belongs to and hands the whole ordering body to
 * OrderableMenu: the served choice groups, the variant cart, the send action and
 * the order it answers with. The listing's slug is what the tenant routes are
 * addressed under, so a listing without one is not guessed at — the screen says
 * so and points at the directory, and the storefront keeps its own mood filter
 * over the mood tags the served rows carry.
 *
 * Direct restaurant links and the marketplace's own navigation are untouched:
 * the storefront is still its own screen, and a sent order is followed through
 * the nav the app already has.
 */
export function GuestMenu({
  token,
  onBook,
  onTrack,
}: {
  token?: string;
  onBook: () => void;
  /** Where a sent order is followed; the storefront's only way out to tracking. */
  onTrack?: (target: { slug: string; orderId: string }) => void;
}) {
  const { app } = useMarketplace();
  const { t, language } = useCopy();
  const { features, checking } = useCapabilities();
  const directory = enabled(features, 'directory');
  const load = useCallback(
    (signal: AbortSignal) => (directory ? readDirectory({}, signal) : Promise.resolve(NO_LISTINGS)),
    [directory],
  );
  const read = useRead(load, 120000);
  const view = resolveStorefront({
    features,
    checking,
    listings: directory ? read.data : undefined,
    errorCode: directory && read.error !== undefined ? (read.code ?? 'UNKNOWN') : undefined,
  });

  if (view.state === 'orderable') {
    const listing = view.listing;
    return (
      <OrderableMenu
        slug={listing.slug}
        branchId={listing.branchId}
        branchName={pick(listing.name, language)}
        token={token}
        moodFilter
        onTrack={orderId => onTrack?.({ slug: listing.slug, orderId })}
      />
    );
  }

  if (view.state === 'loading' || view.state === 'checking') return <MLoading />;

  if (view.state === 'error') {
    const retry = read.refresh;
    return view.network ? <MOffline onRetry={retry} /> : <MError onRetry={retry} />;
  }

  return (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{menuText('storefront.title', language)}</T>
      <MEmpty
        title={view.state === 'unavailable'
          ? menuText('storefront.unavailable', language)
          : menuText('storefront.empty', language)}
        body={t('profile.signInPrompt')}
        action={t('nav.explore')}
        onAction={onBook}
      />
    </View>
  );
}

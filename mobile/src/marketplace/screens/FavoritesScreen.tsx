import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { DirectoryRestaurant } from '../../api';
import { useRead } from '../../hooks';
import { indexByRestaurantId, pick, readDirectory } from '../catalog';
import { useCapabilities } from '../capabilities';
import { useCopy } from '../copy';
import { enabled } from '../flags';
import { legacyCandidates } from '../favorites-store';
import { useFavorites } from '../favorites';
import { MButton, MCard, MEmpty, MLoading, MRow, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';

/**
 * Favorites, owned by the signed-in customer.
 *
 * The list is GET /v1/me/favorites, so it follows the account rather than the
 * device. The three non-list states are honest ones: still checking, the server
 * does not serve the routes (both flags are needed), or nobody is signed in.
 * Names come from the public directory; when a listing is not published the row
 * shows the slug the service returned instead of a made-up name.
 *
 * The old device-global list is never adopted silently: it is offered here for
 * an explicit import of the entries that still exist, or deletion.
 */
export function FavoritesScreen({ nav }: { nav: MarketplaceNav }) {
  const { app, language } = useMarketplace();
  const { t } = useCopy();
  const { features } = useCapabilities();
  const favorites = useFavorites();
  const [note, setNote] = useState<string>();
  const [importing, setImporting] = useState(false);
  const directory = enabled(features, 'directory');

  const load = useCallback(
    (signal: AbortSignal) => directory
      ? readDirectory({}, signal)
      : Promise.resolve<DirectoryRestaurant[]>([]),
    [directory],
  );
  const listings = useRead(load, 60000);
  const index = useMemo(() => indexByRestaurantId(listings.data ?? []), [listings.data]);

  const legacy = favorites.legacy.items;
  const candidates = legacyCandidates(legacy, listings.data ?? []);

  const importLegacy = async () => {
    setImporting(true);
    try {
      const added = await favorites.legacy.importAll(candidates);
      setNote(added > 0
        ? t('favorites.legacyImported', { count: added })
        : t('favorites.legacyNoMatch'));
    } finally {
      setImporting(false);
    }
  };

  if (favorites.mode === 'signed-out') {
    return (
      <MEmpty
        title={t('state.signInTitle')}
        body={t('state.signInBody')}
        action={t('common.signIn')}
        onAction={nav.openLogin}
      />
    );
  }

  if (!favorites.ready || favorites.mode === 'checking') {
    return <MLoading label={t('state.checkingTitle')} />;
  }

  if (favorites.mode === 'unavailable') {
    return (
      <MEmpty
        title={t('state.notAvailableTitle')}
        body={t('state.notAvailableBody')}
        action={t('common.retry')}
        onAction={favorites.refresh}
      />
    );
  }

  return (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{t('favorites.title')}</T>
      <T tone="caption" muted>{t('favorites.savedToAccount')}</T>
      {note ? <T tone="caption">{note}</T> : null}

      {favorites.items.length === 0 ? (
        <MEmpty
          title={t('favorites.emptyTitle')}
          body={t('favorites.emptyBody')}
          action={t('nav.explore')}
          onAction={() => nav.openExplore()}
        />
      ) : favorites.items.map(item => {
        const listing = index[item.restaurantId];
        return (
          <MCard key={item.restaurantId}>
            <T tone="heading">{listing ? pick(listing.name, language) : item.slug}</T>
            {listing ? <T tone="caption" muted>{pick(listing.area, language)}</T> : null}
            <MRow style={{ flexWrap: 'wrap' }}>
              <MButton
                label={t('favorites.open')}
                onPress={() => nav.openRestaurant({ restaurantId: item.restaurantId, slug: item.slug })}
              />
              <MButton
                label={t('favorites.remove')}
                variant="secondary"
                disabled={favorites.busy}
                onPress={() => { void favorites.remove(item.restaurantId); }}
              />
            </MRow>
          </MCard>
        );
      })}

      {legacy.length > 0 ? (
        <MCard>
          <T tone="heading">{t('favorites.legacyTitle', { count: legacy.length })}</T>
          <T tone="caption" muted>{t('favorites.legacyBody')}</T>
          <MRow style={{ flexWrap: 'wrap' }}>
            <MButton
              label={t('favorites.legacyImport')}
              disabled={importing || candidates.length === 0}
              onPress={() => { void importLegacy(); }}
            />
            <MButton
              label={t('favorites.legacyDiscard')}
              variant="secondary"
              disabled={importing}
              onPress={() => { void favorites.legacy.discard(); }}
            />
          </MRow>
        </MCard>
      ) : null}
    </View>
  );
}

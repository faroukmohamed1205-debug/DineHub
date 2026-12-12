import { useCallback } from 'react';
import { View } from 'react-native';
import { useRead } from '../../hooks';
import { areaOf, readCatalog } from '../catalog';
import { useCopy } from '../copy';
import { useFavorites } from '../favorites';
import { MButton, MCard, MEmpty, MLoading, MRow, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';

/**
 * Favorites.
 *
 * There is no favorites endpoint, so the list is the one the provider keeps on
 * this device and the screen says so. The area under each name is read from the
 * branch address already in the catalog; a restaurant whose branch could not be
 * read simply shows no area.
 */
export function FavoritesScreen({ nav }: { nav: MarketplaceNav }) {
  const { app } = useMarketplace();
  const { t } = useCopy();
  const favorites = useFavorites();

  const catalogLoad = useCallback((signal: AbortSignal) => readCatalog(signal), []);
  const catalog = useRead(catalogLoad, 60000);

  const areaFor = (restaurantId: string) => {
    const entry = (catalog.data ?? []).find(item => item.restaurant.id === restaurantId);
    const branch = entry?.branches[0];
    if (!branch || !branch.address) return undefined;
    return areaOf(branch.address) || branch.address;
  };

  if (!favorites.ready) return <MLoading />;

  if (favorites.list.length === 0) {
    return (
      <MEmpty
        title={t('favorites.empty')}
        body={t('favorites.emptyBody')}
        action={t('nav.explore')}
        onAction={() => nav.openExplore()}
      />
    );
  }

  return (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{t('favorites.title')}</T>
      <T tone="caption" muted>{t('favorites.deviceNote')}</T>

      {favorites.list.map(favorite => {
        const area = areaFor(favorite.id);
        return (
          <MCard key={favorite.id}>
            <T tone="heading">{favorite.name}</T>
            {area ? <T tone="caption" muted>{area}</T> : null}
            <MRow style={{ flexWrap: 'wrap' }}>
              <MButton
                label={t('favorites.open')}
                onPress={() => nav.openRestaurant(favorite.id)}
              />
              <MButton
                label={t('common.remove')}
                variant="secondary"
                onPress={() => favorites.remove(favorite.id)}
              />
            </MRow>
          </MCard>
        );
      })}
    </View>
  );
}

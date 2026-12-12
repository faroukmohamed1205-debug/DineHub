import { useCallback } from 'react';
import { Image, View } from 'react-native';
import { menuCopy, money, type MenuItem } from '../../api';
import { useRead } from '../../hooks';
import { readMenu } from '../catalog';
import { useCopy } from '../copy';
import { MBadge, MButton, MCard, MEmpty, MError, MLoading, MOffline, MRow, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';

const NO_ITEMS: MenuItem[] = [];

/**
 * A branch menu, read from the served menu route.
 *
 * Prices are printed from pricePiastres with the existing money() helper, so the
 * amount is exactly what the API returned. Ordering is not started here: the
 * pre-order flow already lives on the Booking screen, so this screen says where
 * it happens instead of pretending to take an order.
 */
export function MenuScreen({
  branchId,
  branchName,
  nav,
}: {
  branchId: string;
  branchName: string;
  nav: MarketplaceNav;
}) {
  const { app } = useMarketplace();
  const { t, language } = useCopy();
  const load = useCallback((signal: AbortSignal) => readMenu(branchId, signal), [branchId]);
  const menu = useRead(load, 60000);
  const items = menu.data ?? NO_ITEMS;

  return (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{t('restaurant.menu')}</T>
      <T tone="caption" muted>{branchName}</T>

      {!menu.data && !menu.error ? <MLoading /> : null}
      {menu.error && menu.code === 'NETWORK' ? <MOffline onRetry={menu.refresh} /> : null}
      {menu.error && menu.code !== 'NETWORK' ? <MError body={menu.error} onRetry={menu.refresh} /> : null}
      {menu.data && items.length === 0 ? <MEmpty title={t('menu.empty')} body={t('explore.noResultsBody')} /> : null}

      {items.map(item => {
        const copy = menuCopy(item, language);
        return (
          <MCard key={item.id}>
            {item.imageUrl ? (
              <Image
                accessibilityLabel={item.name}
                source={{ uri: item.imageUrl }}
                style={{ height: 120, borderRadius: app.radius.lg, resizeMode: 'cover' }}
              />
            ) : null}
            <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <T tone="heading" style={{ flexShrink: 1 }}>{item.name}</T>
              <T>{money(item.pricePiastres, language)}</T>
            </MRow>
            {copy.tagline ? <T tone="caption" muted>{copy.tagline}</T> : null}
            {copy.story ? <T tone="caption" muted>{copy.story}</T> : null}
            <MBadge
              label={item.available ? t('menu.itemAvailable') : t('menu.itemUnavailable')}
              tone={item.available ? 'success' : 'neutral'}
            />
          </MCard>
        );
      })}

      <T tone="caption" muted>{t('menu.preorderNote')}</T>
      <MButton label={t('nav.bookings')} variant="secondary" onPress={nav.openBookings} />
    </View>
  );
}

import { AssetImage } from '../AssetImage';
import { useCallback, useMemo } from 'react';
import { View } from 'react-native';
import { menuCopy, money, type MenuItem } from '../../api';
import { useRead } from '../../hooks';
import { readMenu } from '../catalog';
import { useCopy } from '../copy';
import { MBadge, MButton, MCard, MEmpty, MError, MLoading, MOffline, MRow, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import { VirtualList } from '../VirtualList';
import { OrderableMenu } from './OrderableMenu';

const NO_ITEMS: MenuItem[] = [];

/**
 * A branch menu, read from the served menu route.
 *
 * Prices are printed from pricePiastres with the existing money() helper, so the
 * amount is exactly what the API returned.
 *
 * When the branch came from the public directory it also carries its tenant
 * slug, and then ordering is handed to OrderableMenu: the choice groups, the
 * variant cart and the send action all address /r/{slug}/v1/... with the
 * customer's own session. Without a slug the screen keeps printing the catalog
 * menu and says where ordering happens, because the tenant routes cannot be
 * called without knowing the restaurant — and a slug is never guessed from an id.
 *
 * Both branches are a VirtualList: OrderableMenu owns its own list, and the
 * catalog menu below is one too, so a long menu never mounts every row. Neither
 * sits inside the shell's ScrollView (see App.tsx), because a list nested in a
 * ScrollView cannot virtualize.
 */
export function MenuScreen({
  branchId,
  branchName,
  slug,
  token,
  nav,
}: {
  branchId: string;
  branchName: string;
  slug?: string;
  token?: string;
  nav: MarketplaceNav;
}) {
  const { app } = useMarketplace();
  const { t, language } = useCopy();
  const load = useCallback(
    (signal: AbortSignal) => (slug ? Promise.resolve(NO_ITEMS) : readMenu(branchId, signal)),
    [branchId, slug],
  );
  const menu = useRead(load, 60000);
  const items = menu.data ?? NO_ITEMS;

  const renderItem = useCallback((item: MenuItem) => {
    const copy = menuCopy(item, language);
    return (
      <MCard>
        {item.imageUrl ? (
          <AssetImage
            accessibilityLabel={item.name}
            uri={item.imageUrl}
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
  }, [app.radius.lg, language, t]);
  const keyOfItem = useCallback((item: MenuItem) => item.id, []);
  const contentStyle = useMemo(
    () => ({ padding: app.spacing.lg, gap: app.spacing.md }),
    [app.spacing.lg, app.spacing.md],
  );

  if (slug) {
    return (
      <OrderableMenu
        slug={slug}
        branchId={branchId}
        branchName={branchName}
        token={token}
        onTrack={orderId => nav.openOrder?.({ slug, orderId })}
      />
    );
  }

  return (
    <VirtualList
      items={items}
      keyFor={keyOfItem}
      renderItem={renderItem}
      header={(
        <View style={{ gap: app.spacing.md }}>
          <T tone="title">{t('restaurant.menu')}</T>
          <T tone="caption" muted>{branchName}</T>

          {!menu.data && !menu.error ? <MLoading /> : null}
          {menu.error && menu.code === 'NETWORK' ? <MOffline onRetry={menu.refresh} /> : null}
          {menu.error && menu.code !== 'NETWORK' ? <MError body={menu.error} onRetry={menu.refresh} /> : null}
          {menu.data && items.length === 0 ? <MEmpty title={t('menu.empty')} body={t('explore.noResultsBody')} /> : null}
        </View>
      )}
      footer={(
        <View style={{ gap: app.spacing.md }}>
          <T tone="caption" muted>{t('menu.preorderNote')}</T>
          <MButton label={t('nav.bookings')} variant="secondary" onPress={nav.openBookings} />
        </View>
      )}
      contentStyle={contentStyle}
      keyboardShouldPersistTaps="handled"
    />
  );
}

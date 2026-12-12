import { Pressable, Text, View } from 'react-native';
import type { Branch, Restaurant } from '../api';
import { useCopy } from './copy';
import { MBadge, MButton, MCard, MRating, T } from './kit';
import { useMarketplace } from './provider';

/**
 * A restaurant card built only from what the API actually serves: the name, the
 * branch address, a verified rating when one exists and the real free-table
 * count for the searched window.
 *
 * Cuisine, price band, cover photo, distance and opening status are all missing
 * from the contract, so the card shows none of them. The cover is a monogram
 * block, not a fake photograph, and the rating pill renders its honest
 * "no rating yet" label.
 */
export function RestaurantCard({
  restaurant,
  branch,
  tables,
  favorite,
  onOpen,
  onToggleFavorite,
}: {
  restaurant: Restaurant;
  branch?: Branch;
  /** undefined: not asked yet. null: asked, could not be read. */
  tables?: number | null;
  favorite: boolean;
  onOpen: () => void;
  onToggleFavorite: () => void;
}) {
  const { app } = useMarketplace();
  const { t, numerals } = useCopy();
  const monogram = restaurant.name.trim().slice(0, 1) || '·';

  return (
    <MCard>
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          height: 120,
          borderRadius: app.radius.lg,
          backgroundColor: app.colors.surfaceAlt,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 40, fontWeight: '700', color: app.colors.accent }}>{monogram}</Text>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: app.spacing.sm }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={restaurant.name}
          onPress={onOpen}
          style={{ flexShrink: 1, minHeight: app.touchTarget, justifyContent: 'center' }}
        >
          <T tone="heading">{restaurant.name}</T>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={favorite ? t('home.removeFavorite') : t('home.saveFavorite')}
          accessibilityState={{ selected: favorite }}
          onPress={onToggleFavorite}
          hitSlop={8}
          style={{ minWidth: app.touchTarget, minHeight: app.touchTarget, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ fontSize: 20, color: favorite ? app.colors.accent : app.colors.textMuted }}>
            {favorite ? '\u2665' : '\u2661'}
          </Text>
        </Pressable>
      </View>

      {branch && branch.address ? <T tone="caption" muted>{branch.address}</T> : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: app.spacing.sm, flexWrap: 'wrap' }}>
        <MRating rating={null} />
        {tables === undefined ? null : tables === null ? (
          <MBadge label={t('card.availabilityUnknown')} />
        ) : tables > 0 ? (
          <MBadge label={t('card.tablesFree', { count: numerals(tables) })} tone="success" />
        ) : (
          <MBadge label={t('card.noTables')} tone="warning" />
        )}
      </View>

      {favorite ? <T tone="caption" muted>{t('home.savedOnDevice')}</T> : null}
      <MButton label={t('restaurant.reserve')} onPress={onOpen} variant="secondary" />
    </MCard>
  );
}

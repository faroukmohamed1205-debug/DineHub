import { brandLogo } from './brand';
import { AssetImage } from './AssetImage';
import { Pressable, Text, View } from 'react-native';
import { money } from '../api';
import { pick, type RestaurantCardModel } from './catalog';
import { useCopy } from './copy';
import { MBadge, MButton, MCard, MPriceRange, MRating, T } from './kit';
import { useMarketplace } from './provider';

/**
 * A restaurant card built only from what the service serves.
 *
 * From the public directory that is the bilingual name and description, the area
 * and city tags, the cuisine tag, the price band, the opening status, the real
 * rating (null until verified-visit summaries exist, never synthesised), the
 * deposit the branch charges and, when a branch is known, the free-table count
 * for the searched window. From the single-restaurant catalog it is the name and
 * the branch address, with the directory-only fields left null.
 *
 * Distance, discounts and photographs are not in the contract, so the cover is a
 * monogram block and nothing is invented to fill the gaps.
 */
export function RestaurantCard({
  card,
  tables,
  favorite,
  onOpen,
  onToggleFavorite,
}: {
  card: RestaurantCardModel;
  /** undefined: not asked yet. null: asked, could not be read. */
  tables?: number | null;
  favorite: boolean;
  onOpen: () => void;
  onToggleFavorite: () => void;
}) {
  const { app } = useMarketplace();
  const { t, language, numerals } = useCopy();
  const name = pick(card.name, language);
  const logo = brandLogo(card.slug, card.logoUrl);
  const monogram = name.trim().slice(0, 1) || '\u00b7';
  const level = card.priceRange === null ? null : (card.priceRange as 1 | 2 | 3 | 4);
  const place = [
    card.area ? pick(card.area, language) : '',
    card.city ? pick(card.city, language) : '',
  ].filter(value => value.length > 0).join(' \u00b7 ');

  return (
    <MCard>
      {logo ? (
        <AssetImage
          accessibilityLabel={name}
          uri={logo}
          style={{ width: 64, height: 64, borderRadius: 32, resizeMode: 'contain', backgroundColor: app.colors.surfaceAlt }}
        />
      ) : (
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
      )}

      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: app.spacing.sm }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          onPress={onOpen}
          style={{ flexShrink: 1, minHeight: app.touchTarget, justifyContent: 'center' }}
        >
          <T tone="heading">{name}</T>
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

      {card.description ? (
        <T tone="caption" muted numberOfLines={2}>{pick(card.description, language)}</T>
      ) : null}
      {place.length > 0 ? <T tone="caption" muted>{place}</T> : null}
      {card.address ? <T tone="caption" muted>{card.address}</T> : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: app.spacing.sm, flexWrap: 'wrap' }}>
        <MPriceRange level={level} />
        <MRating rating={card.rating ? card.rating.average : null} reviews={card.rating?.count} />
        {card.openNow === null ? null : (
          <MBadge
            label={t(card.openNow ? 'card.openNow' : 'card.closedNow')}
            tone={card.openNow ? 'success' : 'neutral'}
          />
        )}
        {card.cuisine ? <MBadge label={pick(card.cuisine, language)} /> : null}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: app.spacing.sm, flexWrap: 'wrap' }}>
        {tables === undefined ? null : tables === null ? (
          <MBadge label={t('card.freeTablesUnknown')} />
        ) : tables > 0 ? (
          <MBadge label={t('card.freeTables', { count: numerals(tables) })} tone="success" />
        ) : (
          <MBadge label={t('card.noTables')} tone="warning" />
        )}
        <T tone="caption" muted>
          {card.depositPiastres > 0
            ? t('card.deposit', { amount: money(card.depositPiastres, language) })
            : t('card.noDeposit')}
        </T>
      </View>

      <MButton label={t('restaurant.reserve')} onPress={onOpen} variant="secondary" />
    </MCard>
  );
}

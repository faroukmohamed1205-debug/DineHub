import { useCallback, useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { digits, menuCopy, money, type Branch, type Slot, type Table } from '../../api';
import { useRead } from '../../hooks';
import {
  formatLocalDateTime,
  nextSlot,
  readAvailability,
  readCatalog,
  readMenu,
  slotFromLocal,
  type CatalogEntry,
} from '../catalog';
import { useCopy } from '../copy';
import { useFavorites } from '../favorites';
import { Field } from '../Field';
import { enabled } from '../flags';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, MRating, MSection, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';

const NO_ENTRIES: CatalogEntry[] = [];
const NO_BRANCHES: Branch[] = [];
const NO_TABLES: Table[] = [];

/**
 * The restaurant profile.
 *
 * Everything on this screen is served: the name, the branch addresses, the
 * deposit the branch charges, the tables the availability route returns for the
 * chosen window and the first dishes of the branch menu. Description, opening
 * hours, verified reviews and the cancellation policy have no endpoint, so each
 * one is gated by its flag and prints the honest "not served yet" line instead
 * of an invented value.
 *
 * The cover is a monogram block rather than a photograph because no image is
 * served for a restaurant; the only image the service has is the tenant logo,
 * and it is shown only when the catalog holds exactly one restaurant, where
 * that logo unambiguously belongs to it.
 */
export function RestaurantScreen({ restaurantId, nav }: { restaurantId: string; nav: MarketplaceNav }) {
  const { app } = useMarketplace();
  const { t, language, numerals, formatDate, formatTime } = useCopy();
  const favorites = useFavorites();

  const catalogLoad = useCallback((signal: AbortSignal) => readCatalog(signal), []);
  const catalog = useRead(catalogLoad, 60000);
  const entries = catalog.data ?? NO_ENTRIES;
  const entry = entries.find(item => item.restaurant.id === restaurantId);
  const branches = entry ? entry.branches : NO_BRANCHES;
  const [chosenBranchId, setChosenBranchId] = useState<string>();
  const selected = branches.find(branch => branch.id === chosenBranchId) ?? branches[0];

  const [when, setWhen] = useState(() => formatLocalDateTime(nextSlot().startAt));
  const [party, setParty] = useState('2');
  const [applied, setApplied] = useState<{ slot: Slot; partySize: number }>(() => ({ slot: nextSlot(), partySize: 2 }));
  const [invalid, setInvalid] = useState<string>();

  const apply = () => {
    const slot = slotFromLocal(when);
    const size = Number(digits(party).trim());
    if (!slot || Date.parse(slot.startAt) <= Date.now()) {
      setInvalid('explore.invalidWhen');
      return;
    }
    if (!Number.isInteger(size) || size < 1 || size > 32767) {
      setInvalid('explore.invalidParty');
      return;
    }
    setInvalid(undefined);
    setApplied({ slot, partySize: size });
  };

  const availabilityLoad = useCallback(
    (signal: AbortSignal) => (selected
      ? readAvailability(selected, applied.slot, applied.partySize, undefined, signal)
      : Promise.resolve(NO_TABLES)),
    [selected, applied],
  );
  const availability = useRead(availabilityLoad, 30000);

  const menuLoad = useCallback(
    (signal: AbortSignal) => (selected ? readMenu(selected.id, signal) : Promise.resolve([])),
    [selected],
  );
  const menu = useRead(menuLoad, 60000);
  const preview = (menu.data ?? []).slice(0, 4);

  if (!catalog.data && !catalog.error) return <MLoading />;
  if (catalog.error) {
    return catalog.code === 'NETWORK'
      ? <MOffline onRetry={catalog.refresh} />
      : <MError body={catalog.error} onRetry={catalog.refresh} />;
  }
  if (!entry) return <MEmpty title={t('restaurant.notFound')} body={t('explore.noResultsBody')} />;
  if (!selected) return <MEmpty title={t('restaurant.noBranches')} body={t('explore.noResultsBody')} />;

  const monogram = entry.restaurant.name.trim().slice(0, 1) || '\u00b7';
  const favourite = favorites.has(entry.restaurant.id);
  const mapUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(selected.address);

  return (
    <View style={{ gap: app.spacing.lg }}>
      <MCard>
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            height: 140,
            borderRadius: app.radius.lg,
            backgroundColor: app.colors.surfaceAlt,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <T tone="display" color={app.colors.accent}>{monogram}</T>
        </View>

        <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <MRow style={{ flexShrink: 1 }}>
            {entries.length === 1 && app.logoUrl ? (
              <Image
                accessibilityLabel={entry.restaurant.name}
                source={{ uri: app.logoUrl }}
                style={{ width: 48, height: 48, borderRadius: 24, resizeMode: 'contain' }}
              />
            ) : null}
            <T tone="title">{entry.restaurant.name}</T>
          </MRow>
          <MRating rating={null} />
        </MRow>

        <MButton
          label={favourite ? t('home.removeFavorite') : t('home.saveFavorite')}
          variant="secondary"
          onPress={() => favorites.toggle({ id: entry.restaurant.id, name: entry.restaurant.name })}
        />
        {favourite ? <T tone="caption" muted>{t('home.savedOnDevice')}</T> : null}

        {branches.length > 1 ? (
          <>
            <T tone="label">{t('restaurant.chooseBranch')}</T>
            <MRow style={{ flexWrap: 'wrap' }}>
              {branches.map(branch => (
                <MChip
                  key={branch.id}
                  label={branch.name}
                  selected={branch.id === selected.id}
                  onPress={() => setChosenBranchId(branch.id)}
                />
              ))}
            </MRow>
          </>
        ) : (
          <T tone="caption" muted>{t('restaurant.branch') + ': ' + selected.name}</T>
        )}

        <T tone="label">{t('restaurant.address')}</T>
        {selected.address ? <T>{selected.address}</T> : <T tone="caption" muted>{t('restaurant.noAddress')}</T>}
        {selected.address ? (
          <MButton
            label={t('restaurant.directions')}
            variant="secondary"
            onPress={() => { void Linking.openURL(mapUrl).catch(() => undefined); }}
          />
        ) : null}
      </MCard>

      <MCard>
        <T tone="heading">{t('restaurant.tables')}</T>
        <T tone="caption" muted>{t('restaurant.pickSlot')}</T>
        <MRow style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field
            label={t('explore.partySize')}
            value={party}
            onChangeText={setParty}
            keyboardType="number-pad"
            placeholder={t('explore.partyHint')}
          />
          <Field
            label={t('explore.date') + ' / ' + t('explore.time')}
            value={when}
            onChangeText={setWhen}
            autoCapitalize="none"
            placeholder={t('explore.whenHint')}
          />
        </MRow>
        {invalid ? <T tone="caption" color={app.colors.danger}>{t(invalid)}</T> : null}
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip label={t('explore.apply')} selected onPress={apply} />
        </MRow>
        <T tone="caption" muted>
          {formatDate(applied.slot.startAt, selected.timeZone) + ' \u00b7 ' + formatTime(applied.slot.startAt, selected.timeZone)}
        </T>

        {!availability.data && !availability.error ? <MLoading /> : null}
        {availability.error ? <T tone="caption" muted>{t('card.availabilityUnknown')}</T> : null}
        {availability.data && availability.data.length === 0 ? (
          <T tone="caption" muted>{t('restaurant.noTables')}</T>
        ) : null}
        {availability.data && availability.data.length > 0 ? (
          <MRow style={{ flexWrap: 'wrap' }}>
            {availability.data.map(table => (
              <MChip key={table.id} label={table.label + ' \u00b7 ' + numerals(table.capacity)} />
            ))}
          </MRow>
        ) : null}

        <MButton
          label={t('restaurant.reserve')}
          onPress={() => nav.reserve(selected, { slot: applied.slot, partySize: applied.partySize })}
        />
        <MButton
          label={t('restaurant.viewMenu')}
          variant="secondary"
          onPress={() => nav.openMenu(selected.id, selected.name)}
        />
      </MCard>

      <MCard>
        <T tone="heading">{t('restaurant.depositPolicy')}</T>
        <T>{selected.depositPiastres > 0 ? money(selected.depositPiastres, language) : t('restaurant.noDeposit')}</T>
      </MCard>

      <MCard>
        <T tone="heading">{t('restaurant.about')}</T>
        {enabled('restaurantDescription') ? null : <T tone="caption" muted>{t('restaurant.soonDescription')}</T>}
        {enabled('openingStatus') ? null : <T tone="caption" muted>{t('restaurant.soonHours')}</T>}
        {enabled('cancellationPolicy') ? null : <T tone="caption" muted>{t('restaurant.soonCancellation')}</T>}
        {enabled('reviews') ? null : <T tone="caption" muted>{t('restaurant.soonReviews')}</T>}
      </MCard>

      <MSection
        title={t('restaurant.menuPreview')}
        action={t('common.seeAll')}
        onAction={() => nav.openMenu(selected.id, selected.name)}
      />
      {!menu.data && !menu.error ? <MLoading /> : null}
      {menu.error ? <T tone="caption" muted>{t('card.availabilityUnknown')}</T> : null}
      {menu.data && preview.length === 0 ? <T tone="caption" muted>{t('menu.empty')}</T> : null}
      {preview.map(item => {
        const copy = menuCopy(item, language);
        return (
          <MCard key={item.id}>
            <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <T tone="heading" style={{ flexShrink: 1 }}>{item.name}</T>
              <T>{money(item.pricePiastres, language)}</T>
            </MRow>
            {copy.tagline ? <T tone="caption" muted>{copy.tagline}</T> : null}
            <MBadge
              label={item.available ? t('menu.itemAvailable') : t('menu.itemUnavailable')}
              tone={item.available ? 'success' : 'neutral'}
            />
          </MCard>
        );
      })}
    </View>
  );
}

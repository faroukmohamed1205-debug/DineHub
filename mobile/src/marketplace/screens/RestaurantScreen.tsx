import { AssetImage } from '../AssetImage';
import { useCallback, useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import {
  digits,
  menuCopy,
  money,
  type Bilingual,
  type Branch,
  type DirectoryHours,
  type DirectoryRating,
  type DirectoryRestaurant,
  type Slot,
  type Table,
} from '../../api';
import { useRead } from '../../hooks';
import {
  WEEKDAYS,
  formatLocalDateTime,
  hoursLabel,
  nextSlot,
  pick,
  readAvailability,
  readBranch,
  readCatalog,
  readDirectoryDetail,
  readMenu,
  slotFromLocal,
  weekdayIndex,
  type CatalogEntry,
} from '../catalog';
import { useCapabilities } from '../capabilities';
import { useCopy } from '../copy';
import { useFavorites } from '../favorites';
import { Field } from '../Field';
import { enabled } from '../flags';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MPriceRange, MRow, MRating, MSection, T } from '../kit';
import { menuText } from '../menu-copy';
import type { MarketplaceNav, RestaurantRef } from '../nav';
import { useMarketplace } from '../provider';

const NO_ENTRIES: CatalogEntry[] = [];
const NO_BRANCHES: Branch[] = [];
const NO_TABLES: Table[] = [];

/**
 * The restaurant profile.
 *
 * With the directory served, the profile is GET /v1/directory/restaurants/{slug}:
 * the bilingual name and description, the area, city and cuisine tags, the price
 * band, the seven Monday-first opening intervals in the venue's own timezone, the
 * openNow the server computed, the deposit, the logo and cover when they exist and
 * the rating, which is null until verified-visit summaries exist and is then shown
 * as served. The branch object for the booking flow comes from the public branch
 * route, and the tables and menu from the existing tenant routes.
 *
 * A 404 on the detail route is genuinely ambiguous in this contract, because a
 * disabled feature answers 404 after authorization too: the screen says the
 * restaurant is not available and does not guess which of the two it was.
 *
 * The menu entry point passes the restaurant's tenant slug along with the branch,
 * because the ordering routes are addressed /r/{slug}/v1/... and only the profile
 * knows which restaurant this is. A profile opened from the id-only catalog has no
 * slug to give, and then none is invented.
 *
 * The favourite button hands that same slug to the favourites provider, because a
 * guest list stores the restaurant the directory serves: a signed-out customer on
 * a profile with no slug gets the honest line instead of a tap that saves nothing.
 *
 * Cancellation policy and reviews have no route, so both keep their flag and print
 * the honest line rather than an invented policy or a synthesised rating.
 */
export function RestaurantScreen({ target, nav }: { target: RestaurantRef; nav: MarketplaceNav }) {
  const { app, language } = useMarketplace();
  const { t, numerals, formatDate, formatTime } = useCopy();
  const { features } = useCapabilities();
  const favorites = useFavorites();
  const directory = enabled(features, 'directory');
  const slug = 'slug' in target ? target.slug : undefined;
  const requestedId = 'restaurantId' in target ? target.restaurantId : undefined;
  const guest = favorites.mode === 'signed-out';

  const detailLoad = useCallback(
    (signal: AbortSignal) => (directory && slug
      ? readDirectoryDetail(slug, signal)
      : Promise.resolve<DirectoryRestaurant | null>(null)),
    [directory, slug],
  );
  const detail = useRead(detailLoad, 120000);

  const catalogLoad = useCallback(
    (signal: AbortSignal) => (!directory && requestedId ? readCatalog(signal) : Promise.resolve(NO_ENTRIES)),
    [directory, requestedId],
  );
  const catalog = useRead(catalogLoad, 60000);
  const entry = (catalog.data ?? NO_ENTRIES).find(item => item.restaurant.id === requestedId);

  const branchLoad = useCallback(
    (signal: AbortSignal) => (detail.data ? readBranch(detail.data, signal) : Promise.resolve<Branch | null>(null)),
    [detail.data],
  );
  const branch = useRead(branchLoad, 120000);

  const branches = useMemo<Branch[]>(() => {
    if (directory) return branch.data ? [branch.data] : NO_BRANCHES;
    return entry ? entry.branches : NO_BRANCHES;
  }, [directory, branch.data, entry]);

  const [chosenBranchId, setChosenBranchId] = useState<string>();
  const selected = branches.find(candidate => candidate.id === chosenBranchId) ?? branches[0];

  const [when, setWhen] = useState(() => formatLocalDateTime(nextSlot().startAt));
  const [party, setParty] = useState('2');
  const [applied, setApplied] = useState<{ slot: Slot; partySize: number }>(() => ({ slot: nextSlot(), partySize: 2 }));
  const [invalid, setInvalid] = useState<string>();

  const apply = () => {
    const next = slotFromLocal(when);
    const size = Number(digits(party).trim());
    if (!next || Date.parse(next.startAt) <= Date.now()) {
      setInvalid('explore.invalidWhen');
      return;
    }
    if (!Number.isInteger(size) || size < 1 || size > 32767) {
      setInvalid('explore.invalidParty');
      return;
    }
    setInvalid(undefined);
    setApplied({ slot: next, partySize: size });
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

  const source = directory ? detail : catalog;
  const name: Bilingual | undefined = detail.data
    ? detail.data.name
    : entry
      ? { ar: entry.restaurant.name, en: entry.restaurant.name }
      : undefined;
  const restaurantId = detail.data ? detail.data.restaurantId : requestedId;

  if (!source.data && !source.error) return <MLoading />;
  if (source.error) {
    if (source.code === 'NETWORK') return <MOffline onRetry={source.refresh} />;
    if (source.code === 'NOT_FOUND') {
      return <MEmpty title={t('restaurant.notFound')} body={t('state.staleBody')} />;
    }
    return <MError body={source.error} onRetry={source.refresh} />;
  }
  if (!name) return <MEmpty title={t('restaurant.notFound')} body={t('state.staleBody')} />;
  if (!selected) return <MEmpty title={t('restaurant.noBranches')} body={t('explore.noResultsBody')} />;

  const hours: DirectoryHours[] | null = detail.data ? detail.data.hours : null;
  const rating: DirectoryRating = detail.data ? detail.data.rating : null;
  const priceRange = detail.data ? detail.data.priceRange : null;
  const openNow = detail.data ? detail.data.openNow : null;
  const depositPiastres = detail.data ? detail.data.depositPiastres : selected.depositPiastres;
  const timeZone = detail.data?.timeZone ?? selected.timeZone;
  const title = pick(name, language);
  const monogram = title.trim().slice(0, 1) || '\u00b7';
  const favourite = restaurantId ? favorites.has(restaurantId) : false;
  const canToggle = restaurantId !== undefined && !(guest && slug === undefined);
  const mapUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(selected.address);
  const today = weekdayIndex(timeZone);
  const place = detail.data
    ? [pick(detail.data.area, language), pick(detail.data.city, language)].filter(value => value.length > 0).join(' \u00b7 ')
    : '';

  return (
    <View style={{ gap: app.spacing.lg }}>
      <MCard>
        {detail.data?.coverUrl ? (
          <AssetImage
            accessibilityLabel={title}
            uri={detail.data.coverUrl}
            style={{ height: 140, borderRadius: app.radius.lg, resizeMode: 'cover', backgroundColor: app.colors.surfaceAlt }}
          />
        ) : (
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
        )}

        <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <MRow style={{ flexShrink: 1 }}>
            {detail.data?.logoUrl ? (
              <AssetImage
                accessibilityLabel={title}
                uri={detail.data.logoUrl}
                style={{ width: 48, height: 48, borderRadius: 24, resizeMode: 'contain' }}
              />
            ) : null}
            <T tone="title">{title}</T>
          </MRow>
          <MRating rating={rating ? rating.average : null} reviews={rating?.count} />
        </MRow>

        {detail.data?.description ? <T tone="caption" muted>{pick(detail.data.description, language)}</T> : null}
        {place.length > 0 ? <T tone="caption" muted>{place}</T> : null}
        <MRow style={{ flexWrap: 'wrap' }}>
          <MPriceRange level={priceRange} />
          {detail.data?.cuisine ? <MBadge label={pick(detail.data.cuisine, language)} /> : null}
          {openNow === null ? null : (
            <MBadge label={t(openNow ? 'card.openNow' : 'card.closedNow')} tone={openNow ? 'success' : 'neutral'} />
          )}
          {detail.data?.available === false ? <MBadge label={t('card.notBookable')} tone="warning" /> : null}
        </MRow>

        {canToggle && restaurantId ? (
          <MButton
            label={favourite ? t('home.removeFavorite') : t('home.saveFavorite')}
            variant="secondary"
            onPress={() => { void favorites.toggle(restaurantId, slug); }}
          />
        ) : null}
        {restaurantId !== undefined && !canToggle ? (
          <T tone="caption" muted>{menuText('favorites.needListing', language)}</T>
        ) : null}
        {favourite ? (
          <T tone="caption" muted>
            {guest ? menuText('favorites.savedToDevice', language) : t('favorites.savedToAccount')}
          </T>
        ) : null}

        {branches.length > 1 ? (
          <>
            <T tone="label">{t('restaurant.chooseBranch')}</T>
            <MRow style={{ flexWrap: 'wrap' }}>
              {branches.map(candidate => (
                <MChip
                  key={candidate.id}
                  label={candidate.name}
                  selected={candidate.id === selected.id}
                  onPress={() => setChosenBranchId(candidate.id)}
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

      {hours ? (
        <MCard>
          <T tone="heading">{t('restaurant.hours')}</T>
          {WEEKDAYS.map((day, index) => {
            const interval = hours[index] ?? null;
            return (
              <MRow key={day.en} style={{ justifyContent: 'space-between' }}>
                <T tone="caption" muted={index !== today}>
                  {language === 'en' ? day.en : day.ar}
                  {index === today ? ' \u00b7 ' + t('restaurant.today') : ''}
                </T>
                <T tone="caption" muted={index !== today}>{hoursLabel(interval, language)}</T>
              </MRow>
            );
          })}
        </MCard>
      ) : (
        <MCard>
          <T tone="heading">{t('restaurant.hours')}</T>
          <T tone="caption" muted>{t('restaurant.soonHours')}</T>
        </MCard>
      )}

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
          {formatDate(applied.slot.startAt, timeZone ?? undefined) + ' \u00b7 ' + formatTime(applied.slot.startAt, timeZone ?? undefined)}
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
          onPress={() => nav.openMenu(selected.id, selected.name, slug)}
        />
      </MCard>

      <MCard>
        <T tone="heading">{t('restaurant.depositPolicy')}</T>
        <T>{depositPiastres > 0 ? money(depositPiastres, language) : t('restaurant.noDeposit')}</T>
      </MCard>

      <MCard>
        <T tone="heading">{t('restaurant.about')}</T>
        {detail.data?.description ? <T>{pick(detail.data.description, language)}</T> : (
          <T tone="caption" muted>{t('restaurant.soonDescription')}</T>
        )}
        {enabled(features, 'cancellationPolicy') ? null : <T tone="caption" muted>{t('restaurant.soonCancellation')}</T>}
        {rating ? null : <T tone="caption" muted>{t('restaurant.soonReviews')}</T>}
      </MCard>

      <MSection
        title={t('restaurant.menuPreview')}
        action={t('common.seeAll')}
        onAction={() => nav.openMenu(selected.id, selected.name, slug)}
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

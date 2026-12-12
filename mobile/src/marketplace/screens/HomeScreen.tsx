import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { list, type DirectoryRestaurant, type DirectoryTag, type Reservation } from '../../api';
import { useRead } from '../../hooks';
import {
  areaOf,
  cardFromListing,
  cardFromTenant,
  freeTablesFor,
  indexBySlug,
  lookupBranch,
  nextSlot,
  pick,
  readAreas,
  readAvailabilityByBranchId,
  readCatalog,
  readDirectory,
  type AvailabilityByBranch,
  type CatalogEntry,
  type RestaurantCardModel,
} from '../catalog';
import { useCapabilities } from '../capabilities';
import { useCopy } from '../copy';
import { enabled, pending } from '../flags';
import { useFavorites } from '../favorites';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, MSearchBar, MSection, T } from '../kit';
import { ATMOSPHERE, atmosphereKey } from '../moods';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import { RestaurantCard } from '../RestaurantCard';
import {
  bookingStatusKey,
  bookingStatusTone,
  pickUpcoming,
  pickUpcomingBooking,
  readHistory,
  statusKey,
  statusTone,
  type History,
} from '../reservations';

const NO_LISTINGS: DirectoryRestaurant[] = [];
const NO_ENTRIES: CatalogEntry[] = [];
const NO_TAGS: DirectoryTag[] = [];
const NO_RESERVATIONS: Reservation[] = [];
const NO_HISTORY: History = { bookings: [], orders: [] };

/** The `{ entry?, branch? }` shape lookupBranch returns, named once. */
type BookingFacts = ReturnType<typeof lookupBranch>;

/**
 * Home: the marketplace front door.
 *
 * With the directory flag on, every card comes from GET /v1/directory/restaurants
 * and the area control from GET /v1/directory/areas, so an unpublished or
 * suspended restaurant simply is not there. With the directory flag off the app
 * keeps the single-restaurant catalog it has always had, so a tenant that only
 * runs the accounts flag still gets a working front door. While the capability is
 * still unknown the screen says it is checking rather than guessing either way.
 *
 * The next-booking card reads the unified GET /v1/me/bookings when the account
 * routes are served and falls back to the tenant's own reservations otherwise.
 * "Nearby by distance" is not offered at all: the contract has no distance.
 */
export function HomeScreen({ token, nav }: { token?: string; nav: MarketplaceNav }) {
  const { app, language } = useMarketplace();
  const { t, numerals, formatDate, formatTime } = useCopy();
  const { features } = useCapabilities();
  const favorites = useFavorites();
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<string | undefined>(undefined);
  const [areaOpen, setAreaOpen] = useState(false);

  const directory = enabled(features, 'directory');
  const bookingsOn = enabled(features, 'bookings');
  const slot = useMemo(() => nextSlot(), []);

  const listingsLoad = useCallback(
    (signal: AbortSignal) => (directory ? readDirectory({}, signal) : Promise.resolve(NO_LISTINGS)),
    [directory],
  );
  const listings = useRead(listingsLoad, 60000);

  const legacyLoad = useCallback(
    (signal: AbortSignal) => (directory ? Promise.resolve(NO_ENTRIES) : readCatalog(signal)),
    [directory],
  );
  const legacy = useRead(legacyLoad, 60000);

  const areasLoad = useCallback(
    (signal: AbortSignal) => (directory ? readAreas(signal) : Promise.resolve(NO_TAGS)),
    [directory],
  );
  const tags = useRead(areasLoad, 300000);

  const cards = useMemo<RestaurantCardModel[]>(
    () => (directory
      ? (listings.data ?? NO_LISTINGS).map(cardFromListing)
      : (legacy.data ?? NO_ENTRIES).map(cardFromTenant)),
    [directory, listings.data, legacy.data],
  );

  const areaOptions = useMemo(() => (directory
    ? (tags.data ?? NO_TAGS).map(tag => ({ value: tag.slug, label: pick(tag, language) }))
    : Array.from(new Set(
      (legacy.data ?? NO_ENTRIES)
        .flatMap(entry => entry.branches.map(branch => areaOf(branch.address)))
        .filter(value => value.length > 0),
    )).map(value => ({ value, label: value }))), [directory, tags.data, legacy.data, language]);

  const visible = useMemo(
    () => cards.filter(card => !area || (directory ? card.area?.slug === area : (card.address ?? '').includes(area))),
    [cards, area, directory],
  );

  const branchIds = useMemo(
    () => visible
      .map(card => card.branchId)
      .filter((value): value is string => Boolean(value))
      .slice(0, 6),
    [visible],
  );
  const availabilityLoad = useCallback(
    (signal: AbortSignal) => (branchIds.length > 0
      ? readAvailabilityByBranchId(branchIds, slot, 2, undefined, signal)
      : Promise.resolve<AvailabilityByBranch>({})),
    [branchIds, slot],
  );
  const availability = useRead(availabilityLoad, 60000);

  const historyLoad = useCallback(
    (signal: AbortSignal) => (token && bookingsOn ? readHistory(token, signal) : Promise.resolve(NO_HISTORY)),
    [token, bookingsOn],
  );
  const history = useRead(historyLoad, 30000);
  const unified = useMemo(() => pickUpcomingBooking(history.data?.bookings ?? []), [history.data]);
  const bySlug = useMemo(() => indexBySlug(listings.data ?? NO_LISTINGS), [listings.data]);
  const upcomingListing = unified ? bySlug[unified.slug] : undefined;

  const reservationsLoad = useCallback(
    (signal: AbortSignal) => (token && !bookingsOn
      ? list<Reservation>('/v1/reservations', { token, signal })
      : Promise.resolve(NO_RESERVATIONS)),
    [token, bookingsOn],
  );
  const reservations = useRead(reservationsLoad, 30000);
  const upcoming = useMemo(() => pickUpcoming(reservations.data ?? NO_RESERVATIONS), [reservations.data]);
  const facts = useMemo<BookingFacts>(
    () => (upcoming ? lookupBranch(legacy.data ?? NO_ENTRIES, upcoming.branchId) : {}),
    [upcoming, legacy.data],
  );

  const source = directory ? listings : legacy;
  const checking = pending(features, 'directory') && !source.data;
  const loading = !checking && !source.data && !source.error;
  const bookable = visible.filter(card => {
    const count = card.branchId ? freeTablesFor(card.branchId, availability.data) : null;
    return count !== null && count > 0;
  });

  const renderCards = (list: RestaurantCardModel[]) => list.map(card => (
    <RestaurantCard
      key={card.key}
      card={card}
      tables={card.branchId ? freeTablesFor(card.branchId, availability.data) : undefined}
      favorite={favorites.has(card.restaurantId)}
      onOpen={() => nav.openRestaurant({ restaurantId: card.restaurantId, slug: card.slug ?? undefined })}
      onToggleFavorite={() => { void favorites.toggle(card.restaurantId); }}
    />
  ));

  return (
    <View style={{ gap: app.spacing.lg }}>
      <View style={{ gap: app.spacing.sm }}>
        <T tone="display">{t('app.name')}</T>
        <T tone="caption" muted>{t('home.greeting')}</T>
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip
            label={area ? (areaOptions.find(option => option.value === area)?.label ?? area) : t('home.allAreas')}
            selected={Boolean(area)}
            onPress={() => setAreaOpen(open => !open)}
          />
          <T tone="caption" muted>{t('explore.area')}</T>
        </MRow>
        {areaOpen ? (
          <MRow style={{ flexWrap: 'wrap' }}>
            <MChip label={t('home.allAreas')} selected={!area} onPress={() => { setArea(undefined); setAreaOpen(false); }} />
            {areaOptions.map(option => (
              <MChip
                key={option.value}
                label={option.label}
                selected={area === option.value}
                onPress={() => { setArea(option.value); setAreaOpen(false); }}
              />
            ))}
          </MRow>
        ) : null}
        <MSearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={t('explore.search')}
          onSubmit={() => nav.openExplore({ query })}
        />
        <MRow style={{ flexWrap: 'wrap' }}>
          {ATMOSPHERE.map(mood => (
            <MChip key={mood} label={t(atmosphereKey(mood))} onPress={() => nav.openExplore({ mood })} />
          ))}
        </MRow>
      </View>

      {token && bookingsOn && unified ? (
        <MCard>
          <T tone="heading">{t('home.upcoming')}</T>
          <T>{upcomingListing ? pick(upcomingListing.name, language) : unified.slug}</T>
          <T>
            {formatDate(unified.startsAt, upcomingListing?.timeZone) +
              ' \u00b7 ' +
              formatTime(unified.startsAt, upcomingListing?.timeZone)}
          </T>
          <MRow style={{ flexWrap: 'wrap' }}>
            <MBadge label={t(bookingStatusKey[unified.status])} tone={bookingStatusTone[unified.status]} />
            <T tone="caption" muted>{t('bookings.party', { count: numerals(unified.partySize) })}</T>
          </MRow>
          <MButton label={t('common.details')} variant="secondary" onPress={nav.openBookings} />
        </MCard>
      ) : null}

      {token && !bookingsOn && upcoming ? (
        <MCard>
          <T tone="heading">{t('home.upcoming')}</T>
          {facts.entry ? <T>{facts.entry.restaurant.name}</T> : null}
          {facts.branch ? <T tone="caption" muted>{facts.branch.name}</T> : null}
          <T>
            {formatDate(upcoming.slot.startAt, facts.branch?.timeZone) +
              ' \u00b7 ' +
              formatTime(upcoming.slot.startAt, facts.branch?.timeZone)}
          </T>
          <MRow style={{ flexWrap: 'wrap' }}>
            <MBadge label={t(statusKey[upcoming.status])} tone={statusTone[upcoming.status]} />
            <T tone="caption" muted>{t('bookings.party', { count: numerals(upcoming.partySize) })}</T>
          </MRow>
          <MButton label={t('common.details')} variant="secondary" onPress={() => nav.openReservation(upcoming)} />
        </MCard>
      ) : null}
      {token && !bookingsOn && !upcoming ? <T tone="caption" muted>{t('home.noUpcoming')}</T> : null}

      {checking ? <MLoading label={t('state.checkingTitle')} /> : null}
      {loading ? <MLoading /> : null}
      {source.error && source.code === 'NETWORK' ? <MOffline onRetry={source.refresh} /> : null}
      {source.error && source.code !== 'NETWORK' ? <MError body={source.error} onRetry={source.refresh} /> : null}
      {source.data && visible.length === 0 ? (
        <MEmpty
          title={t(directory ? 'home.emptyTitle' : 'explore.noResultsTitle')}
          body={t(directory ? 'home.emptyBody' : 'explore.noResultsBody')}
        />
      ) : null}

      {bookable.length > 0 ? (
        <View style={{ gap: app.spacing.md }}>
          <MSection title={t('home.availableNow')} />
          {renderCards(bookable)}
        </View>
      ) : null}

      {visible.length > 0 ? (
        <View style={{ gap: app.spacing.md }}>
          <MSection title={t('home.restaurants')} action={t('nav.explore')} onAction={() => nav.openExplore({ query })} />
          {renderCards(visible)}
        </View>
      ) : null}
    </View>
  );
}

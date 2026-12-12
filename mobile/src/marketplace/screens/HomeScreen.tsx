import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { list, type Reservation } from '../../api';
import { useRead } from '../../hooks';
import { areaOf, freeTables, lookupBranch, nextSlot, readAvailabilityByBranch, readCatalog } from '../catalog';
import { useCopy } from '../copy';
import { useFavorites } from '../favorites';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, MSearchBar, MSection, T } from '../kit';
import { ATMOSPHERE, atmosphereKey } from '../moods';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import { RestaurantCard } from '../RestaurantCard';
import { pickUpcoming, statusKey, statusTone } from '../reservations';

const NO_RESERVATIONS: Reservation[] = [];

/** `{ entry?, branch? }` — the shape lookupBranch returns, named once. */
type BookingFacts = ReturnType<typeof lookupBranch>;

/**
 * Home: the marketplace front door.
 *
 * Every list here is built from served data. The area control exists because
 * there is no geolocation or city field: it offers the areas that appear in the
 * branch addresses already loaded. "Nearby by distance" is not offered at all.
 */
export function HomeScreen({ token, nav }: { token?: string; nav: MarketplaceNav }) {
  const { app } = useMarketplace();
  const { t, numerals, formatDate, formatTime } = useCopy();
  const favorites = useFavorites();
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<string | undefined>(undefined);
  const [areaOpen, setAreaOpen] = useState(false);

  const catalogLoad = useCallback((signal: AbortSignal) => readCatalog(signal), []);
  const catalog = useRead(catalogLoad, 60000);
  const slot = useMemo(() => nextSlot(), []);
  const branches = useMemo(() => (catalog.data ?? []).flatMap(entry => entry.branches), [catalog.data]);
  const availabilityLoad = useCallback(
    (signal: AbortSignal) => readAvailabilityByBranch(branches, slot, 2, undefined, signal),
    [branches, slot],
  );
  const availability = useRead(availabilityLoad, 60000);

  const reservationsLoad = useCallback(
    (signal: AbortSignal) => (token ? list<Reservation>('/v1/reservations', { token, signal }) : Promise.resolve(NO_RESERVATIONS)),
    [token],
  );
  const reservations = useRead(reservationsLoad, 30000);
  const upcoming = useMemo(() => pickUpcoming(reservations.data ?? NO_RESERVATIONS), [reservations.data]);
  const facts = useMemo<BookingFacts>(
    () => (upcoming ? lookupBranch(catalog.data ?? [], upcoming.branchId) : {}),
    [upcoming, catalog.data],
  );

  const areas = useMemo(
    () => Array.from(new Set(branches.map(branch => areaOf(branch.address)).filter(value => value.length > 0))),
    [branches],
  );
  const entries = useMemo(() => {
    const all = catalog.data ?? [];
    if (!area) return all;
    return all.filter(entry => entry.branches.some(branch => areaOf(branch.address) === area));
  }, [catalog.data, area]);
  const bookable = useMemo(
    () => entries.filter(entry => (freeTables(entry, availability.data) ?? 0) > 0),
    [entries, availability.data],
  );
  const loading = !catalog.data && !catalog.error;

  const cards = (list: typeof entries) => list.map(entry => (
    <RestaurantCard
      key={entry.restaurant.id}
      restaurant={entry.restaurant}
      branch={entry.branches[0]}
      tables={availability.data ? freeTables(entry, availability.data) : undefined}
      favorite={favorites.has(entry.restaurant.id)}
      onOpen={() => nav.openRestaurant(entry.restaurant.id)}
      onToggleFavorite={() => favorites.toggle({ id: entry.restaurant.id, name: entry.restaurant.name })}
    />
  ));

  return (
    <View style={{ gap: app.spacing.lg }}>
      <View style={{ gap: app.spacing.sm }}>
        <T tone="display">{t('app.name')}</T>
        <T tone="caption" muted>{t('home.greeting')}</T>
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip
            label={area ?? t('home.allAreas')}
            selected={Boolean(area)}
            onPress={() => setAreaOpen(open => !open)}
          />
          <T tone="caption" muted>{t('explore.area')}</T>
        </MRow>
        {areaOpen ? (
          <MRow style={{ flexWrap: 'wrap' }}>
            <MChip label={t('home.allAreas')} selected={!area} onPress={() => { setArea(undefined); setAreaOpen(false); }} />
            {areas.map(value => (
              <MChip
                key={value}
                label={value}
                selected={area === value}
                onPress={() => { setArea(value); setAreaOpen(false); }}
              />
            ))}
          </MRow>
        ) : null}
        <MSearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={t('home.searchPlaceholder')}
          onSubmit={() => nav.openExplore({ query })}
        />
        <MRow style={{ flexWrap: 'wrap' }}>
          {ATMOSPHERE.map(mood => (
            <MChip key={mood} label={t(atmosphereKey(mood))} onPress={() => nav.openExplore({ mood })} />
          ))}
        </MRow>
      </View>

      {token && upcoming ? (
        <MCard>
          <T tone="heading">{t('home.upcoming')}</T>
          {facts.entry ? <T>{facts.entry.restaurant.name}</T> : null}
          {facts.branch ? <T tone="caption" muted>{facts.branch.name}</T> : null}
          <T>
            {formatDate(upcoming.slot.startAt, facts.branch?.timeZone) +
              ' · ' +
              formatTime(upcoming.slot.startAt, facts.branch?.timeZone)}
          </T>
          <MRow style={{ flexWrap: 'wrap' }}>
            <MBadge label={t(statusKey[upcoming.status])} tone={statusTone[upcoming.status]} />
            <T tone="caption" muted>{t('bookings.party') + ': ' + numerals(upcoming.partySize)}</T>
          </MRow>
          <MButton label={t('common.details')} variant="secondary" onPress={() => nav.openReservation(upcoming)} />
        </MCard>
      ) : null}
      {token && !upcoming ? <T tone="caption" muted>{t('home.noUpcoming')}</T> : null}

      {loading ? <MLoading /> : null}
      {catalog.error && catalog.code === 'NETWORK' ? <MOffline onRetry={catalog.refresh} /> : null}
      {catalog.error && catalog.code !== 'NETWORK' ? <MError body={catalog.error} onRetry={catalog.refresh} /> : null}
      {catalog.data && entries.length === 0 ? (
        <MEmpty title={t('explore.noResults')} body={t('explore.noResultsBody')} />
      ) : null}

      {bookable.length > 0 ? (
        <View style={{ gap: app.spacing.md }}>
          <MSection title={t('home.availableNow')} />
          {cards(bookable)}
        </View>
      ) : null}

      {entries.length > 0 ? (
        <View style={{ gap: app.spacing.md }}>
          <MSection title={t('home.restaurants')} action={t('nav.explore')} onAction={() => nav.openExplore({ query })} />
          {cards(entries)}
        </View>
      ) : null}
    </View>
  );
}

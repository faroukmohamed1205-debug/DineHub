import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { digits, type Mood } from '../../api';
import { useRead } from '../../hooks';
import {
  formatLocalDateTime,
  freeTables,
  nextSlot,
  readAvailabilityByBranch,
  readCatalog,
  slotFromLocal,
} from '../catalog';
import { useCopy } from '../copy';
import { useFavorites } from '../favorites';
import { Field } from '../Field';
import { MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, MSearchBar, T } from '../kit';
import { ATMOSPHERE, SEATING, atmosphereKey, seatingKey } from '../moods';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import { RestaurantCard } from '../RestaurantCard';

/**
 * Explore and search.
 *
 * Text search covers the name, branch name and address, because those are the
 * only searchable fields the API serves. Party size, date, time, atmosphere and
 * seating all go through the existing availability route, and each result shows
 * the real free-table count for that window or says it is unknown.
 */
export function ExploreScreen({
  nav,
  initialQuery,
  initialMood,
}: {
  nav: MarketplaceNav;
  initialQuery?: string;
  initialMood?: Mood;
}) {
  const { app } = useMarketplace();
  const { t, numerals } = useCopy();
  const favorites = useFavorites();
  const [query, setQuery] = useState(initialQuery ?? '');
  const [atmosphere, setAtmosphere] = useState<Mood | undefined>(
    initialMood && ATMOSPHERE.includes(initialMood) ? initialMood : undefined,
  );
  const [seating, setSeating] = useState<Mood | undefined>(
    initialMood && SEATING.includes(initialMood) ? initialMood : undefined,
  );
  const [when, setWhen] = useState(() => formatLocalDateTime(nextSlot().startAt));
  const [party, setParty] = useState('2');
  const [error, setError] = useState<string | undefined>(undefined);
  const [applied, setApplied] = useState(() => ({ slot: nextSlot(), partySize: 2 }));
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const mood = seating ?? atmosphere;

  const apply = () => {
    const slot = slotFromLocal(when);
    const size = Number(digits(party).trim());
    if (!slot || Date.parse(slot.startAt) <= Date.now()) {
      setError('explore.invalidWhen');
      return;
    }
    if (!Number.isInteger(size) || size < 1 || size > 32767) {
      setError('explore.invalidParty');
      return;
    }
    setError(undefined);
    setApplied({ slot, partySize: size });
  };

  const catalogLoad = useCallback((signal: AbortSignal) => readCatalog(signal), []);
  const catalog = useRead(catalogLoad, 60000);
  const branches = useMemo(() => (catalog.data ?? []).flatMap(entry => entry.branches), [catalog.data]);
  const availabilityLoad = useCallback(
    (signal: AbortSignal) => readAvailabilityByBranch(branches, applied.slot, applied.partySize, mood, signal),
    [branches, applied, mood],
  );
  const availability = useRead(availabilityLoad, 60000);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (catalog.data ?? []).filter(entry => {
      if (needle) {
        const haystack = [entry.restaurant.name, ...entry.branches.flatMap(branch => [branch.name, branch.address])]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      if (onlyAvailable) {
        const count = freeTables(entry, availability.data);
        return count !== null && count > 0;
      }
      return true;
    });
  }, [catalog.data, query, onlyAvailable, availability.data]);

  const unknown = availability.data
    ? Object.keys(availability.data).some(key => availability.data?.[key] === null)
    : false;

  return (
    <View style={{ gap: app.spacing.lg }}>
      <T tone="title">{t('explore.title')}</T>
      <MSearchBar
        value={query}
        onChangeText={setQuery}
        placeholder={t('home.searchPlaceholder')}
        onSubmit={apply}
      />

      <MCard>
        <T tone="label">{t('explore.atmosphere')}</T>
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip label={t('explore.anyAtmosphere')} selected={!atmosphere} onPress={() => setAtmosphere(undefined)} />
          {ATMOSPHERE.map(value => (
            <MChip
              key={value}
              label={t(atmosphereKey(value))}
              selected={atmosphere === value}
              onPress={() => { setAtmosphere(atmosphere === value ? undefined : value); setSeating(undefined); }}
            />
          ))}
        </MRow>

        <T tone="label">{t('explore.place')}</T>
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip label={t('explore.anySeating')} selected={!seating} onPress={() => setSeating(undefined)} />
          {SEATING.map(value => (
            <MChip
              key={value}
              label={t(seatingKey(value))}
              selected={seating === value}
              onPress={() => { setSeating(seating === value ? undefined : value); setAtmosphere(undefined); }}
            />
          ))}
        </MRow>
        <T tone="caption" muted>{t('explore.moodNote')}</T>

        <MRow style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label={t('explore.partySize')} value={party} onChangeText={setParty} keyboardType="number-pad" placeholder={t('explore.partyHint')} />
          <Field label={t('explore.date') + ' / ' + t('explore.time')} value={when} onChangeText={setWhen} autoCapitalize="none" placeholder={t('explore.whenHint')} />
        </MRow>
        {error ? <T tone="caption" color={app.colors.danger}>{t(error)}</T> : null}
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip label={t('explore.apply')} selected onPress={apply} />
          <MChip label={t('explore.availableTables')} selected={onlyAvailable} onPress={() => setOnlyAvailable(value => !value)} />
        </MRow>
      </MCard>

      {!catalog.data && !catalog.error ? <MLoading /> : null}
      {catalog.error && catalog.code === 'NETWORK' ? <MOffline onRetry={catalog.refresh} /> : null}
      {catalog.error && catalog.code !== 'NETWORK' ? <MError body={catalog.error} onRetry={catalog.refresh} /> : null}

      {catalog.data ? (
        <View style={{ gap: app.spacing.md }}>
          <MRow style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <T tone="label">{t('explore.resultsCount', { count: numerals(results.length) })}</T>
            <MChip
              label={t('explore.clearFilters')}
              onPress={() => { setQuery(''); setAtmosphere(undefined); setSeating(undefined); setOnlyAvailable(false); }}
            />
          </MRow>
          {unknown ? <T tone="caption" muted>{t('explore.unknownAvailability')}</T> : null}
          {results.length === 0 ? (
            <MEmpty title={t('explore.noResults')} body={t('explore.noResultsBody')} />
          ) : null}
          {results.map(entry => (
            <RestaurantCard
              key={entry.restaurant.id}
              restaurant={entry.restaurant}
              branch={entry.branches[0]}
              tables={availability.data ? freeTables(entry, availability.data) : undefined}
              favorite={favorites.has(entry.restaurant.id)}
              onOpen={() => nav.openRestaurant(entry.restaurant.id)}
              onToggleFavorite={() => favorites.toggle({ id: entry.restaurant.id, name: entry.restaurant.name })}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

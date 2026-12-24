import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { clockText, shiftDay } from '../branch-time';
import {
  digits,
  type DirectoryFilters,
  type DirectoryRestaurant,
  type DirectorySort,
  type DirectoryTag,
  type Mood,
  type Page,
} from '../../api';
import { useRead } from '../../hooks';
import {
  DIRECTORY_PAGE_SIZE,
  cardFromListing,
  cardFromTenant,
  formatLocalDateTime,
  freeTables,
  freeTablesFor,
  nextSlot,
  pick,
  readAreas,
  readAvailabilityByBranch,
  readAvailabilityByBranchId,
  readCatalog,
  readCuisines,
  readDirectoryPage,
  slotFromLocal,
  type AvailabilityByBranch,
  type CatalogEntry,
  type RestaurantCardModel,
} from '../catalog';
import { useCapabilities } from '../capabilities';
import { useCopy } from '../copy';
import { enabled, pending } from '../flags';
import { useFavorites } from '../favorites';
import { Field } from '../Field';
import { MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, MSearchBar, T } from '../kit';
import { ATMOSPHERE, SEATING, atmosphereKey, seatingKey } from '../moods';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import { RestaurantCard } from '../RestaurantCard';
import { VirtualList } from '../VirtualList';

const NO_ENTRIES: CatalogEntry[] = [];
const NO_TAGS: DirectoryTag[] = [];
const EMPTY_PAGE: Page<DirectoryRestaurant> = { items: [], page: 1, pageSize: DIRECTORY_PAGE_SIZE, total: 0 };
const LEVELS: (1 | 2 | 3 | 4)[] = [1, 2, 3, 4];
const SORTS: { value: DirectorySort; labelKey: string }[] = [
  { value: 'nameAr', labelKey: 'explore.sortNameAr' },
  { value: 'nameEn', labelKey: 'explore.sortNameEn' },
  { value: 'priceRange', labelKey: 'explore.sortPrice' },
];

/**
 * Explore and search.
 *
 * With the directory served, every control is one of the contract's own filters:
 * q (case-insensitive substring of name or description), area and cuisine as tag
 * slugs, priceRange 1..4, available, openNow and sort. The list is read a page at
 * a time through readDirectoryPage, so "show more" asks the server for the next
 * page instead of loading the whole catalog, and total is the server's own count
 * before pagination.
 *
 * With the directory off, the screen keeps the single-restaurant catalog it has
 * always had, filtered in the client, and the availability route for the chosen
 * window. Mood is not a directory filter, so it only narrows the availability
 * count; the atmosphere and seating chips are the same server field, and the
 * screen says so.
 *
 * The results are a VirtualList: the title, the search bar, the filter card and
 * the state rows are its header, "show more" is its footer, and only the rows
 * around the viewport are mounted however many pages have been read. Search is
 * submitted, not typed at: the text is local until onSubmit, so there is no
 * per-keystroke request to debounce.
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
  const { app, language } = useMarketplace();
  const { t, numerals } = useCopy();
  const { features } = useCapabilities();
  const favorites = useFavorites();
  const directory = enabled(features, 'directory');
  const checking = pending(features, 'directory');

  const [text, setText] = useState(initialQuery ?? '');
  const [q, setQ] = useState(initialQuery ?? '');
  const [area, setArea] = useState<string | undefined>(undefined);
  const [cuisine, setCuisine] = useState<string | undefined>(undefined);
  const [level, setLevel] = useState<1 | 2 | 3 | 4 | undefined>(undefined);
  const [availableOnly, setAvailableOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [sort, setSort] = useState<DirectorySort>('nameAr');
  const [atmosphere, setAtmosphere] = useState<Mood | undefined>(
    initialMood && ATMOSPHERE.includes(initialMood) ? initialMood : undefined,
  );
  const [seating, setSeating] = useState<Mood | undefined>(
    initialMood && SEATING.includes(initialMood) ? initialMood : undefined,
  );
  const [day, setDay] = useState(() => formatLocalDateTime(nextSlot().startAt).slice(0, 10));
  const [clock, setClock] = useState(() => formatLocalDateTime(nextSlot().startAt).slice(11));
  const today = formatLocalDateTime(Date.now()).slice(0, 10);
  const [party, setParty] = useState('2');
  const [invalid, setInvalid] = useState<string>();
  const [slot, setSlot] = useState(() => nextSlot());
  const [pageSize, setPartySize] = useState(2);
  const [page, setPage] = useState(1);
  const [shown, setShown] = useState<DirectoryRestaurant[]>([]);
  const mood = seating ?? atmosphere;

  const applied = useMemo<DirectoryFilters>(() => ({
    q: q.trim() ? q.trim() : undefined,
    area,
    cuisine,
    priceRange: level,
    available: availableOnly ? true : undefined,
    openNow: openOnly ? true : undefined,
    sort,
  }), [q, area, cuisine, level, availableOnly, openOnly, sort]);

  // A new filter set is a new result list: back to the first page, forget the old rows.
  useEffect(() => {
    setPage(1);
    setShown([]);
  }, [applied]);

  const pageLoad = useCallback(
    (signal: AbortSignal) => (directory
      ? readDirectoryPage(applied, page, DIRECTORY_PAGE_SIZE, signal)
      : Promise.resolve(EMPTY_PAGE)),
    [directory, applied, page],
  );
  const listingPage = useRead(pageLoad, 60000);

  useEffect(() => {
    const data = listingPage.data;
    if (!data) return;
    setShown(current => {
      const base = data.page <= 1 ? [] : current;
      const seen = new Set(base.map(item => item.restaurantId));
      return [...base, ...data.items.filter(item => !seen.has(item.restaurantId))];
    });
  }, [listingPage.data]);

  const tagsLoad = useCallback(
    (signal: AbortSignal) => (directory
      ? Promise.all([readAreas(signal), readCuisines(signal)])
      : Promise.resolve<[DirectoryTag[], DirectoryTag[]]>([NO_TAGS, NO_TAGS])),
    [directory],
  );
  const tags = useRead(tagsLoad, 300000);
  const areas = tags.data ? tags.data[0] : NO_TAGS;
  const cuisines = tags.data ? tags.data[1] : NO_TAGS;

  const legacyLoad = useCallback(
    (signal: AbortSignal) => (directory ? Promise.resolve(NO_ENTRIES) : readCatalog(signal)),
    [directory],
  );
  const legacy = useRead(legacyLoad, 60000);
  const legacyBranches = useMemo(
    () => (legacy.data ?? NO_ENTRIES).flatMap(entry => entry.branches),
    [legacy.data],
  );

  const branchIds = useMemo(
    () => shown.map(item => item.branchId).filter(value => Boolean(value)).slice(0, 6),
    [shown],
  );
  const availabilityLoad = useCallback(
    (signal: AbortSignal) => (directory
      ? (branchIds.length > 0
        ? readAvailabilityByBranchId(branchIds, slot, pageSize, mood, signal, Object.fromEntries(shown.map(row => [row.branchId, row.slug])))
        : Promise.resolve<AvailabilityByBranch>({}))
      : readAvailabilityByBranch(legacyBranches, slot, pageSize, mood, signal)),
    [directory, branchIds, slot, pageSize, mood, legacyBranches],
  );
  const availability = useRead(availabilityLoad, 60000);

  const apply = () => {
    const next = slotFromLocal(digits(day.trim()) + ' ' + (clockText(clock) ?? ''));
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
    setSlot(next);
    setPartySize(size);
  };

  const legacyResults = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (legacy.data ?? NO_ENTRIES).filter(entry => {
      if (needle) {
        const haystack = [entry.restaurant.name, ...entry.branches.flatMap(branch => [branch.name, branch.address])]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      if (availableOnly) {
        const count = freeTables(entry, availability.data);
        return count !== null && count > 0;
      }
      return true;
    });
  }, [legacy.data, q, availableOnly, availability.data]);

  const directoryCards = useMemo<RestaurantCardModel[]>(
    () => shown.map(cardFromListing),
    [shown],
  );
  const legacyCards = useMemo<RestaurantCardModel[]>(
    () => legacyResults.map(cardFromTenant),
    [legacyResults],
  );
  const cards = directory ? directoryCards : legacyCards;
  const visible = useMemo(
    () => (directory && availableOnly
      ? cards.filter(card => {
        const count = freeTablesFor(card.branchId, availability.data);
        return count !== null && count > 0;
      })
      : cards),
    [cards, directory, availableOnly, availability.data],
  );

  const renderCard = useCallback((card: RestaurantCardModel) => (
    <RestaurantCard
      card={card}
      tables={card.branchId ? freeTablesFor(card.branchId, availability.data) : undefined}
      favorite={favorites.has(card.restaurantId)}
      onOpen={() => nav.openRestaurant({ restaurantId: card.restaurantId, slug: card.slug ?? undefined, search: { slot, partySize: pageSize, mood } })}
      onToggleFavorite={() => { void favorites.toggle(card.restaurantId); }}
    />
  ), [availability.data, favorites, nav, slot, pageSize, mood]);
  const keyOfCard = useCallback((card: RestaurantCardModel) => card.key, []);
  const contentStyle = useMemo(
    () => ({ padding: app.spacing.lg, gap: app.spacing.md }),
    [app.spacing.lg, app.spacing.md],
  );

  const total = directory ? (listingPage.data?.total ?? shown.length) : visible.length;
  const unknown = availability.data
    ? Object.keys(availability.data).some(key => availability.data?.[key] === null)
    : false;
  const source = directory ? listingPage : legacy;
  const loading = !checking && !source.data && !source.error;

  const clear = () => {
    setText('');
    setQ('');
    setArea(undefined);
    setCuisine(undefined);
    setLevel(undefined);
    setAvailableOnly(false);
    setOpenOnly(false);
    setSort('nameAr');
    setAtmosphere(undefined);
    setSeating(undefined);
  };

  const header = (
    <View style={{ gap: app.spacing.lg }}>
      <T tone="title">{t('explore.title')}</T>
      <MSearchBar
        value={text}
        onChangeText={setText}
        placeholder={t('explore.search')}
        onSubmit={() => setQ(text)}
      />

      <MCard>
        {directory ? (
          <>
            <T tone="label">{t('explore.area')}</T>
            <MRow style={{ flexWrap: 'wrap' }}>
              <MChip label={t('home.allAreas')} selected={!area} onPress={() => setArea(undefined)} />
              {areas.map(tag => (
                <MChip
                  key={tag.slug}
                  label={pick(tag, language)}
                  selected={area === tag.slug}
                  onPress={() => setArea(area === tag.slug ? undefined : tag.slug)}
                />
              ))}
            </MRow>

            <T tone="label">{t('explore.cuisine')}</T>
            <MRow style={{ flexWrap: 'wrap' }}>
              <MChip label={t('explore.anyCuisine')} selected={!cuisine} onPress={() => setCuisine(undefined)} />
              {cuisines.map(tag => (
                <MChip
                  key={tag.slug}
                  label={pick(tag, language)}
                  selected={cuisine === tag.slug}
                  onPress={() => setCuisine(cuisine === tag.slug ? undefined : tag.slug)}
                />
              ))}
            </MRow>

            <T tone="label">{t('explore.price')}</T>
            <MRow style={{ flexWrap: 'wrap' }}>
              <MChip label={t('explore.anyPrice')} selected={!level} onPress={() => setLevel(undefined)} />
              {LEVELS.map(value => (
                <MChip
                  key={value}
                  label={'\u00a3'.repeat(value)}
                  selected={level === value}
                  onPress={() => setLevel(level === value ? undefined : value)}
                />
              ))}
            </MRow>

            <T tone="label">{t('explore.sort')}</T>
            <MRow style={{ flexWrap: 'wrap' }}>
              {SORTS.map(option => (
                <MChip
                  key={option.value}
                  label={t(option.labelKey)}
                  selected={sort === option.value}
                  onPress={() => setSort(option.value)}
                />
              ))}
            </MRow>

            <MRow style={{ flexWrap: 'wrap' }}>
              <MChip label={t('explore.onlyAvailable')} selected={availableOnly} onPress={() => setAvailableOnly(value => !value)} />
              <MChip label={t('explore.onlyOpen')} selected={openOnly} onPress={() => setOpenOnly(value => !value)} />
            </MRow>
          </>
        ) : null}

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
          <Field label={t('explore.date')} value={day} onChangeText={setDay} placeholder="YYYY-MM-DD" />
          <Field label={t('explore.time')} value={clock} onChangeText={setClock} placeholder="20:00" />
        </MRow>
        <T tone="caption" muted>{language === 'ar' ? 'بتوقيت جهازك. اضغط تطبيق قبل اختيار المطعم.' : 'Device time. Apply before choosing a restaurant.'}</T>
        <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
          {Array.from({ length: 7 }, (_, i) => shiftDay(today, i)).map(date =>
            <MChip key={date} label={numerals(date.slice(5))} selected={date === day} onPress={() => setDay(date)} />)}
        </ScrollView>
        <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
          {['09:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00', '23:00'].map(time =>
            <MChip key={time} label={numerals(time)} selected={time === clockText(clock)} onPress={() => setClock(time)} />)}
        </ScrollView>
        {invalid ? <T tone="caption" color={app.colors.danger}>{t(invalid)}</T> : null}
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip label={t('explore.apply')} selected onPress={apply} />
          <MChip label={t('explore.clearFilters')} onPress={clear} />
        </MRow>
      </MCard>

      {checking ? <MLoading label={t('state.checkingTitle')} /> : null}
      {loading ? <MLoading /> : null}
      {source.error && source.code === 'NETWORK' ? <MOffline onRetry={source.refresh} /> : null}
      {source.error && source.code !== 'NETWORK' ? <MError body={source.error} onRetry={source.refresh} /> : null}

      {source.data ? (
        <View style={{ gap: app.spacing.md }}>
          <MRow style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <T tone="label">{t('explore.results', { count: numerals(total) })}</T>
          </MRow>
          {unknown ? <T tone="caption" muted>{t('explore.unknownAvailability')}</T> : null}
        </View>
      ) : null}
    </View>
  );

  return (
    <VirtualList
      items={visible}
      keyFor={keyOfCard}
      renderItem={renderCard}
      header={header}
      footer={directory && shown.length < total ? (
        <MButton
          label={t('common.more')}
          variant="secondary"
          disabled={!listingPage.data || listingPage.data.items.length === 0}
          onPress={() => setPage(current => current + 1)}
        />
      ) : null}
      empty={source.data && visible.length === 0
        ? <MEmpty title={t('explore.noResultsTitle')} body={t('explore.noResultsBody')} />
        : null}
      contentStyle={contentStyle}
      keyboardShouldPersistTaps="handled"
    />
  );
}

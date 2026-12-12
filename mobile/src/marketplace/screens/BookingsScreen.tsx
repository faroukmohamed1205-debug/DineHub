import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { list, money, type DirectoryRestaurant, type Reservation } from '../../api';
import { useRead } from '../../hooks';
import { indexBySlug, pick, readDirectory } from '../catalog';
import { useCapabilities } from '../capabilities';
import { useCopy } from '../copy';
import { enabled } from '../flags';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, MSection, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import {
  bookingBucket,
  bookingStatusKey,
  bookingStatusTone,
  bucketOf,
  orderStatusKey,
  orderStatusTone,
  readHistory,
  readReservationFacts,
  statusKey,
  statusTone,
  type Bucket,
  type History,
} from '../reservations';

const NO_LISTINGS: DirectoryRestaurant[] = [];
const NO_RESERVATIONS: Reservation[] = [];
const NO_HISTORY: History = { bookings: [], orders: [] };
const BUCKETS: { bucket: Bucket; labelKey: string; emptyKey: string }[] = [
  { bucket: 'upcoming', labelKey: 'bookings.upcoming', emptyKey: 'bookings.emptyUpcoming' },
  { bucket: 'previous', labelKey: 'bookings.previous', emptyKey: 'bookings.emptyPrevious' },
  { bucket: 'cancelled', labelKey: 'bookings.cancelled', emptyKey: 'bookings.emptyCancelled' },
];

/**
 * My Bookings.
 *
 * When the account routes are served, the list is the unified history: GET
 * /v1/me/bookings across every restaurant the customer is linked to, and GET
 * /v1/me/orders beside it. Both arrive newest-createdAt-first then id, which is
 * the order the contract documents, so they are rendered as received. All nine
 * booking statuses and all five order statuses have a label; a status the
 * contract does not define would print its own name rather than be hidden.
 *
 * Rows carry a slug, not a branchId, so the restaurant name comes from the public
 * directory and falls back to the slug the service returned. A booking row opens
 * the restaurant, because the deposit, transfer claim, receipt upload and cancel
 * flows live on the tenant's own booking screen and cannot be reached from a
 * cross-restaurant row.
 *
 * With the accounts flag off, the screen keeps the tenant's own reservations and
 * their resolved restaurant, branch and table names exactly as before.
 */
export function BookingsScreen({ token, nav }: { token?: string; nav: MarketplaceNav }) {
  const { app, language } = useMarketplace();
  const { t, numerals, formatDate, formatTime } = useCopy();
  const { features } = useCapabilities();
  const bookingsOn = enabled(features, 'bookings');
  const directory = enabled(features, 'directory');
  const [bucket, setBucket] = useState<Bucket>('upcoming');

  const historyLoad = useCallback(
    (signal: AbortSignal) => (token && bookingsOn ? readHistory(token, signal) : Promise.resolve(NO_HISTORY)),
    [token, bookingsOn],
  );
  const history = useRead(historyLoad, 30000);

  const listingsLoad = useCallback(
    (signal: AbortSignal) => (directory ? readDirectory({}, signal) : Promise.resolve(NO_LISTINGS)),
    [directory],
  );
  const listings = useRead(listingsLoad, 120000);
  const bySlug = useMemo(() => indexBySlug(listings.data ?? NO_LISTINGS), [listings.data]);

  const legacyLoad = useCallback(
    (signal: AbortSignal) => (token && !bookingsOn
      ? list<Reservation>('/v1/reservations', { token, signal })
      : Promise.resolve(NO_RESERVATIONS)),
    [token, bookingsOn],
  );
  const reservations = useRead(legacyLoad, 30000);
  const rows = reservations.data ?? NO_RESERVATIONS;
  const factsLoad = useCallback((signal: AbortSignal) => readReservationFacts(rows, signal), [rows]);
  const facts = useRead(factsLoad, 60000);

  const visible = useMemo(() => {
    const filtered = rows.filter(reservation => bucketOf(reservation) === bucket);
    return filtered.sort((left, right) => bucket === 'upcoming'
      ? Date.parse(left.slot.startAt) - Date.parse(right.slot.startAt)
      : Date.parse(right.slot.startAt) - Date.parse(left.slot.startAt));
  }, [rows, bucket]);

  const bookings = useMemo(
    () => (history.data?.bookings ?? []).filter(booking => bookingBucket(booking) === bucket),
    [history.data, bucket],
  );
  const orders = history.data?.orders ?? [];

  if (!token) {
    return (
      <MEmpty
        title={t('bookings.emptyTitle')}
        body={t('bookings.signInBody')}
        action={t('common.signIn')}
        onAction={nav.openLogin}
      />
    );
  }

  const emptyKey = BUCKETS.find(item => item.bucket === bucket)?.emptyKey ?? 'bookings.emptyUpcoming';
  const source = bookingsOn ? history : reservations;

  return (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{t('nav.bookings')}</T>

      <MRow style={{ flexWrap: 'wrap' }}>
        {BUCKETS.map(item => (
          <MChip
            key={item.bucket}
            label={t(item.labelKey)}
            selected={bucket === item.bucket}
            onPress={() => setBucket(item.bucket)}
          />
        ))}
        {bookingsOn ? null : <MChip label={t('bookings.all')} onPress={nav.openReservationList} />}
      </MRow>

      {!source.data && !source.error ? <MLoading /> : null}
      {source.error && source.code === 'NETWORK' ? <MOffline onRetry={source.refresh} /> : null}
      {source.error && source.code !== 'NETWORK' ? <MError body={source.error} onRetry={source.refresh} /> : null}

      {bookingsOn && history.data ? (
        <>
          {bookings.length === 0 ? <MEmpty title={t(emptyKey)} body={t('bookings.emptyBody')} /> : null}
          {bookings.map(booking => {
            const listing = bySlug[booking.slug];
            return (
              <MCard key={booking.id}>
                <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <T tone="heading" style={{ flexShrink: 1 }}>
                    {listing ? pick(listing.name, language) : booking.slug}
                  </T>
                  <MBadge label={t(bookingStatusKey[booking.status])} tone={bookingStatusTone[booking.status]} />
                </MRow>
                <T tone="caption" muted>
                  {formatDate(booking.startsAt, listing?.timeZone ?? undefined) +
                    ' \u00b7 ' +
                    formatTime(booking.startsAt, listing?.timeZone ?? undefined)}
                </T>
                <MRow style={{ flexWrap: 'wrap' }}>
                  <T tone="caption" muted>{t('bookings.party', { count: numerals(booking.partySize) })}</T>
                </MRow>
                <MButton
                  label={t('favorites.open')}
                  variant="secondary"
                  onPress={() => nav.openRestaurant({ slug: booking.slug, restaurantId: listing?.restaurantId })}
                />
              </MCard>
            );
          })}

          <MSection title={t('bookings.orders')} />
          {orders.length === 0 ? (
            <MEmpty title={t('bookings.ordersEmptyTitle')} body={t('bookings.ordersEmptyBody')} />
          ) : null}
          {orders.map(order => {
            const listing = bySlug[order.slug];
            return (
              <MCard key={order.id}>
                <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <T tone="heading" style={{ flexShrink: 1 }}>
                    {listing ? pick(listing.name, language) : order.slug}
                  </T>
                  <MBadge label={t(orderStatusKey[order.status])} tone={orderStatusTone[order.status]} />
                </MRow>
                <MRow style={{ flexWrap: 'wrap' }}>
                  <T tone="caption" muted>{money(order.totalPiastres, language)}</T>
                  <T tone="caption" muted>
                    {formatDate(order.createdAt, listing?.timeZone ?? undefined)}
                  </T>
                </MRow>
              </MCard>
            );
          })}
        </>
      ) : null}

      {!bookingsOn && reservations.data ? (
        <>
          {visible.length === 0 ? <MEmpty title={t(emptyKey)} body={t('bookings.emptyBody')} /> : null}
          {visible.map(reservation => {
            const info = facts.data?.[reservation.id];
            return (
              <MCard key={reservation.id}>
                <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <T tone="heading" style={{ flexShrink: 1 }}>
                    {info?.restaurantName ?? t('bookings.unknownRestaurant')}
                  </T>
                  <MBadge label={t(statusKey[reservation.status])} tone={statusTone[reservation.status]} />
                </MRow>
                {info?.branchName ? <T tone="caption" muted>{info.branchName}</T> : null}
                <T tone="caption" muted>
                  {formatDate(reservation.slot.startAt, info?.timeZone) + ' \u00b7 ' + formatTime(reservation.slot.startAt, info?.timeZone)}
                </T>
                <MRow style={{ flexWrap: 'wrap' }}>
                  <T tone="caption" muted>{t('bookings.party') + ': ' + numerals(reservation.partySize)}</T>
                  <T tone="caption" muted>
                    {t('bookings.table') + ': ' + (info?.tableLabel ?? t('bookings.tableUnknown'))}
                  </T>
                  <T tone="caption" muted>{t('bookings.deposit') + ': ' + money(reservation.depositPiastres, language)}</T>
                </MRow>
                {facts.data && !info?.restaurantName ? <T tone="caption" muted>{t('bookings.factsNote')}</T> : null}
                <MButton
                  label={t('common.details')}
                  variant="secondary"
                  onPress={() => nav.openReservation(reservation)}
                />
              </MCard>
            );
          })}
        </>
      ) : null}
    </View>
  );
}

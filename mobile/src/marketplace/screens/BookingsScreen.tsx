import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { list, money, type Reservation } from '../../api';
import { useRead } from '../../hooks';
import { useCopy } from '../copy';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';
import { bucketOf, readReservationFacts, statusKey, statusTone, type Bucket } from '../reservations';

const NONE: Reservation[] = [];
const BUCKETS: { bucket: Bucket; labelKey: string; emptyKey: string }[] = [
  { bucket: 'upcoming', labelKey: 'bookings.upcoming', emptyKey: 'bookings.emptyUpcoming' },
  { bucket: 'previous', labelKey: 'bookings.previous', emptyKey: 'bookings.emptyPrevious' },
  { bucket: 'cancelled', labelKey: 'bookings.cancelled', emptyKey: 'bookings.emptyCancelled' },
];

/**
 * My Bookings.
 *
 * The rows come from the existing GET /v1/reservations and keep every status the
 * service has. Restaurant, branch and table names are resolved best effort, so a
 * row that could not be resolved says so instead of printing a guess.
 *
 * The action on a row opens the existing Booking screen, which is where paying
 * the deposit, sending the transfer claim, uploading the receipt and cancelling
 * already live. Nothing about those flows is reimplemented here.
 */
export function BookingsScreen({ token, nav }: { token?: string; nav: MarketplaceNav }) {
  const { app } = useMarketplace();
  const { t, language, numerals, formatDate, formatTime } = useCopy();
  const [bucket, setBucket] = useState<Bucket>('upcoming');

  const load = useCallback(
    (signal: AbortSignal) => (token ? list<Reservation>('/v1/reservations', { token, signal }) : Promise.resolve(NONE)),
    [token],
  );
  const reservations = useRead(load, 30000);
  const rows = reservations.data ?? NONE;

  const factsLoad = useCallback((signal: AbortSignal) => readReservationFacts(rows, signal), [rows]);
  const facts = useRead(factsLoad, 60000);

  const visible = useMemo(() => {
    const filtered = rows.filter(reservation => bucketOf(reservation) === bucket);
    const sorted = filtered.sort((left, right) =>
      bucket === 'upcoming'
        ? Date.parse(left.slot.startAt) - Date.parse(right.slot.startAt)
        : Date.parse(right.slot.startAt) - Date.parse(left.slot.startAt));
    return sorted;
  }, [rows, bucket]);

  if (!token) {
    return (
      <MEmpty
        title={t('bookings.empty')}
        body={t('bookings.signInBody')}
        action={t('common.signIn')}
        onAction={nav.openLogin}
      />
    );
  }

  const emptyKey = BUCKETS.find(item => item.bucket === bucket)?.emptyKey ?? 'bookings.emptyUpcoming';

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
        <MChip label={t('bookings.all')} onPress={nav.openReservationList} />
      </MRow>

      {!reservations.data && !reservations.error ? <MLoading /> : null}
      {reservations.error && reservations.code === 'NETWORK' ? <MOffline onRetry={reservations.refresh} /> : null}
      {reservations.error && reservations.code !== 'NETWORK' ? (
        <MError body={reservations.error} onRetry={reservations.refresh} />
      ) : null}
      {reservations.data && visible.length === 0 ? (
        <MEmpty title={t(emptyKey)} body={t('bookings.emptyBody')} />
      ) : null}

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
    </View>
  );
}

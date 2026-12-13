import { useCallback } from 'react';
import { View } from 'react-native';
import { money } from '../../api';
import { useRead } from '../../hooks';
import { useCopy } from '../copy';
import { MBadge, MCard, MEmpty, MError, MLoading, MOffline, MRow, T } from '../kit';
import { menuText } from '../menu-copy';
import { isOrderLineStatus, lineKey, lineName, lineNote, lineOptionGroups, lineTotal } from '../order-lines';
import { readOrder, type ServedOrder } from '../orders';
import { useMarketplace } from '../provider';
import { orderStatusKey, orderStatusTone } from '../reservations';

/**
 * One order, tracked by its own id.
 *
 * The read is the tenant route GET /r/{slug}/v1/orders/{id}, so the order is
 * asked for under the restaurant that issued it and a session token is required:
 * without one the screen asks for sign-in instead of spending a request that
 * would answer 401. Each line renders the snapshot the service stored — its
 * lineId as the key, its chosen options grouped by their group label, its notes
 * and the price it was bought at — so a line is tracked independently and a
 * pre-migration row still shows its stored name and price without invented
 * options. A 404 is reported as the honest "not on this account" line.
 *
 * A line's preparation status is localised when it is one of the statuses this
 * app has a sentence for, and printed exactly as served when it is not: a value
 * from a newer service is never mapped to a sentence it does not mean.
 */
export function OrderScreen({
  slug,
  orderId,
  token,
}: {
  slug: string;
  orderId: string;
  token?: string;
}) {
  const { app } = useMarketplace();
  const { t, language, formatDate, formatTime } = useCopy();
  const load = useCallback(
    (signal: AbortSignal) => (token
      ? readOrder(slug, orderId, token, signal)
      : Promise.resolve<ServedOrder | null>(null)),
    [slug, orderId, token],
  );
  const order = useRead(load, 15000);

  if (!token) {
    return <MEmpty title={menuText('track.title', language)} body={menuText('cart.signIn', language)} />;
  }
  if (!order.data && !order.error) return <MLoading />;
  if (order.error) {
    if (order.code === 'NETWORK') return <MOffline onRetry={order.refresh} />;
    if (order.code === 'NOT_FOUND') {
      return <MEmpty title={menuText('track.notFound', language)} body={t('state.staleBody')} />;
    }
    return <MError body={order.error} onRetry={order.refresh} />;
  }
  if (!order.data) return <MEmpty title={menuText('track.notFound', language)} body={t('state.staleBody')} />;

  const served = order.data;
  const lines = served.items;

  return (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{menuText('track.title', language)}</T>

      <MCard>
        <MRow style={{ justifyContent: 'space-between' }}>
          <T tone="label">{menuText('track.status', language)}</T>
          <MBadge label={t(orderStatusKey[served.status])} tone={orderStatusTone[served.status]} />
        </MRow>
        <MRow style={{ justifyContent: 'space-between' }}>
          <T tone="label">{menuText('track.total', language)}</T>
          <T tone="heading">{money(served.totalPiastres, language)}</T>
        </MRow>
        <MRow style={{ justifyContent: 'space-between' }}>
          <T tone="caption" muted>{menuText('track.placedAt', language)}</T>
          <T tone="caption" muted>{formatDate(served.createdAt)}</T>
        </MRow>
        {served.preparationEtaAt ? (
          <MRow style={{ justifyContent: 'space-between' }}>
            <T tone="caption" muted>{menuText('track.readyAt', language)}</T>
            <T tone="caption" muted>{formatTime(served.preparationEtaAt)}</T>
          </MRow>
        ) : null}
        {served.releaseAt ? (
          <MRow style={{ justifyContent: 'space-between' }}>
            <T tone="caption" muted>{menuText('track.releaseAt', language)}</T>
            <T tone="caption" muted>{formatTime(served.releaseAt)}</T>
          </MRow>
        ) : null}
      </MCard>

      {lines.length === 0 ? <MEmpty title={menuText('track.empty', language)} /> : null}

      {lines.map((line, index) => {
        const groups = lineOptionGroups(line, language);
        const note = lineNote(line);
        return (
          <MCard key={lineKey(line, index)}>
            <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <T tone="heading" style={{ flexShrink: 1 }}>{lineName(line, language)}</T>
              <T>{money(lineTotal(line), language)}</T>
            </MRow>
            <MRow style={{ justifyContent: 'space-between' }}>
              <T tone="caption" muted>{menuText('track.lineStatus', language)}</T>
              <T tone="caption" muted>
                {isOrderLineStatus(line.status) ? t(orderStatusKey[line.status]) : line.status}
              </T>
            </MRow>
            <T tone="caption" muted>{String(line.quantity)}</T>
            {groups.map(group => (
              <T key={group.group} tone="caption" muted>
                {group.group + ': ' + group.choices.join(' \u00b7 ')}
              </T>
            ))}
            {note ? <T tone="caption" muted>{note}</T> : null}
          </MCard>
        );
      })}
    </View>
  );
}

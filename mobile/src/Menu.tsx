import { useGuestCopy } from './guestCopy';
import { randomUUID } from 'expo-crypto';
import { useCallback, useState } from 'react';
import { Image } from 'react-native';
import { list, menuCopy, MenuItem, message, moods, Mood, request } from './api';
import { useRead } from './hooks';
import { useTheme } from './theme';
import { Button, Card, Copy, LoadState } from './ui';
import { useStyles } from './ui';

type GuestReservation = { id: string; status: string };

async function storefrontMenu(signal: AbortSignal) {
  const restaurants = await list<{ id: string }>('/v1/restaurants', { signal });
  for (const restaurant of restaurants) {
    const branches = await list<{ id: string }>('/v1/restaurants/' + restaurant.id + '/branches', { signal });
    if (branches.length) return list<MenuItem>('/v1/branches/' + branches[0].id + '/menu', { signal });
  }
  return [];
}

export function GuestMenu({ token, onBook }: { token?: string; onBook: () => void }) {
  const { en, t, price } = useGuestCopy();
  const load = useCallback((signal: AbortSignal) => storefrontMenu(signal), []);
  const { data, error, refresh } = useRead(load, 60000);
  const { language } = useTheme();
  const styles = useStyles();
  const [mood, setMood] = useState<Mood>();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<string>();
  const [submittedTotal, setSubmittedTotal] = useState<number>();
  const [busy, setBusy] = useState(false);

  // The mood chips tag the items themselves, not only the table search.
  const items = data?.filter(item => !mood || (item.moodTags ?? []).includes(mood));
  const lines = Object.entries(cart).filter(([, quantity]) => quantity > 0)
    .map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
  const total = lines.reduce((sum, current) =>
    sum + (data?.find(item => item.id === current.menuItemId)?.pricePiastres ?? 0) * current.quantity, 0);

  function change(id: string, delta: number) {
    setNotice(undefined);
    setSubmittedTotal(undefined);
    setCart(current => ({ ...current, [id]: Math.min(99, Math.max(0, (current[id] ?? 0) + delta)) }));
  }

  async function submit() {
    if (busy || !lines.length) return;
    setBusy(true);
    setSubmittedTotal(undefined);
    setNotice(undefined);
    try {
      if (!token) {
        setNotice('اختيارك محفوظ. احجز ترابيزة عشان نوصّل الطلب للمطبخ.');
        onBook();
        return;
      }
      const reservations = await list<GuestReservation>('/v1/reservations', { token });
      const active = reservations.find(row => row.status === 'confirmed' || row.status === 'seated');
      if (!active) {
        setNotice('اختيارك محفوظ. احجز ترابيزة عشان نوصّل الطلب للمطبخ.');
        onBook();
        return;
      }
      const order = await request<{ totalPiastres: number }>('/v1/reservations/' + active.id + '/orders', {
        method: 'POST', token, key: randomUUID(), body: { items: lines },
      });
      setCart({});
      setNotice(undefined);
      setSubmittedTotal(order.totalPiastres);
      refresh();
    } catch (cause) {
      setNotice(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Copy tone="title">{t('المنيو')}</Copy>
    <Copy tone="muted">{t('اختار مزاجك، وأضف اللي يعجبك للطلب.')}</Copy>
    <Card>
      <Copy tone="heading">{t('فلتر المزاج')}</Copy>
      <Copy tone="muted">{t('كل صنف متعلّم بمزاجه، زي ترابيزات القعدة.')}</Copy>
      <Button label={t('الكل')} selected={!mood} onPress={() => setMood(undefined)} secondary />
      {(Object.entries(moods) as [Mood, string][]).map(([key, label]) =>
        <Button key={key} label={t(label)} selected={mood === key} onPress={() => setMood(key)} secondary />)}
    </Card>
    {!items ? <LoadState error={error} refresh={refresh} /> : items.length === 0 ?
      <Copy>{t('مفيش أصناف متاحة للمزاج ده دلوقتي.')}</Copy> :
      items.map(item => {
        const { tagline, story } = menuCopy(item, language);
        return <Card key={item.id}>
          {!!item.imageUrl && <Image accessibilityLabel={item.name} source={{ uri: item.imageUrl }} style={styles.photo} />}
          <Copy tone="heading">{item.name}</Copy>
          {!!tagline && <Copy tone="accent">{tagline}</Copy>}
          {!!story && <Copy tone="muted">{story}</Copy>}
          <Copy>{price(item.pricePiastres)}</Copy>
          <Button label={t('أضف ') + item.name} onPress={() => change(item.id, 1)}
            disabled={busy || (cart[item.id] ?? 0) >= 99} secondary />
          {!!cart[item.id] && <Button label={t('قلّل ') + item.name} onPress={() => change(item.id, -1)} disabled={busy} secondary />}
          {!!cart[item.id] && <Copy tone="accent">{en ? 'In your order: ' : 'في الطلب: '}{cart[item.id]}</Copy>}
        </Card>;
      })}
    {submittedTotal !== undefined && <Copy tone="muted">
      {en ? 'Order placed. Total: ' : 'اتسجل طلبك. الإجمالي: '}{price(submittedTotal)}
    </Copy>}
    {!!notice && <Copy tone="muted">{t(notice)}</Copy>}
    {!!lines.length && <Card>
      <Copy tone="heading">{en ? `Your order (${lines.length})` : `طلبك (${lines.length} صنف)`}</Copy>
      <Copy>{en ? 'Total: ' : 'الإجمالي: '}{price(total)}</Copy>
      <Button label={busy ? t('جاري التسجيل…') : t('سجّل الطلب')} onPress={submit} disabled={busy} />
    </Card>}
  </>;
}

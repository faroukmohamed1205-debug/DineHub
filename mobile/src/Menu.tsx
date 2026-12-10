import { randomUUID } from 'expo-crypto';
import { useCallback, useState } from 'react';
import { Image } from 'react-native';
import { list, message, money, moods, Mood, request } from './api';
import { useRead } from './hooks';
import { useTheme } from './theme';
import { Button, Card, Copy, LoadState } from './ui';
import { useStyles } from './ui';

// One card per item: image, name, short story, price and an add button.
type GuestItem = {
  id: string; branchId: string; name: string; description?: string | null;
  pricePiastres: number; imageUrl?: string | null;
  taglineAr?: string | null; taglineEn?: string | null;
  storyAr?: string | null; storyEn?: string | null;
  moodTags?: string[] | null;
};
type GuestReservation = { id: string; status: string };

async function storefrontMenu(signal: AbortSignal) {
  const restaurants = await list<{ id: string }>('/v1/restaurants', { signal });
  for (const restaurant of restaurants) {
    const branches = await list<{ id: string }>('/v1/restaurants/' + restaurant.id + '/branches', { signal });
    if (branches.length) return list<GuestItem>('/v1/branches/' + branches[0].id + '/menu', { signal });
  }
  return [];
}

const line = (item: GuestItem) => item.taglineAr || item.taglineEn || '';
const story = (item: GuestItem) => item.storyAr || item.storyEn || item.description || '';

export function GuestMenu({ token, onBook }: { token?: string; onBook: () => void }) {
  const load = useCallback((signal: AbortSignal) => storefrontMenu(signal), []);
  const { data, error, refresh } = useRead(load, 60000);
  const { tenant } = useTheme();
  const styles = useStyles();
  const [mood, setMood] = useState<Mood>();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  // The mood chips tag the items themselves, not only the table search.
  const items = data?.filter(item => !mood || (item.moodTags ?? []).includes(mood));
  const lines = Object.entries(cart).filter(([, quantity]) => quantity > 0)
    .map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
  const total = lines.reduce((sum, current) =>
    sum + (data?.find(item => item.id === current.menuItemId)?.pricePiastres ?? 0) * current.quantity, 0);

  function change(id: string, delta: number) {
    setNotice(undefined);
    setCart(current => ({ ...current, [id]: Math.min(99, Math.max(0, (current[id] ?? 0) + delta)) }));
  }

  async function submit() {
    if (busy || !lines.length) return;
    setBusy(true);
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
      setNotice('اتسجل طلبك. الإجمالي ' + money(order.totalPiastres) + '.');
      refresh();
    } catch (cause) {
      setNotice(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Copy tone="title">منيو {tenant.name}</Copy>
    <Copy tone="muted">اختار مزاجك، وأضف اللي يعجبك للطلب.</Copy>
    <Card>
      <Copy tone="heading">فلتر المزاج</Copy>
      <Copy tone="muted">كل صنف متعلّم بمزاجه، زي ترابيزات القعدة.</Copy>
      <Button label="الكل" selected={!mood} onPress={() => setMood(undefined)} secondary />
      {(Object.entries(moods) as [Mood, string][]).map(([key, label]) =>
        <Button key={key} label={label} selected={mood === key} onPress={() => setMood(key)} secondary />)}
    </Card>
    {!items ? <LoadState error={error} refresh={refresh} /> : items.length === 0 ?
      <Copy>مفيش أصناف متاحة للمزاج ده دلوقتي.</Copy> :
      items.map(item => <Card key={item.id}>
        {!!item.imageUrl && <Image accessibilityLabel={item.name} source={{ uri: item.imageUrl }} style={styles.photo} />}
        <Copy tone="heading">{item.name}</Copy>
        {!!line(item) && <Copy tone="accent">{line(item)}</Copy>}
        {!!story(item) && <Copy tone="muted">{story(item)}</Copy>}
        <Copy>{money(item.pricePiastres)}</Copy>
        <Button label={'أضف ' + item.name} onPress={() => change(item.id, 1)}
          disabled={busy || (cart[item.id] ?? 0) >= 99} secondary />
        {!!cart[item.id] && <Button label={'قلّل ' + item.name} onPress={() => change(item.id, -1)} disabled={busy} secondary />}
        {!!cart[item.id] && <Copy tone="accent">في الطلب: {cart[item.id]}</Copy>}
      </Card>)}
    {!!notice && <Copy tone="muted">{notice}</Copy>}
    {!!lines.length && <Card>
      <Copy tone="heading">طلبك ({lines.length} صنف)</Copy>
      <Copy>الإجمالي: {money(total)}</Copy>
      <Button label={busy ? 'جاري التسجيل…' : 'سجّل الطلب'} onPress={submit} disabled={busy} />
    </Card>}
  </>;
}

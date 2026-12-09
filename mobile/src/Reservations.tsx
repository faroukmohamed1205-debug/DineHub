import { randomUUID } from 'expo-crypto';
import { useCallback, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { deadline, demo, list, MenuItem, message, money, Order, Payment, request, Reservation, slotLabel } from './api';
import { LoadState } from './Discovery';
import { useRead } from './hooks';
import { Button, Card, Copy, Row } from './ui';

const statusLabels = {
  pending: 'مستني التأكيد', confirmed: 'مؤكد', seated: 'وصلت المطعم',
  completed: 'خلص', cancelled: 'اتلغى', expired: 'مهلته خلصت',
};
const orderLabels = { placed: 'اتسجل', preparing: 'بيتحضّر', ready: 'جاهز', served: 'اتقدّم', cancelled: 'اتلغى' };
const egyptianNumber = new Intl.NumberFormat('ar-EG', { minimumIntegerDigits: 2, useGrouping: false });
export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      setError(message(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { run, busy, error };
}

export function MyReservations({ token, choose }: { token: string; choose: (reservation: Reservation) => void }) {
  const load = useCallback((signal: AbortSignal) => list<Reservation>('/v1/reservations', { token, signal }), [token]);
  const { data, error, refresh } = useRead(load, 10000);
  return <>
    <Copy tone="title">حجوزاتي</Copy>
    {!data ? <LoadState error={error} refresh={refresh} /> : data.length === 0 ? <Copy>لسه معندكش حجوزات.</Copy> :
      data.map(reservation => <Card key={reservation.id}>
        <Copy tone="heading">{statusLabels[reservation.status]}</Copy>
        <Copy>{slotLabel(reservation.slot)} · {reservation.partySize} أشخاص</Copy>
        <Copy>مقدّم الحجز: {money(reservation.depositPiastres)}</Copy>
        <Button label="تفاصيل الحجز" onPress={() => choose(reservation)} secondary />
      </Card>)}
  </>;
}

export function Booking({ initial, token, now, menu, track, releaseError }: {
  initial: Reservation; token: string; now: number; menu: (reservation: Reservation) => void;
  track: (reservation: Reservation) => void; releaseError?: string;
}) {
  const path = '/v1/reservations/' + initial.id;
  const load = useCallback((signal: AbortSignal) => request<Reservation>(path, { token, signal }), [path, token]);
  const result = useRead(load, 3500);
  const [updated, setUpdated] = useState<Reservation>();
  const reservation = updated ?? result.data ?? initial;
  const seconds = Math.max(0, Math.ceil((deadline(reservation) - now) / 1000));
  const pending = reservation.status === 'pending';
  const paymentRead = useCallback((signal: AbortSignal) => pending ?
    list<Payment>(path + '/payments', { token, signal }) : Promise.resolve([]), [path, token, pending]);
  const payments = useRead(paymentRead, pending && seconds > 0 ? 3500 : undefined);
  const [attempt, setAttempt] = useState<Payment>();
  const deposit = payments.data?.find(payment => payment.purpose === 'deposit' && ['pending', 'paid'].includes(payment.status))
    ?? (attempt && (payments.data?.find(payment => payment.id === attempt.id) ?? attempt));
  const paymentKey = useRef(randomUUID());
  const action = useAction();
  const [confirm, setConfirm] = useState(false);
  function createPayment() {
    return action.run(async () => {
      if (Date.now() >= deadline(reservation)) return;
      try {
        const payment = await request<Payment>(path + '/payments', {
          method: 'POST', token, key: paymentKey.current, body: { purpose: 'deposit', method: 'wallet' },
        });
        setAttempt(payment);
        if (payment.status !== 'pending' && payment.status !== 'paid') paymentKey.current = randomUUID();
      } finally {
        payments.refresh();
        result.refresh();
      }
    });
  }
  function cancel() {
    return action.run(async () => {
      const cancelled = await request<Reservation>(path, { method: 'PATCH', token, body: { status: 'cancelled' } });
      setUpdated(cancelled);
      track(cancelled);
      setConfirm(false);
      result.refresh();
    });
  }
  function checkout() {
    return action.run(async () => {
      if (Date.now() >= deadline(reservation)) return;
      if (!deposit?.checkoutUrl?.startsWith('https://')) return;
      await Linking.openURL(deposit.checkoutUrl);
    });
  }
  return <>
    <Copy tone="title">تفاصيل الحجز</Copy>
    <Card>
      <Copy tone="heading">{statusLabels[reservation.status]}</Copy>
      <Copy>{slotLabel(reservation.slot)} · {reservation.partySize} أشخاص</Copy>
      <Copy>مقدّم الحجز: {money(reservation.depositPiastres)}</Copy>
    </Card>
    {pending && <Card>
      <Copy tone="heading">{seconds ? 'الوقت الباقي لتأكيد الحجز' : 'مهلة الحجز خلصت'}</Copy>
      {seconds > 0 ? <>
        <Copy tone="title">{egyptianNumber.format(Math.floor(seconds / 60))}:{egyptianNumber.format(seconds % 60)}</Copy>
        {demo ? <Copy>ادفع المقدّم نقدًا عند الاستقبال، وبعد تأكيده تقدر تطلب من المنيو.</Copy> :
          deposit?.status === 'pending' ? (deposit.checkoutUrl ?
          <Button label="افتح صفحة الدفع" onPress={checkout} disabled={action.busy} /> :
          <Copy>جاري تجهيز الدفع بالمحفظة…</Copy>) :
          deposit?.status === 'paid' ? <Copy>تم الدفع. جاري تحديث الحجز…</Copy> :
          <Button label="ادفع المقدّم بالمحفظة" onPress={createPayment} disabled={action.busy || !payments.data} />}
        {payments.error && <LoadState error={payments.error} refresh={payments.refresh} />}
      </> : <Copy tone="muted">جاري تحديث الحجز وإتاحة الترابيزة.</Copy>}
      {releaseError && seconds === 0 && <Copy tone="error">{releaseError}</Copy>}
    </Card>}
    {result.error && <LoadState error={result.error} refresh={result.refresh} />}
    {action.error && <Copy tone="error">{action.error}</Copy>}
    {(reservation.status === 'confirmed' || reservation.status === 'seated') &&
      <Button label="المنيو والطلب المسبق" onPress={() => menu(reservation)} />}
    {(reservation.status === 'confirmed' || (pending && seconds > 0)) &&
      (confirm ? <Card><Copy>متأكد إنك عايز تلغي الحجز؟</Copy><Row>
        <Button label="أيوه، الغِ الحجز" onPress={cancel} disabled={action.busy} />
        <Button label="رجوع" onPress={() => setConfirm(false)} disabled={action.busy} secondary />
      </Row></Card> : <Button label="إلغاء الحجز" onPress={() => setConfirm(true)} disabled={action.busy} secondary />)}
  </>;
}

export function Preorder({ reservation, token }: { reservation: Reservation; token: string }) {
  const ordersPath = '/v1/reservations/' + reservation.id + '/orders';
  const loadItems = useCallback((signal: AbortSignal) => list<MenuItem>('/v1/branches/' + reservation.branchId + '/menu', { signal }), [reservation.branchId]);
  const loadOrders = useCallback((signal: AbortSignal) => list<Order>(ordersPath, { token, signal }), [ordersPath, token]);
  const items = useRead(loadItems, 20000);
  const orders = useRead(loadOrders, 12000);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [submitted, setSubmitted] = useState<Order>();
  const keys = useRef(new Map<string, string>());
  const action = useAction();
  const lines = Object.entries(cart).filter(([, quantity]) => quantity > 0)
    .sort(([a], [b]) => a.localeCompare(b)).map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
  function change(id: string, delta: number) {
    setCart(current => ({ ...current, [id]: Math.min(99, Math.max(0, (current[id] ?? 0) + delta)) }));
  }
  function submit() {
    return action.run(async () => {
      const fingerprint = JSON.stringify(lines);
      const key = keys.current.get(fingerprint) ?? randomUUID();
      keys.current.set(fingerprint, key);
      const order = await request<Order>(ordersPath, { token, key, method: 'POST', body: { items: lines } });
      keys.current.delete(fingerprint);
      setSubmitted(order);
      setCart({});
      orders.refresh();
    });
  }
  const available = items.data?.filter(item => item.available);
  const missing = available && lines.some(line => !available.some(item => item.id === line.menuItemId));
  return <>
    <Copy tone="title">المنيو</Copy>
    <Copy tone="muted">اختار اللي تحب تطلبه قبل ما توصل.</Copy>
    {!available ? <LoadState error={items.error} refresh={items.refresh} /> : available.length === 0 ? <Copy>مفيش أصناف متاحة دلوقتي.</Copy> :
      available.map(item => <Card key={item.id}>
        <Copy tone="heading">{item.name}</Copy>
        {!!item.description && <Copy tone="muted">{item.description}</Copy>}
        <Copy>{money(item.pricePiastres)}</Copy>
        <Row>
          <Button label={'زوّد ' + item.name} onPress={() => change(item.id, 1)}
            disabled={action.busy || (cart[item.id] ?? 0) === 99 || (!cart[item.id] && lines.length >= 50)} secondary />
          <Copy>{cart[item.id] ?? 0}</Copy>
          <Button label={'قلّل ' + item.name} onPress={() => change(item.id, -1)} disabled={action.busy || !cart[item.id]} secondary />
        </Row>
      </Card>)}
    {missing && <Card><Copy tone="error">في صنف في طلبك مبقاش متاح.</Copy>
      <Button label="شيل الأصناف اللي خلصت" onPress={() => setCart(Object.fromEntries(lines.filter(line =>
        available.some(item => item.id === line.menuItemId)).map(line => [line.menuItemId, line.quantity])))} secondary />
    </Card>}
    {action.error && <Copy tone="error">{action.error}</Copy>}
    <Button label="سجّل الطلب" onPress={submit} disabled={action.busy || !available || !lines.length || missing} />
    {submitted && <Copy>الطلب اتسجل. إجمالي الطلب: {money(submitted.totalPiastres)}</Copy>}
    <Copy tone="heading">طلبات الحجز</Copy>
    {!orders.data ? <LoadState error={orders.error} refresh={orders.refresh} /> : orders.data.length === 0 ? <Copy>لسه مفيش طلبات.</Copy> :
      orders.data.map(order => <Card key={order.id}>
        <Copy tone="heading">{orderLabels[order.status]}</Copy>
        {order.items.map(item => <Copy key={item.menuItemId}>{item.name} × {item.quantity} · {money(item.lineTotalPiastres)}</Copy>)}
        <Copy>الإجمالي: {money(order.totalPiastres)}</Copy>
      </Card>)}
  </>;
}

import { DishPhoto } from './marketplace/DishPhoto';
import { receiptPayload } from './receipt';
import { useGuestCopy } from './guestCopy';
import { randomUUID } from 'expo-crypto';
import { useCallback, useRef, useState } from 'react';
import { Image, Linking, Platform } from 'react-native';
import {
  apiOrigin, deadline, demo, DepositAttempt, DepositMethod, DepositMethodType, list, menuCopy, MenuItem, message,
  Order, Payment, request, Reservation,
} from './api';
import { LoadState } from './Discovery';
import { useTheme } from './theme';
import { useRead } from './hooks';
import { Button, Card, Copy, Input, Row } from './ui';

const statusLabels: Record<Reservation['status'], string> = {
  held: 'مستني تأكيد العربون',
  awaiting_transfer: 'مستني تحويل العربون',
  awaiting_review: 'التحويل تحت المراجعة',
  confirmed: 'مؤكد',
  seated: 'وصلت المطعم',
  completed: 'خلص',
  cancelled: 'اتلغى',
  expired: 'مهلته خلصت',
  rejected: 'التحويل اترفض',
};
const orderLabels = { placed: 'اتسجل', preparing: 'بيتحضّر', ready: 'جاهز', served: 'اتقدّم', cancelled: 'اتلغى' };

// The tenant's QR may be an absolute URL or a path on our own API origin.
const qrUri = (url: string) => /^https?:\/\//i.test(url) ? url : (apiOrigin ?? '').replace(/\/$/, '') + url;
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
  const { en, t, price, slot } = useGuestCopy();
  const load = useCallback((signal: AbortSignal) => list<Reservation>('/v1/reservations', { token, signal }), [token]);
  const { data, error, refresh } = useRead(load, 10000);
  return <>
    <Copy tone="title">{t('حجوزاتي')}</Copy>
    {!data ? <LoadState error={error} refresh={refresh} /> : data.length === 0 ? <Copy>{t('لسه معندكش حجوزات.')}</Copy> :
      data.map(reservation => <Card key={reservation.id}>
        <Copy tone="heading">{t(statusLabels[reservation.status])}</Copy>
        <Copy>{slot(reservation.slot)} · {reservation.partySize} {en ? 'guests' : 'أشخاص'}</Copy>
        <Copy>{en ? 'Deposit: ' : 'مقدّم الحجز: '}{price(reservation.depositPiastres)}</Copy>
        {reservation.status === 'rejected' && !!reservation.depositTransfer?.rejectionReason &&
          <Copy tone="error">{en ? 'Reason: ' : 'سبب الرفض: '}{reservation.depositTransfer.rejectionReason}</Copy>}
        <Button label={t('تفاصيل الحجز')} onPress={() => choose(reservation)} secondary />
      </Card>)}
  </>;
}

export function Booking({ initial, token, now, menu, track, releaseError }: {
  initial: Reservation; token: string; now: number; menu: (reservation: Reservation) => void;
  track: (reservation: Reservation) => void; releaseError?: string;
}) {
  const { en, t, price, slot } = useGuestCopy();
  const number = new Intl.NumberFormat(en ? 'en-EG' : 'ar-EG', { minimumIntegerDigits: 2, useGrouping: false });
  const clock = (seconds: number) => number.format(Math.floor(seconds / 60)) + ':' + number.format(seconds % 60);
  const path = '/v1/reservations/' + initial.id;
  const load = useCallback((signal: AbortSignal) => request<Reservation>(path, { token, signal }), [path, token]);
  const result = useRead(load, 3500);
  const [updated, setUpdated] = useState<Reservation>();
  const reservation = updated ?? result.data ?? initial;
  // Two windows belong to the guest: the 15 minute search hold and the longer
  // transfer window. While reception reviews there is no deadline at all.
  const held = reservation.status === 'held';
  const transferring = reservation.status === 'awaiting_transfer';
  const seconds = Math.max(0, Math.ceil((deadline(reservation) - now) / 1000));
  const paymentRead = useCallback((signal: AbortSignal) => held || transferring ?
    list<Payment>(path + '/payments', { token, signal }) : Promise.resolve([]), [path, token, held, transferring]);
  const payments = useRead(paymentRead, (held && seconds > 0) || transferring ? 3500 : undefined);
  const [attempt, setAttempt] = useState<DepositAttempt>();
  const deposit = payments.data?.find(payment => payment.purpose === 'deposit' && ['pending', 'paid'].includes(payment.status))
    ?? (attempt && (payments.data?.find(payment => payment.id === attempt.id) ?? attempt));
  // The accounts and QR images are the tenant's own, served by the API.
  const methodsRead = useCallback((signal: AbortSignal) => transferring ?
    list<DepositMethod>('/v1/deposit-methods', { signal }) : Promise.resolve([]), [transferring]);
  const methods = useRead(methodsRead);
  const [method, setMethod] = useState<DepositMethodType>();
  const [reference, setReference] = useState('');
  const [receipt, setReceipt] = useState('');
  const [formError, setFormError] = useState<string>();
  const paymentKeys = useRef(new Map<string, string>());
  const action = useAction();
  const claim = useAction();
  const [confirm, setConfirm] = useState(false);
  function paymentKey(kind: string) {
    const key = paymentKeys.current.get(kind) ?? randomUUID();
    paymentKeys.current.set(kind, key);
    return key;
  }
  function createPayment(kind: 'wallet' | 'transfer') {
    return action.run(async () => {
      if (Date.now() >= deadline(reservation)) return;
      try {
        const payment = await request<DepositAttempt>(path + '/payments', {
          method: 'POST', token, key: paymentKey(kind), body: { purpose: 'deposit', method: kind },
        });
        setAttempt(payment);
        if (payment.status !== 'pending' && payment.status !== 'paid') paymentKeys.current.delete(kind);
      } finally {
        payments.refresh();
        result.refresh();
      }
    });
  }
  function chooseReceipt() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      setReceipt('');
      const reject = () => setFormError(en ? 'Choose a PNG, JPEG or WebP up to 32 KB.' : 'اختار صورة PNG أو JPEG أو WebP حتى ٣٢ كيلوبايت.');
      if (file.size > 32768) return reject();
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const value = String(reader.result);
        if (!receiptPayload(value)?.receiptImage) return reject();
        setFormError(undefined);
        setReceipt(value);
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }
  function submitTransfer() {
    if (!deposit || !method) return;
    const transferReference = reference.trim();
    const receiptImageUrl = receipt.trim();
    if (transferReference.length < 4 || transferReference.length > 64) {
      setFormError('اكتب رقم العملية أو المرجع من البنك (٤ حروف على الأقل).');
      return;
    }
    const image = receiptPayload(receiptImageUrl);
    if (!image) {
      setFormError('حط لينك صورة الإيصال (https://…).');
      return;
    }
    setFormError(undefined);
    void claim.run(async () => {
      await request(path + '/transfer', {
        method: 'POST', token,
        body: { paymentId: deposit.id, depositMethod: method, transferReference, ...image },
      });
      setReference('');
      setReceipt('');
      setMethod(undefined);
      payments.refresh();
      result.refresh();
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
  const cancellable = held || transferring ? seconds > 0 : ['awaiting_review', 'confirmed'].includes(reservation.status);
  return <>
    <Copy tone="title">{t('تفاصيل الحجز')}</Copy>
    <Card>
      <Copy tone="heading">{t(statusLabels[reservation.status])}</Copy>
      <Copy>{slot(reservation.slot)} · {reservation.partySize} {en ? 'guests' : 'أشخاص'}</Copy>
      <Copy>{en ? 'Sitting length: ' : 'مدة القعدة: '}{number.format(reservation.durationMinutes)} {en ? 'minutes' : 'دقيقة'}</Copy>
      <Copy>{en ? 'Deposit: ' : 'مقدّم الحجز: '}{price(reservation.depositPiastres)}</Copy>
    </Card>
    {held && <Card>
      <Copy tone="heading">{seconds ? t('الوقت الباقي لتأكيد الحجز') : t('مهلة الحجز خلصت')}</Copy>
      {seconds > 0 ? <>
        <Copy tone="title">{clock(seconds)}</Copy>
        {demo ? <Copy>{t('ادفع المقدّم نقدًا عند الاستقبال، وبعد تأكيده تقدر تطلب من المنيو.')}</Copy> : null}
          <>
          {!demo && <Copy tone="muted">{t('اختار طريقة دفع المقدّم: المحفظة أو تحويل على حساب المطعم.')}</Copy>}
          {deposit?.status === 'pending' && deposit.checkoutUrl ?
            <Button label={t('افتح صفحة الدفع')} onPress={checkout} disabled={action.busy} /> :
            deposit?.status === 'pending' && attempt?.method === 'transfer' ? <Copy>{t('جاري تجهيز التحويل…')}</Copy> :
            deposit?.status === 'paid' ? <Copy>{t('تم الدفع. جاري تحديث الحجز…')}</Copy> : <>
              {!demo && <Button label={t('ادفع المقدّم بالمحفظة')} onPress={() => createPayment('wallet')} disabled={action.busy || !payments.data} />}
              <Button label={t('حوّل المقدّم على حساب المطعم')} onPress={() => createPayment('transfer')} disabled={action.busy || !payments.data} secondary />
            </>}
        </>
        {payments.error && <LoadState error={payments.error} refresh={payments.refresh} />}
      </> : <Copy tone="muted">{t('جاري تحديث الحجز وإتاحة الترابيزة.')}</Copy>}
      {releaseError && seconds === 0 && <Copy tone="error">{t(releaseError)}</Copy>}
    </Card>}
    {transferring && <Card>
      <Copy tone="heading">{seconds ? t('حوّل المقدّم وسجّل الإيصال') : t('مهلة التحويل خلصت')}</Copy>
      {seconds > 0 ? <>
        <Copy tone="title">{clock(seconds)}</Copy>
        <Copy>{en
          ? `Transfer ${price(reservation.depositPiastres)}, then submit the bank reference and receipt image link.`
          : `حوّل ${price(reservation.depositPiastres)} على الحساب اللي يناسبك، وبعدها سجّل رقم العملية وحط لينك صورة الإيصال.`}</Copy>
        {!methods.data ? <LoadState error={methods.error} refresh={methods.refresh} /> :
          methods.data.length === 0 ? <Copy tone="error">{t('المطعم لسه مضبطش حسابات التحويل. كلم الاستقبال.')}</Copy> :
          methods.data.map(item => <Card key={item.method}>
            <Copy tone="heading">{item.accountLabel}</Copy>
            <Copy>{item.method === 'instapay' ? item.instapayAddress : item.accountNumber}</Copy>
            {!!item.qrImageUrl && <Image accessibilityLabel={'QR ' + item.accountLabel} source={{ uri: qrUri(item.qrImageUrl) }}
              style={{ width: 160, height: 160, borderRadius: 12 }} />}
            {!!item.qrImageUrl && /^https:\/\//i.test(qrUri(item.qrImageUrl)) &&
              <Button label={t('افتح صورة الـQR')} onPress={() => void Linking.openURL(qrUri(item.qrImageUrl))} secondary />}
            <Button label={method === item.method ? t('الطريقة المختارة') : t('اختار الطريقة دي')}
              selected={method === item.method} onPress={() => setMethod(item.method)} secondary />
          </Card>)}
        <Input label={t('رقم العملية أو المرجع من البنك')} value={reference} onChangeText={setReference} />
        {Platform.OS === 'web' && <Button secondary label={en ? 'Choose receipt image (32 KB)' : 'اختار صورة الإيصال (٣٢ كيلوبايت)'} onPress={chooseReceipt} disabled={claim.busy}/>}
        {receipt.startsWith('data:') ? <Button secondary label={en ? 'Remove attached receipt' : 'حذف الإيصال المرفق'} onPress={() => setReceipt('')} /> :
          <Input label={t('لينك صورة الإيصال (https://…)')} value={receipt} onChangeText={setReceipt} />}
        {(formError || claim.error) && <Copy tone="error">{t(formError ?? claim.error)}</Copy>}
        <Button label={claim.busy ? t('جاري التسجيل…') : t('سجّل التحويل')}
          disabled={claim.busy || !method || !deposit} onPress={submitTransfer} />
        {!deposit && <Copy tone="muted">{t('مفيش دفعة تحويل مفتوحة للحجز ده. ارجع للخطوة اللي قبلها واختار التحويل تاني.')}</Copy>}
      </> : <Copy tone="muted">{t('مهلة التحويل خلصت والترابيزة اتسابت. احجز من جديد.')}</Copy>}
    </Card>}
    {reservation.status === 'awaiting_review' && <Card>
      <Copy tone="heading">{t('بيتم مراجعة التحويل في الاستقبال')}</Copy>
      <Copy tone="muted">{t('الاستقبال بيراجع الإيصال ورقم العملية. الترابيزة محجوزة لك لحد ما يخلص المراجعة، ومفيش مهلة بتخلص في الوقت ده.')}</Copy>
      {!!reservation.depositTransfer?.reference && <Copy>{en ? 'Reference: ' : 'الرقم المرجعي: '}{reservation.depositTransfer.reference}</Copy>}
    </Card>}
    {reservation.status === 'rejected' && <Card>
      <Copy tone="heading">{t('التحويل اترفض')}</Copy>
      <Copy tone="error">{reservation.depositTransfer?.rejectionReason ?? t('الاستقبال رفض التحويل.')}</Copy>
      <Copy tone="muted">{t('الترابيزة اتسابت وممكن تحجز من جديد.')}</Copy>
    </Card>}
    {result.error && <LoadState error={result.error} refresh={result.refresh} />}
    {action.error && <Copy tone="error">{t(action.error)}</Copy>}
    {(reservation.status === 'confirmed' || reservation.status === 'seated') &&
      <Button label={t('المنيو والطلب المسبق')} onPress={() => menu(reservation)} />}
    {cancellable &&
      (confirm ? <Card><Copy>{t('متأكد إنك عايز تلغي الحجز؟')}</Copy><Row>
        <Button label={t('أيوه، الغِ الحجز')} onPress={cancel} disabled={action.busy} />
        <Button label={t('رجوع')} onPress={() => setConfirm(false)} disabled={action.busy} secondary />
      </Row></Card> : <Button label={t('إلغاء الحجز')} onPress={() => setConfirm(true)} disabled={action.busy} secondary />)}
  </>;
}

export function Preorder({ reservation, token }: { reservation: Reservation; token: string }) {
  const { en, t, price } = useGuestCopy();
  const { language } = useTheme();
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
    <Copy tone="title">{t('المنيو')}</Copy>
    <Copy tone="muted">{t('اختار اللي تحب تطلبه قبل ما توصل.')}</Copy>
    {!available ? <LoadState error={items.error} refresh={items.refresh} /> : available.length === 0 ? <Copy>{t('مفيش أصناف متاحة دلوقتي.')}</Copy> :
      available.map(item => {
        const { tagline, story } = menuCopy(item, language);
        return <Card key={item.id}>
          <DishPhoto item={item} en={en} radius={12} />
          <Copy tone="heading">{item.name}</Copy>
          {tagline && <Copy tone="accent">{tagline}</Copy>}
          {story && <Copy tone="muted">{story}</Copy>}
          <Copy>{price(item.pricePiastres)}</Copy>
          <Row>
            <Button label={t('زوّد ') + item.name} onPress={() => change(item.id, 1)}
              disabled={action.busy || (cart[item.id] ?? 0) === 99 || (!cart[item.id] && lines.length >= 50)} secondary />
            <Copy>{cart[item.id] ?? 0}</Copy>
            <Button label={t('قلّل ') + item.name} onPress={() => change(item.id, -1)} disabled={action.busy || !cart[item.id]} secondary />
          </Row>
        </Card>;
      })}
    {missing && <Card><Copy tone="error">{t('في صنف في طلبك مبقاش متاح.')}</Copy>
      <Button label={t('شيل الأصناف اللي خلصت')} onPress={() => setCart(Object.fromEntries(lines.filter(line =>
        available.some(item => item.id === line.menuItemId)).map(line => [line.menuItemId, line.quantity])))} secondary />
    </Card>}
    {action.error && <Copy tone="error">{t(action.error)}</Copy>}
    <Button label={t('سجّل الطلب')} onPress={submit} disabled={action.busy || !available || !lines.length || missing} />
    {submitted && <Copy>{en ? 'Order placed. Total: ' : 'الطلب اتسجل. إجمالي الطلب: '}{price(submitted.totalPiastres)}</Copy>}
    <Copy tone="heading">{t('طلبات الحجز')}</Copy>
    {!orders.data ? <LoadState error={orders.error} refresh={orders.refresh} /> : orders.data.length === 0 ? <Copy>{t('لسه مفيش طلبات.')}</Copy> :
      orders.data.map(order => <Card key={order.id}>
        <Copy tone="heading">{t(orderLabels[order.status])}</Copy>
        {order.items.map(item => <Copy key={item.menuItemId}>{item.name} × {item.quantity} · {price(item.lineTotalPiastres)}</Copy>)}
        <Copy>{en ? 'Total: ' : 'الإجمالي: '}{price(order.totalPiastres)}</Copy>
      </Card>)}
  </>;
}

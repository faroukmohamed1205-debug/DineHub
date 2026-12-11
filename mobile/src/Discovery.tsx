import { useGuestCopy } from './guestCopy';
import { useCallback, useState } from 'react';
import { Branch, list, Restaurant, Slot, Table, availability, Mood, moods, digits, DEFAULT_SITTING_MINUTES } from './api';
import { useRead } from './hooks';
import { Button, Card, Copy, Input, Loading, Row } from './ui';

export type Search = { slot: Slot; partySize: number; mood?: Mood };
export function LoadState({ error, refresh }: { error?: string; refresh: () => void }) {
  const { t } = useGuestCopy();
  return error ? <Card><Copy tone="error">{t(error)}</Copy><Button label={t('جرّب تاني')} onPress={refresh} secondary /></Card> : <Loading />;
}
export function Restaurants({ choose }: { choose: (restaurant: Restaurant) => void }) {
  const { t } = useGuestCopy();
  const load = useCallback((signal: AbortSignal) => list<Restaurant>('/v1/restaurants', { signal }), []);
  const { data, error, refresh } = useRead(load);
  return <>
    <Copy tone="title">{t('المطاعم')}</Copy>
    <Copy tone="muted">{t('اختار مطعم وشوف الترابيزات المتاحة.')}</Copy>
    {!data ? <LoadState error={error} refresh={refresh} /> : data.length === 0 ? <Copy>{t('مفيش مطاعم متاحة دلوقتي.')}</Copy> :
      data.map(restaurant => <Card key={restaurant.id}><Copy tone="heading">{restaurant.name}</Copy>
        <Button label={t('شوف الفروع')} onPress={() => choose(restaurant)} secondary />
      </Card>)}
  </>;
}
export function Branches({ restaurant, choose }: { restaurant: Restaurant; choose: (branch: Branch) => void }) {
  const { t } = useGuestCopy();
  const load = useCallback((signal: AbortSignal) => list<Branch>('/v1/restaurants/' + restaurant.id + '/branches', { signal }), [restaurant.id]);
  const { data, error, refresh } = useRead(load);
  return <>
    <Copy tone="title">{restaurant.name}</Copy>
    <Copy tone="muted">{t('اختار الفرع اللي يناسبك.')}</Copy>
    {!data ? <LoadState error={error} refresh={refresh} /> : data.length === 0 ? <Copy>{t('مفيش فروع متاحة.')}</Copy> :
      data.map(branch => <Card key={branch.id}><Copy tone="heading">{branch.name}</Copy><Copy>{branch.address}</Copy>
        <Button label={t('شوف الترابيزات')} onPress={() => choose(branch)} secondary />
      </Card>)}
  </>;
}
const localFormat = (timeZone: string) => new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function readLocal(value: string, timeZone: string) {
  const target = Date.parse(value.replace(' ', 'T') + ':00Z');
  if (!Number.isFinite(target)) return NaN;
  const format = localFormat(timeZone);
  let estimate = target;
  for (let attempt = 0; attempt < 3; attempt++) {
    const rendered = format.format(estimate);
    if (rendered === value) return estimate;
    estimate += target - Date.parse(rendered.replace(' ', 'T') + ':00Z');
  }
  return NaN;
}
export function Tables({ branch, initial, choose }: { branch: Branch; initial?: Search; choose: (table: Table, search: Search) => void }) {
  const { t } = useGuestCopy();
  const initialTime = localFormat(branch.timeZone).format(initial ? Date.parse(initial.slot.startAt) : Date.now() + 60 * 60_000);
  const [when, setWhen] = useState(initialTime);
  const [party, setParty] = useState(String(initial?.partySize ?? 2));
  const [search, setSearch] = useState<Search | undefined>(initial);
  const [mood, setMood] = useState<Mood | undefined>(initial?.mood);
  const [error, setError] = useState<string>();
  function submit(selectedMood: Mood | undefined) {
    setMood(selectedMood);
    const startAt = readLocal(digits(when.trim()), branch.timeZone);
    const partySize = Number(digits(party));
    if (!Number.isFinite(startAt) || startAt <= Date.now() || !Number.isInteger(partySize) || partySize < 1 || partySize > 32767) {
      setError('اختار معاد في المستقبل، وعدد أشخاص صحيح.');
      setSearch(undefined);
      return;
    }
    setError(undefined);
    // The guest picks the start. The house fixes how long the table is held, so the
    // search asks availability for exactly the window the server will write.
    setSearch({
      slot: {
        startAt: new Date(startAt).toISOString(),
        endAt: new Date(startAt + (branch.sittingMinutes ?? DEFAULT_SITTING_MINUTES) * 60_000).toISOString(),
      },
      partySize,
      mood: selectedMood,
    });
  }
  return <>
    <Copy tone="title">{t('احجز حسب مزاجك')}</Copy>
    <Copy tone="muted">{branch.name} · {branch.address}</Copy>
    <Card>
      <Input label={t('المعاد بتوقيت الفرع (سنة-شهر-يوم ساعة:دقيقة)')} value={when} onChangeText={setWhen} />
      <Input label={t('عدد الأشخاص')} value={party} onChangeText={setParty} keyboardType="number-pad" />
      <Copy tone="muted">{t('مدة القعدة بتتحدد عندنا تلقائيًا. اختار المعاد وعدد الأشخاص والجو اللي يناسبك.')}</Copy>
      <Copy tone="heading">{t('تحب تقعد في جو إيه؟')}</Copy>
      <Row>
        <Button label={t('الكل')} selected={!mood} onPress={() => submit(undefined)} secondary />
        {(Object.entries(moods) as [Mood, string][]).map(([key, label]) =>
          <Button key={key} label={t(label)} selected={mood === key} onPress={() => submit(key)} secondary />)}
      </Row>
      {error && <Copy tone="error">{t(error)}</Copy>}
      <Button label={t('دور على ترابيزة')} onPress={() => submit(mood)} />
    </Card>
    {search && <Results branch={branch} search={search} choose={choose} />}
  </>;
}
function Results({ branch, search, choose }: { branch: Branch; search: Search; choose: (table: Table, search: Search) => void }) {
  const { en, t } = useGuestCopy();
  const path = availability(branch, search.slot, search.partySize, search.mood);
  const read = useCallback((signal: AbortSignal) => list<Table>(path, { signal }), [path]);
  const { data, error, refresh } = useRead(read, 15000);
  return <>
    <Copy tone="heading">{t('الترابيزات المتاحة')}</Copy>
    {!data ? <LoadState error={error} refresh={refresh} /> : data.length === 0 ? <Copy>{t('مفيش ترابيزات متاحة للاختيار ده.')}</Copy> :
      data.map(table => <Card key={table.id}><Copy tone="heading">{table.label}</Copy><Copy>{t(moods[table.mood])} · {en ? `Seats ${table.capacity}` : `تسع ${table.capacity} أشخاص`}</Copy>
        <Button label={t('التفاصيل')} onPress={() => choose(table, search)} secondary />
      </Card>)}
  </>;
}
export function Detail({ branch, table, search, book, waiting, error }: {
  branch: Branch; table: Table; search: Search; book: () => void; waiting: boolean; error?: string;
}) {
  const { en, t, price, slot } = useGuestCopy();
  const path = availability(branch, search.slot, search.partySize, search.mood);
  const read = useCallback(async (signal: AbortSignal) => (await list<Table>(path, { signal })).some(item => item.id === table.id), [path, table.id]);
  const result = useRead(read, 10000);
  return <>
    <Copy tone="title">{table.label}</Copy>
    <Copy tone="muted">{branch.name} · {t(moods[table.mood])}</Copy>
    <Card>
      <Copy tone="heading">{t('تفاصيل القعدة')}</Copy>
      <Copy>{slot(search.slot, branch.timeZone)}</Copy>
      <Copy>{en ? `Guests: ${search.partySize} · Seats ${table.capacity}` : `عدد الضيوف: ${search.partySize} · الترابيزة تسع ${table.capacity}`}</Copy>
      <Copy>{en ? 'Deposit: ' : 'مقدّم الحجز: '}{price(branch.depositPiastres)}</Copy>
      {result.data === undefined ? <LoadState error={result.error} refresh={result.refresh} /> :
        <Copy tone={result.data ? 'body' : 'error'}>{result.data ? t('متاحة في المعاد ده') : t('الترابيزة مش متاحة في المعاد ده')}</Copy>}
      {error && <Copy tone="error">{t(error)}</Copy>}
      <Button label={waiting ? t('جاري الحجز…') : t('احجز الترابيزة')} disabled={!result.data || waiting} onPress={book} />
    </Card>
  </>;
}

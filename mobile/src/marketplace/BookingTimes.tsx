import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ApiError, DEFAULT_SITTING_MINUTES, digits, type Branch } from '../api';
import type { Search } from '../Discovery';
import { useRead } from '../hooks';
import { clockText, shiftDay, slotsNear, wallTime } from './branch-time';
import { nextSlot, readAvailability } from './catalog';
import { useCopy } from './copy';
import { Field } from './Field';
import { MButton, MChip, MLoading, MRow, T } from './kit';

export function BookingTimes({ branch, initial, select }: {
  branch: Branch; initial?: Search; select: (search: Search) => void;
}) {
  const { language, numerals, t } = useCopy();
  const ar = language === 'ar';
  const zone = branch.timeZone;
  const duration = branch.sittingMinutes ?? DEFAULT_SITTING_MINUTES;
  const [start] = useState(() => wallTime(Date.parse((initial?.slot ?? nextSlot()).startAt), zone));
  const [day, setDay] = useState(start.slice(0, 10));
  const [week, setWeek] = useState(start.slice(0, 10));
  const [clock, setClock] = useState(start.slice(11));
  const [party, setParty] = useState(String(initial?.partySize ?? 2));
  const [mood, setMood] = useState(initial?.mood);
  const [dirty, setDirty] = useState(false);
  const size = Number(digits(party).trim());
  const valid = Number.isInteger(size) && size > 0 && size <= 32767 && !!clockText(clock);
  const today = wallTime(Date.now(), zone).slice(0, 10);
  const load = useCallback(async (signal: AbortSignal) => {
    if (dirty || !valid) return [];
    const options = slotsNear(day, clock, zone, duration, Date.now());
    return Promise.all(options.map(async ({ label, slot }) => {
      try {
        const tables = await readAvailability(branch, slot, size, mood, signal);
        return { label, slot, count: tables.length };
      } catch (err) {
        const closed = err instanceof ApiError && ['OUTSIDE_SERVICE_HOURS', 'SLOT_UNAVAILABLE'].includes(err.code);
        return { label, slot, count: closed ? 0 : null };
      }
    }));
  }, [branch, clock, day, dirty, duration, mood, size, valid, zone]);
  const times = useRead(load, 60000);
  const free = times.data?.filter(row => row.count && Date.parse(row.slot.startAt) > Date.now());
  const failed = times.error || times.data?.some(row => row.count === null);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(week, i));
  const dayName = (date: string) => new Intl.DateTimeFormat(ar ? 'ar-EG' : 'en-GB', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short',
  }).format(new Date(date + 'T12:00:00Z'));
  return (
    <View style={{ gap: 12 }}>
      <T tone="caption" muted>{zone} · {numerals(duration)} {ar ? 'دقيقة' : 'min'}</T>
      <MRow style={{ flexWrap: 'wrap' }}>
        <MButton variant="ghost" label={ar ? 'السابق' : 'Previous'} disabled={week <= today}
          onPress={() => setWeek(shiftDay(week, -7) < today ? today : shiftDay(week, -7))} />
        <MButton variant="ghost" label={ar ? 'النهارده' : 'Today'} onPress={() => { setWeek(today); setDay(today); }} />
        <MButton variant="ghost" label={ar ? 'التالي' : 'Next'} onPress={() => setWeek(shiftDay(week, 7))} />
      </MRow>
      <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
        {days.filter(date => date >= today).map(date =>
          <MChip key={date} label={dayName(date)} selected={date === day} onPress={() => setDay(date)} />)}
      </ScrollView>
      {mood && <MButton variant="ghost" label={ar ? 'إلغاء فلتر القعدة وعرض كل الترابيزات' : 'Clear seating filter and show all tables'}
        onPress={() => setMood(undefined)} />}
      <Field label={t('explore.partySize')} value={party} keyboardType="number-pad"
        onChangeText={value => { setParty(value); setDirty(true); }} />
      <MRow style={{ flexWrap: 'wrap' }}>
        {[1, 2, 3, 4, 5, 6].map(n => <MChip key={n} label={numerals(n)} selected={n === size}
          onPress={() => { setParty(String(n)); setDirty(false); }} />)}
      </MRow>
      <Field label={ar ? 'وقت قريب من (مثال الساعة ٨ بالليل)' : 'Preferred time (e.g. 8 pm)'}
        value={clock} onChangeText={value => { setClock(value); setDirty(true); }} />
      <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
        {['09:00', '12:00', '14:00', '16:00', '18:00', '20:00', '22:00', '23:00'].map(value =>
          <MChip key={value} label={numerals(value)} selected={clockText(clock) === value}
            onPress={() => { setClock(value); setDirty(false); }} />)}
      </ScrollView>
      {!valid && <T>{ar ? 'راجع الوقت وعدد الأشخاص' : 'Check the time and party size'}</T>}
      <MButton variant="secondary" label={ar ? 'تحقق من المواعيد' : 'Check times'} disabled={!valid}
        onPress={() => { if (dirty) setDirty(false); else times.refresh(); }} />
      {valid && !dirty && <>
        <T tone="heading">{dayName(day)} · {numerals(size)} {ar ? 'أفراد' : 'guests'}</T>
        {!times.data && !failed && <MLoading />}
        {failed && <T>{t('card.availabilityUnknown')}</T>}
        {!failed && free?.length === 0 && <T>{ar ? 'مفيش موعد متاح قريب من الوقت ده. جرّب وقت تاني.' : 'No nearby slots. Try another time.'}</T>}
        {!!free?.length && <T tone="caption" muted>{ar ? 'اختار ميعاد متاح عشان تشوف الترابيزات' : 'Choose an available time to see tables'}</T>}
        <MRow style={{ flexWrap: 'wrap', gap: 8 }}>
          {free?.map(({ label, slot }) => <MButton key={label} label={numerals(label)}
            onPress={() => {
              if (Date.parse(slot.startAt) <= Date.now()) { times.refresh(); return; }
              select({ slot, partySize: size, mood });
            }} />)}
        </MRow>
      </>}
    </View>
  );
}

import { DishPhoto } from './DishPhoto';
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { money } from '../api';
import { pick, type RestaurantCardModel } from './catalog';
import { useCopy } from './copy';
import { diningRequest, parseBudget, pickVenue, recommendDishes } from './dining';
import { MButton, MCard, MChip, MRow, T } from './kit';
import type { MenuDish } from './menu';
import { isSoldOut } from './menu-route';
import { useMarketplace } from './provider';

export function VenuePick({ visible, all, favorite, open }: {
  visible: RestaurantCardModel[]; all: RestaurantCardModel[];
  favorite: (id: string) => boolean; open: (card: RestaurantCardModel) => void;
}) {
  const { language } = useCopy();
  const ar = language === 'ar';
  const [choice, setChoice] = useState<string>();
  const cuisines = new Map<string, string>();
  for (const card of visible) {
    if (card.available && card.cuisine?.slug) cuisines.set(card.cuisine.slug, pick(card.cuisine, language));
  }
  const filter = choice && cuisines.has(choice) ? choice : undefined;
  const best = pickVenue(visible, all, favorite, filter);
  if (!cuisines.size) return null;
  const why = best?.reason === 'similar' ? (ar ? 'نفس نوع الأكل اللي في مفضلتك' : 'Same cuisine as a favorite')
    : best?.reason === 'saved' ? (ar ? 'من مفضلتك' : 'From your favorites')
    : best?.reason === 'choice' ? (ar ? 'حسب اختيارك' : 'Matches your choice')
    : (ar ? 'مفتوح دلوقتي' : 'Open now');
  return (
    <View style={{ backgroundColor: '#103C34', borderRadius: 22, padding: 18, gap: 12 }}>
      <T tone="caption" color="#F3D49A">{ar ? 'اختيار داين هب' : 'DINEHUB PICKS'}</T>
      <T tone="title" color="#FFFFFF">{ar ? 'نفسك في إيه النهارده؟' : 'What are you craving?'}</T>
      <MRow style={{ flexWrap: 'wrap', gap: 8 }}>
        {Array.from(cuisines, ([slug, label]) => (
          <MChip key={slug} label={label} selected={filter === slug}
            onPress={() => setChoice(filter === slug ? undefined : slug)} />
        ))}
      </MRow>
      {best ? (
        <View style={{ gap: 6, borderTopColor: '#477168', borderTopWidth: 1, paddingTop: 12 }}>
          <T tone="heading" color="#FFFFFF">{pick(best.venue.name, language)}</T>
          <T tone="caption" color="#D6EAE4">
            {[why, best.venue.area && pick(best.venue.area, language),
              best.venue.openNow === false && (ar ? 'مغلق حاليًا' : 'Closed now')].filter(Boolean).join(' · ')}
          </T>
          <MButton variant="secondary" label={ar ? 'شوف المطعم والمواعيد' : 'View restaurant and times'}
            onPress={() => open(best.venue)} />
        </View>
      ) : <T color="#FFFFFF">{ar ? 'اختار نوع الأكل عشان نرشحلك مطعم' : 'Choose a cuisine for a suggestion'}</T>}
    </View>
  );
}

export function DishPicks({ dishes, choose }: { dishes: MenuDish[]; choose: (dish: MenuDish) => void }) {
  const { language, numerals } = useCopy();
  const { app } = useMarketplace();
  const ar = language === 'ar';
  const [expanded, expand] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [badRequest, setBadRequest] = useState(false);
  const [query, setQuery] = useState('');
  const [budget, setBudget] = useState('');
  const [guests, setGuests] = useState(1);
  const limit = parseBudget(budget);
  const field = {
    color: app.colors.text, backgroundColor: app.colors.surfaceAlt, padding: 12, borderRadius: 12,
    minHeight: 48, fontSize: 16, textAlign: ar ? 'right' as const : 'left' as const,
  };
  const label = ar ? 'ميزانية المجموعة بالجنيه (اختياري)' : 'Group budget in EGP (optional)';
  const prompt = ar ? 'احنا ٤ وعايزين فراخ بميزانية ٢٠٠٠ جنيه' : 'Chicken for 4 under 2000 EGP';
  function suggest() {
    const parsed = diningRequest(phrase, guests, budget);
    setBadRequest(!parsed);
    setDirty(false);
    if (!parsed) return;
    setQuery(parsed.query);
    setGuests(parsed.guests);
    setBudget(parsed.budget);
  }
  const rows = expanded && !dirty && !badRequest && (query.trim() || limit)
    ? recommendDishes(dishes, query, guests, limit, isSoldOut) : [];
  return (
    <MCard style={{ gap: 12 }}>
      <MButton variant="secondary" onPress={() => expand(!expanded)}
        label={expanded ? (ar ? 'إخفاء الاقتراحات' : 'Hide suggestions') : (ar ? 'رشّحلي حسب ذوقي وميزانيتي' : 'Help me choose within budget')} />
      {expanded && <>
        <T tone="heading">{ar ? 'هنطلب إيه؟' : 'What sounds good?'}</T>
        <TextInput accessibilityLabel={prompt} placeholder={prompt} placeholderTextColor={app.colors.textMuted}
          style={field} value={phrase} onChangeText={value => {
            setPhrase(value);
            setDirty(Boolean(value.trim()));
            setQuery('');
            setBadRequest(false);
          }} maxLength={100} onSubmitEditing={suggest} />
        <MButton label={ar ? 'اقترح من المنيو' : 'Find dishes'} onPress={suggest} disabled={!phrase.trim()} />
        {badRequest && <T>{ar ? 'جرّب اسم الأكلة وعدد من ١ لـ٦ وميزانية بالجنيه. اسأل المطعم عن الحساسية والاستبعادات.' : 'Try a dish, 1–6 people and whole EGP. Ask staff about allergies and exclusions.'}</T>}
        {query ? <T>{ar ? 'نتائج لـ ' : 'Matches for '}{query}</T> : null}
        <T>{ar ? 'عدد الأشخاص' : 'People'}</T>
        <MRow style={{ flexWrap: 'wrap', gap: 6 }}>
          {[1, 2, 3, 4, 5, 6].map(n => <MChip key={n} label={numerals(n)} selected={guests === n} onPress={() => setGuests(n)} />)}
        </MRow>
        <T>{label}</T>
        <TextInput accessibilityLabel={label} style={field} keyboardType="number-pad" value={budget} onChangeText={setBudget} />
        <T muted tone="caption">{ar
          ? 'كل اقتراح بديل مستقل. السعر المبدئي لطلب واحد لكل شخص قبل التخصيص. راجع الكمية والحساسية مع المطعم.'
          : 'Each option is separate. Starting total for one per person before customization. Confirm quantities and allergies with staff.'}</T>
        {badRequest || dirty ? null : limit === 0 ? <T>{ar ? 'اكتب مبلغ صحيح أكبر من صفر' : 'Enter a positive whole amount'}</T>
          : rows.length ? rows.map(({ dish, total }) => (
            <View key={dish.id} style={{ gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: app.colors.surfaceAlt }}>
              <DishPhoto item={dish} en={!ar} radius={app.radius.lg} />
              <T tone="heading">{ar ? dish.nameAr || dish.name : dish.name}</T>
              <T>{numerals(guests)} × {money(dish.pricePiastres, language)} · {ar ? 'من ' : 'from '}{money(total, language)}</T>
              <MButton label={ar ? 'اختار التفاصيل والكمية' : 'Choose options and quantity'} onPress={() => choose(dish)} />
            </View>
          )) : <T>{query.trim() || limit ? (ar ? 'مفيش نتيجة مناسبة. جرّب صنف تاني أو غيّر الميزانية.' : 'No match. Try another dish or budget.')
            : (ar ? 'اكتب الصنف أو الميزانية عشان نبدأ' : 'Enter a dish or budget to start')}</T>}
      </>}
    </MCard>
  );
}

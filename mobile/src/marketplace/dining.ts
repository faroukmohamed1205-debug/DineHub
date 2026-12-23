import type { MenuDish } from './menu';
import type { RestaurantCardModel } from './catalog';

type Venue = Pick<RestaurantCardModel, 'restaurantId' | 'available' | 'openNow' | 'cuisine'>;
type Dish = Pick<MenuDish, 'id' | 'name' | 'nameAr' | 'description' | 'descriptionAr' | 'pricePiastres' | 'categorySlug' | 'available'>;

// Use only the current public results and the signed-in customer's own favorites.
export function pickVenue<T extends Venue>(
  visible: T[], all: T[], favorite: (id: string) => boolean, cuisine?: string,
) {
  const tastes = new Set(all.filter(v => favorite(v.restaurantId)).map(v => v.cuisine?.slug).filter(Boolean));
  const ranked = visible.filter(v => v.available === true && (!cuisine || v.cuisine?.slug === cuisine))
    .map(venue => {
      const saved = favorite(venue.restaurantId);
      const similar = !!venue.cuisine?.slug && tastes.has(venue.cuisine.slug);
      const reason = cuisine ? 'choice' : similar && !saved ? 'similar' : saved ? 'saved' : 'open';
      const score = (similar && !saved ? 4 : saved ? 2 : 0) + (venue.openNow ? 1 : 0);
      return { venue, reason, score };
    }).filter(row => row.score > 0 || cuisine);
  return ranked.sort((a, b) => b.score - a.score || a.venue.restaurantId.localeCompare(b.venue.restaurantId))[0];
}

export function normalize(text: string) {
  return text.toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي')
    .replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) - (d >= '۰' ? 1776 : 1632)));
}

const groups = [
  ['grill', 'grilled', 'grills', 'مشوي', 'مشوية', 'مشويات'],
  ['chicken', 'فراخ', 'دجاج'],
  ['fish', 'سمك', 'اسماك'], ['coffee', 'قهوة', 'قهوه'],
  ['beef', 'لحم', 'لحمة', 'لحمه'], ['shrimp', 'prawns', 'جمبري'],
  ['pizza', 'بيتزا'], ['salad', 'سلطة', 'سلطه'], ['pasta', 'مكرونة', 'مكرونه'],
];
const synonyms = new Map(groups.flatMap(group => group.map(word => [word, group[0]] as const)));
function words(text: string) {
  return normalize(text).split(/[^a-zء-ي]+/).filter(w => w.length > 1)
    .map(word => word.replace(/^ال(?=.{3})/, ''))
    .map(word => synonyms.get(word) ?? word);
}

// Local TF-IDF cosine similarity. Build the corpus only from eligible dishes in this branch.
export function recommendDishes<T extends Dish>(
  dishes: T[], query: string, guests: number, budget: number | null, unavailable: (dish: T) => boolean,
) {
  if (!Number.isSafeInteger(guests) || guests < 1 || guests > 20 ||
      (budget !== null && (!Number.isSafeInteger(budget) || budget <= 0))) return [];
  const eligible = dishes.filter(d => d.available && !unavailable(d) &&
    Number.isSafeInteger(d.pricePiastres * guests) && d.pricePiastres >= 0 &&
    (budget === null || d.pricePiastres * guests <= budget));
  const docs = eligible.map(d => {
    const name = d.name + ' ' + d.nameAr;
    return words([name, name, d.categorySlug, d.description, d.descriptionAr].join(' '));
  });
  const frequency = new Map<string, number>();
  for (const doc of docs) for (const term of new Set(doc)) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  function vector(terms: string[]) {
    const weights = new Map<string, number>();
    for (const term of terms) weights.set(term, (weights.get(term) ?? 0) + 1);
    let sum = 0;
    for (const [term, count] of weights) {
      const weight = (1 + Math.log(count)) * (1 + Math.log((1 + docs.length) / (1 + (frequency.get(term) ?? 0))));
      weights.set(term, weight);
      sum += weight * weight;
    }
    const norm = Math.sqrt(sum) || 1;
    for (const [term, weight] of weights) weights.set(term, weight / norm);
    return weights;
  }
  const target = vector(words(query));
  return eligible.map((dish, index) => {
    let score = 0;
    for (const [term, weight] of vector(docs[index])) score += weight * (target.get(term) ?? 0);
    return { dish, score, total: dish.pricePiastres * guests };
  }).filter(row => !query.trim() || row.score > 0)
    .sort((a, b) => b.score - a.score || a.total - b.total || a.dish.id.localeCompare(b.dish.id))
    .slice(0, 3);
}

// Whole EGP in the UI, integer piastres throughout the ranking.
export function parseBudget(raw: string) {
  const value = normalize(raw.trim());
  if (!value) return null;
  return /^[0-9]{1,7}$/.test(value) ? Number(value) * 100 : 0;
}

// Parse just the supported form fields. Never infer a booking time or an allergy-safe dish.
export function diningRequest(raw: string, currentGuests = 1, currentBudget = '') {
  let text = normalize(raw);
  if (/(حساس|بدون|من غير|مش عايز|بلاش|allerg|without|free from|\bno\b)/.test(text)) return null;
  const party = text.match(/(?:احنا|لعدد|for|we are)\s*([0-9]+)\b|([0-9]+)\s*(?:افراد|اشخاص|people|guests)/);
  const guests = party ? Number(party[1] ?? party[2]) : currentGuests;
  if (guests < 1 || guests > 6) return null;
  if (party) text = text.replace(party[0], ' ');
  const cost = text.match(/(?:و?الميزانيه|و?الميزانية|بميزانية|ميزانية|budget|under)\s*([0-9]+)\s*(?:جنيه|egp)?|([0-9]+)\s*(?:جنيه|egp)/);
  const budget = cost ? cost[1] ?? cost[2] : currentBudget;
  if (cost) text = text.replace(cost[0], ' ');
  if (/[0-9]/.test(text) || parseBudget(budget) === 0) return null;
  const query = text.replace(/و?عايزين|عايز|ناكل|نفسنا في|اشخاص|افراد|\b(?:people|guests|please|want|we|for|and)\b/g, ' ')
    .replace(/[،,؟?!]/g, ' ').replace(/\s+/g, ' ').trim();
  return query || (cost && budget) ? { query, guests, budget } : null;
}

import type { Language } from '../theme';

/**
 * Copy for the ordering flow: the item sheet's group limits, the cart, the
 * send action, the tracking screen and the refusals the order route documents.
 *
 * It lives in its own file for the same reason `strings.ts` does: a key added
 * here can never change a sentence an existing screen renders, and the whole
 * dictionary can be tested in both languages without a renderer. `menuLabel`
 * in menu.ts keeps serving the sheet's original labels; a screen reads a key
 * from this file when the sentence belongs to ordering rather than to the menu.
 */
type Entry = { ar: string; en: string };

const ORDER_COPY: Record<string, Entry> = {
  // The storefront: the customer's own menu entry point.
  'storefront.title': { ar: 'منيو المطعم', en: 'Restaurant menu' },
  'storefront.unavailable': {
    ar: 'الطلب المباشر من هنا مش متاح دلوقتي. اختار مطعم من الاستكشاف.',
    en: 'Direct ordering is not available here right now. Pick a restaurant from Explore.',
  },
  'storefront.empty': {
    ar: 'مفيش مطعم متاح للطلب دلوقتي.',
    en: 'No restaurant is available for ordering right now.',
  },

  // The menu read itself.
  'menu.incomplete': {
    ar: 'جزء من المنيو ملقيناش نقراه. اللي ظاهر متاح للحجز والطلب.',
    en: 'Part of the menu could not be read. What is shown can still be ordered.',
  },
  'menu.retry': { ar: 'اقرأ المنيو تاني', en: 'Read the menu again' },

  // The mood filter the storefront has always had, over the served mood tags.
  'mood.filter': { ar: 'فلتر المزاج', en: 'Filter by mood' },
  'mood.all': { ar: 'الكل', en: 'All' },
  'mood.none': {
    ar: 'مفيش أصناف متاحة للمزاج ده دلوقتي.',
    en: 'No items are available for this mood right now.',
  },

  // Choice groups.
  'group.chooseOne': { ar: 'اختار واحد', en: 'Choose one' },
  'group.chooseUpTo': { ar: 'اختار لحد', en: 'Choose up to' },
  'group.selected': { ar: 'المختار', en: 'Selected' },
  'group.missing': { ar: 'لسه محتاج تختار من المجموعة دي', en: 'Still needs a choice in this group' },

  // The item sheet.
  'item.added': { ar: 'اتضاف للسلة', en: 'Added to the cart' },
  'item.updated': { ar: 'اتحدّث في السلة', en: 'Updated in the cart' },
  'item.edit': { ar: 'عدّل الصنف', en: 'Edit the item' },
  'item.save': { ar: 'حدّث السلة', en: 'Update the cart' },

  // The cart.
  'cart.title': { ar: 'السلة', en: 'Cart' },
  'cart.empty': { ar: 'السلة فاضية.', en: 'The cart is empty.' },
  'cart.expectedTotal': { ar: 'الإجمالي المتوقع', en: 'Expected total' },
  'cart.previewNote': {
    ar: 'الإجمالي ده محسوب من أسعار المنيو اللي جات من الخدمة، والخدمة هي اللي بتحسب الإجمالي النهائي.',
    en: 'This total is derived from the prices the menu served; the service computes the final total.',
  },
  'cart.send': { ar: 'ابعت الطلب', en: 'Send order' },
  'cart.remove': { ar: 'شيل', en: 'Remove' },
  'cart.edit': { ar: 'عدّل', en: 'Edit' },
  'cart.oneRestaurant': {
    ar: 'الطلب الواحد لمطعم واحد. غيّر المطعم والسلة هتتفضى.',
    en: 'One order belongs to one restaurant. Switching restaurant empties the cart.',
  },
  'cart.foreignBranch': {
    ar: 'الصنف ده من فرع تاني، فمينفعش يتحط في نفس الطلب.',
    en: 'That item is from another branch, so it cannot go into this order.',
  },
  'cart.needBooking': {
    ar: 'محتاج حجز مؤكد أو قاعد على ترابيزة في المطعم ده عشان تبعت طلب.',
    en: 'You need a confirmed or seated booking at this restaurant to send an order.',
  },
  'cart.signIn': { ar: 'سجّل دخول عشان تبعت طلب.', en: 'Sign in to send an order.' },
  'cart.checking': { ar: 'بنتأكد من خدمة الطلبات…', en: 'Checking the ordering service…' },
  'cart.unavailable': {
    ar: 'خدمة الطلبات مش مفعّلة على السيرفر دلوقتي.',
    en: 'Ordering is not enabled on the server right now.',
  },
  'cart.sent': { ar: 'الطلب اتبعت', en: 'Order sent' },
  'cart.track': { ar: 'تابع الطلب', en: 'Track the order' },
  'cart.soldOutRemoved': {
    ar: 'شيلنا {count} صنف خلص من السلة.',
    en: 'Removed {count} sold-out item(s) from the cart.',
  },

  // Favourites: a guest list is keyed by the restaurant the directory serves.
  'favorites.needListing': {
    ar: 'سجّل دخول أو افتح المطعم من الاستكشاف عشان تحفظه في المفضلة.',
    en: 'Sign in, or open the restaurant from Explore, to save it to favorites.',
  },
  'favorites.savedToDevice': {
    ar: 'محفوظ في مفضلة الجهاز. سجّل دخول عشان يتحفظ على حسابك.',
    en: 'Saved to this device. Sign in to keep it on your account.',
  },

  // Refusals the order route documents.
  'problem.unavailable': {
    ar: 'صنف من طلبك خلص قبل ما يتبعت. راجع السلة وابعت تاني.',
    en: 'An item in your order sold out before it was sent. Check the cart and send again.',
  },
  'problem.conflict': {
    ar: 'الطلب ده اتسجل قبل كده. افتح متابعته بدل ما تبعته تاني.',
    en: 'This order was already recorded. Open its tracking instead of sending it again.',
  },
  'problem.unauthenticated': { ar: 'سجّل دخول تاني عشان تبعت الطلب.', en: 'Sign in again to send the order.' },
  'problem.network': {
    ar: 'مفيش اتصال، والطلب مش اتبعت. لما تحاول تاني هيتستخدم نفس المفتاح فمش هيتسجل مرتين.',
    en: 'No connection, and the order was not sent. A retry reuses the same key, so it cannot be placed twice.',
  },
  'problem.other': { ar: 'مقدرناش نبعت الطلب. جرّب تاني.', en: 'We could not send the order. Try again.' },
  'problem.priceChanged': {
    ar: 'السعر اتغير من وقت ما شفت المنيو. الإجمالي اللي الخدمة سجلته هو الصح.',
    en: 'The price changed since the menu you saw. The total the service recorded is the right one.',
  },

  // Tracking.
  'track.title': { ar: 'متابعة الطلب', en: 'Track the order' },
  'track.status': { ar: 'حالة الطلب', en: 'Order status' },
  'track.total': { ar: 'إجمالي الطلب', en: 'Order total' },
  'track.lineStatus': { ar: 'حالة الصنف', en: 'Line status' },
  'track.readyAt': { ar: 'متوقع يكون جاهز', en: 'Expected ready' },
  'track.releaseAt': { ar: 'الاستلام', en: 'Release' },
  'track.placedAt': { ar: 'وقت الطلب', en: 'Placed' },
  'track.notFound': { ar: 'الطلب ده مش موجود على الحساب ده.', en: 'This order is not on this account.' },
  'track.empty': { ar: 'مفيش أصناف في الطلب ده.', en: 'This order has no lines.' },

  // The payment destination belongs to the restaurant whose order it is.
  'payment.title': { ar: 'العربون بيتحول على', en: 'The deposit goes to' },
  'payment.otherRestaurant': {
    ar: 'العربون بيتحول على حساب المطعم اللي بتحجز فيه، مش على مطعم تاني.',
    en: 'The deposit goes to the restaurant you are booking, never to another one.',
  },
};

/** One sentence in the language being read; an unknown key prints itself. */
export const menuText = (key: string, language: Language): string => {
  const entry = ORDER_COPY[key];
  if (!entry) return key;
  return language === 'en' ? entry.en : entry.ar;
};

/** True when the dictionary really carries the key (used by the AR/EN suite). */
export const hasMenuText = (key: string): boolean => ORDER_COPY[key] !== undefined;

/** Every key the ordering flow can render, for the completeness suite. */
export const menuTextKeys = (): string[] => Object.keys(ORDER_COPY);

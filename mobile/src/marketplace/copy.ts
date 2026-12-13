import { useI18n, type I18nValue, type Language, type Translate } from '../i18n';
import { strings } from './strings';

/**
 * Strings that only the marketplace screens need.
 *
 * They live here rather than in i18n.tsx so the shipped dictionary is untouched:
 * t() falls back to it for every existing key, and a key added here can never
 * change a string an existing screen already renders.
 */
const ar: Record<string, string> = {
  'common.signIn': 'سجل دخول',
  'common.details': 'التفاصيل',
  'common.notAvailable': 'مش متاح لسه',

  'home.allAreas': 'كل المناطق',
  'home.restaurants': 'المطاعم',
  'home.saveFavorite': 'حفظ في المفضلة',
  'home.removeFavorite': 'شيل من المفضلة',
  'home.savedOnDevice': 'محفوظ على الجهاز ده',
  'home.loadFailed': 'مقدرناش نجيب المطاعم دلوقتي.',

  'card.tablesFree': 'فيه {count} ترابيزة فاضية',
  'card.noTables': 'مفيش ترابيزات في المعاد ده',
  'card.availabilityUnknown': 'التوفر مش معروف دلوقتي',

  'explore.moodNote': 'الجو والمكان بيتفلتروا بنفس خانة المزاج في الخدمة، فتقدر تختار واحد بس في المرة.',
  'explore.whenHint': 'سنة-شهر-يوم ساعة:دقيقة',
  'explore.invalidWhen': 'اختار تاريخ ووقت في المستقبل.',
  'explore.invalidParty': 'عدد الأفراد لازم يكون بين ١ و ٣٢٧٦٧.',
  'explore.clearFilters': 'شيل الفلاتر',
  'explore.anyAtmosphere': 'أي جو',
  'explore.anySeating': 'أي مكان',
  'explore.resultsCount': '{count} مطعم',
  'explore.unknownAvailability': 'توفر بعض الفروع مش معروف دلوقتي.',
  'explore.apply': 'دور على ترابيزة',
  'explore.partyHint': 'مثال: ٢',

  'restaurant.branch': 'الفرع',
  'restaurant.chooseBranch': 'اختار الفرع',
  'restaurant.directions': 'افتح العنوان على الخريطة',
  'restaurant.noAddress': 'الفرع ده مش مسجّل عنوان.',
  'restaurant.noDeposit': 'الفرع ده مش بياخد عربون.',
  'restaurant.notFound': 'المطعم ده مش موجود دلوقتي.',
  'restaurant.noBranches': 'المطعم ده لسه مفيش له فروع متاحة.',
  'restaurant.noTables': 'مفيش ترابيزات فاضية في المعاد ده.',
  'restaurant.pickSlot': 'اختار معاد وعدد أفراد',
  'restaurant.menuPreview': 'من المنيو',
  'restaurant.soonHours': 'مواعيد العمل مش متاحة من الخدمة لسه.',
  'restaurant.soonDescription': 'وصف المطعم مش متاح من الخدمة لسه.',
  'restaurant.soonReviews': 'التقييمات هتظهر لما يكون فيه تقييمات موثّقة من الخدمة.',
  'restaurant.soonCancellation': 'سياسة الإلغاء مش متاحة من الخدمة لسه.',

  'menu.itemAvailable': 'متاح',
  'menu.itemUnavailable': 'خلص',
  'menu.empty': 'مفيش أصناف متاحة في الفرع ده.',
  'menu.preorderNote': 'الطلب المسبق بيتم من تفاصيل الحجز بعد تأكيده.',

  'bookings.seated': 'قاعد دلوقتي',
  'bookings.completed': 'خلصت',
  'bookings.cancelledStatus': 'ملغي',
  'bookings.all': 'كل الحجوزات',
  'bookings.signInBody': 'سجل دخول عشان تشوف حجوزاتك.',
  'bookings.tableUnknown': 'الترابيزة مش معروفة',
  'bookings.emptyUpcoming': 'مفيش حجز جاي',
  'bookings.emptyPrevious': 'مفيش حجوزات فاتت',
  'bookings.emptyCancelled': 'مفيش حجوزات ملغية',
  'bookings.factsNote': 'بعض تفاصيل الحجز مش متاحة دلوقتي.',
  'bookings.unknownRestaurant': 'المطعم مش معروف',

  'favorites.deviceNote': 'المفضلة محفوظة على الجهاز ده.',
  'favorites.open': 'افتح المطعم',

  'profile.phone': 'رقم الموبايل',
  'profile.signedOut': 'مش مسجل دخول',
  'profile.storefront': 'منيو المطعم',
  'profile.soonBody': 'محتاج خدمة لسه مش موجودة في الـAPI.',
  'profile.appearance': 'الشكل واللغة',
  'profile.account': 'الحساب',
  'profile.signInPrompt': 'سجل دخول عشان تحجز وتشوف حجوزاتك.',
};

const en: Record<string, string> = {
  'common.signIn': 'Sign in',
  'common.details': 'Details',
  'common.notAvailable': 'Not available yet',

  'home.allAreas': 'All areas',
  'home.restaurants': 'Restaurants',
  'home.saveFavorite': 'Save to favorites',
  'home.removeFavorite': 'Remove from favorites',
  'home.savedOnDevice': 'Saved on this device',
  'home.loadFailed': 'We could not load the restaurants.',

  'card.tablesFree': '{count} tables free',
  'card.noTables': 'No tables at this time',
  'card.availabilityUnknown': 'Availability unknown',

  'explore.moodNote': 'Atmosphere and seating are the same mood field in the service, so one applies at a time.',
  'explore.whenHint': 'YYYY-MM-DD HH:mm',
  'explore.invalidWhen': 'Choose a date and time in the future.',
  'explore.invalidParty': 'Party size has to be between 1 and 32767.',
  'explore.clearFilters': 'Clear filters',
  'explore.anyAtmosphere': 'Any atmosphere',
  'explore.anySeating': 'Any seating',
  'explore.resultsCount': '{count} restaurants',
  'explore.unknownAvailability': 'Availability is unknown for some branches.',
  'explore.apply': 'Find a table',
  'explore.partyHint': 'e.g. 2',

  'restaurant.branch': 'Branch',
  'restaurant.chooseBranch': 'Choose a branch',
  'restaurant.directions': 'Open the address in maps',
  'restaurant.noAddress': 'This branch has no address on file.',
  'restaurant.noDeposit': 'This branch takes no deposit.',
  'restaurant.notFound': 'This restaurant is not available right now.',
  'restaurant.noBranches': 'This restaurant has no branches yet.',
  'restaurant.noTables': 'No tables free at this time.',
  'restaurant.pickSlot': 'Pick a time and party size',
  'restaurant.menuPreview': 'From the menu',
  'restaurant.soonHours': 'Opening hours are not served by the API yet.',
  'restaurant.soonDescription': 'A restaurant description is not served by the API yet.',
  'restaurant.soonReviews': 'Reviews appear once verified reviews are served.',
  'restaurant.soonCancellation': 'The cancellation policy is not served by the API yet.',

  'menu.itemAvailable': 'Available',
  'menu.itemUnavailable': 'Sold out',
  'menu.empty': 'No dishes are available at this branch.',
  'menu.preorderNote': 'Pre-ordering happens from a confirmed booking.',

  'bookings.seated': 'Seated',
  'bookings.completed': 'Completed',
  'bookings.cancelledStatus': 'Cancelled',
  'bookings.all': 'All bookings',
  'bookings.signInBody': 'Sign in to see your bookings.',
  'bookings.tableUnknown': 'Table unknown',
  'bookings.emptyUpcoming': 'No upcoming booking',
  'bookings.emptyPrevious': 'No past bookings',
  'bookings.emptyCancelled': 'No cancelled bookings',
  'bookings.factsNote': 'Some booking details are not available right now.',
  'bookings.unknownRestaurant': 'Restaurant unknown',

  'favorites.deviceNote': 'Favorites are saved on this device.',
  'favorites.open': 'Open restaurant',

  'profile.phone': 'Mobile number',
  'profile.signedOut': 'Signed out',
  'profile.storefront': 'Restaurant menu',
  'profile.soonBody': 'Needs a service the API does not serve yet.',
  'profile.appearance': 'Appearance and language',
  'profile.account': 'Account',
  'profile.signInPrompt': 'Sign in to book a table and follow your bookings.',
};

export const marketplaceCopy: Record<Language, Record<string, string>> = { ar, en };

/**
 * The writing direction of a language.
 *
 * The layout asks this instead of testing for 'ar' itself, so the RTL/LTR rule
 * has one home and can be tested without a renderer.
 */
export const directionOf = (language: Language): 'rtl' | 'ltr' => (language === 'ar' ? 'rtl' : 'ltr');

export type Copy = Omit<I18nValue, 't' | 'formatDate' | 'formatTime'> & {
  t: Translate;
  /** Date in the language's own format, in the branch's timezone when known. */
  formatDate: (input: string | number | Date, timeZone?: string) => string;
  formatTime: (input: string | number | Date, timeZone?: string) => string;
};

const toDate = (input: string | number | Date) => (input instanceof Date ? input : new Date(input));

/**
 * The shared i18n helpers plus the marketplace's own strings.
 *
 * One lookup for a screen: the marketplace dictionary wins, then the strings this
 * integration adds (strings.ts), then the shipped dictionary. That way a screen
 * never has to know which file a sentence came from, and a key added in either
 * place renders in both languages instead of printing its own name.
 */
export function useCopy(): Copy {
  const i18n = useI18n();
  const dict = marketplaceCopy[i18n.language];
  const locale = i18n.language === 'ar' ? 'ar-EG' : 'en-EG';
  const t: Translate = (key, vars) => {
    const template = dict[key] ?? strings[i18n.language][key];
    if (!template) return i18n.t(key, vars);
    if (!vars) return template;
    return Object.keys(vars).reduce(
      (acc, name) => acc.split('{' + name + '}').join(String(vars[name])),
      template,
    );
  };
  return {
    ...i18n,
    t,
    formatDate: (input, timeZone) =>
      new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(toDate(input)),
    formatTime: (input, timeZone) =>
      new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).format(toDate(input)),
  };
}

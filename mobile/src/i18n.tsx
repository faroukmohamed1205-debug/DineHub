import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { TextStyle, ViewStyle } from 'react-native';

export type Language = 'ar' | 'en';

type Dict = Record<string, string>;

/** Arabic is the default language. */
const ar: Dict = {
  'app.name': 'داين هَب',

  'common.search': 'ابحث',
  'common.retry': 'حاول تاني',
  'common.cancel': 'إلغاء',
  'common.save': 'حفظ',
  'common.remove': 'حذف',
  'common.close': 'قفل',
  'common.back': 'رجوع',
  'common.done': 'تم',
  'common.all': 'الكل',
  'common.clear': 'مسح',
  'common.seeAll': 'شوف الكل',
  'common.egp': 'ج.م',
  'common.perPerson': 'للفرد',

  'nav.home': 'الرئيسية',
  'nav.explore': 'استكشف',
  'nav.bookings': 'حجوزاتي',
  'nav.favorites': 'المفضلة',
  'nav.profile': 'حسابي',

  'home.greeting': 'أهلاً',
  'home.city': 'المدينة',
  'home.chooseCity': 'اختار مدينتك',
  'home.searchPlaceholder': 'مطعم، مطبخ أو منطقة',
  'home.cuisines': 'المطابخ',
  'home.nearby': 'قريب منك',
  'home.availableNow': 'متاح للحجز',
  'home.upcoming': 'حجزك الجاي',
  'home.noLocation': 'شغّل الموقع عشان نشوف المطاعم القريبة',
  'home.noUpcoming': 'مفيش حجز جاي',

  'explore.title': 'استكشف',
  'explore.filters': 'الفلاتر',
  'explore.cuisine': 'المطبخ',
  'explore.area': 'المنطقة',
  'explore.price': 'السعر',
  'explore.partySize': 'عدد الأفراد',
  'explore.date': 'التاريخ',
  'explore.time': 'الوقت',
  'explore.atmosphere': 'الجو',
  'explore.place': 'المكان',
  'explore.openNow': 'مفتوح الآن',
  'explore.availableTables': 'فيه ترابيزات',
  'explore.results': 'النتايج',
  'explore.noResults': 'مفيش نتايج بالفلتر ده',
  'explore.noResultsBody': 'جرّب توسّع البحث أو تشيل فلتر',

  'atmosphere.quiet': 'هادئ',
  'atmosphere.family': 'عائلي',
  'atmosphere.friends': 'أصحاب',
  'atmosphere.romantic': 'رومانسي',
  'atmosphere.business': 'شغل',

  'place.window': 'على الشباك',
  'place.indoor': 'جوّه',
  'place.outdoor': 'بره',
  'place.terrace': 'تراس',

  'price.1': 'اقتصادي',
  'price.2': 'متوسط',
  'price.3': 'غالي شوية',
  'price.4': 'فاخر',

  'restaurant.about': 'عن المطعم',
  'restaurant.hours': 'مواعيد العمل',
  'restaurant.address': 'العنوان',
  'restaurant.open': 'مفتوح',
  'restaurant.closed': 'مقفول',
  'restaurant.tables': 'الترابيزات المتاحة',
  'restaurant.menu': 'المنيو',
  'restaurant.depositPolicy': 'سياسة العربون',
  'restaurant.cancellationPolicy': 'سياسة الإلغاء',
  'restaurant.reviews': 'التقييمات',
  'restaurant.verifiedReviews': 'تقييمات من زيارات مؤكدة',
  'restaurant.reserve': 'احجز ترابيزة',
  'restaurant.viewMenu': 'عرض المنيو',
  'restaurant.rating': 'التقييم',
  'restaurant.noRating': 'لسه مفيش تقييم',

  'bookings.upcoming': 'الجاية',
  'bookings.previous': 'اللي فاتت',
  'bookings.cancelled': 'الملغية',
  'bookings.date': 'التاريخ',
  'bookings.time': 'الوقت',
  'bookings.party': 'عدد الأفراد',
  'bookings.table': 'الترابيزة',
  'bookings.deposit': 'العربون',
  'bookings.empty': 'مفيش حجوزات لسه',
  'bookings.emptyBody': 'احجز أول ترابيزة من الرئيسية',

  'status.pendingDeposit': 'في انتظار العربون',
  'status.held': 'محجوزلك ١٠ دقايق',
  'status.awaitingTransfer': 'في انتظار التحويل',
  'status.underReview': 'تحت المراجعة',
  'status.confirmed': 'مؤكد',
  'status.rejected': 'مرفوض',
  'status.expired': 'انتهت المدة',

  'favorites.title': 'المفضلة',
  'favorites.empty': 'مفيش مطاعم محفوظة',
  'favorites.emptyBody': 'اضغط على القلب في أي مطعم عشان تحفظه',

  'profile.customer': 'بياناتي',
  'profile.language': 'اللغة',
  'profile.theme': 'الثيم',
  'profile.themeAuto': 'أوتو (زي الموبايل)',
  'profile.themeLight': 'فاتح',
  'profile.themeDark': 'غامق',
  'profile.history': 'تاريخ الحجوزات',
  'profile.notifications': 'الإشعارات',
  'profile.privacy': 'الخصوصية',
  'profile.logout': 'خروج',

  'state.loading': 'بنجيب البيانات…',
  'state.empty': 'مفيش حاجة هنا',
  'state.offline': 'مفيش نت',
  'state.offlineBody': 'اتأكد من الاتصال وجرّب تاني',
  'state.error': 'حصلت مشكلة',
  'state.errorBody': 'مقدرناش نجيب البيانات، جرّب تاني',
};

const en: Dict = {
  'app.name': 'DineHub',

  'common.search': 'Search',
  'common.retry': 'Try again',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.remove': 'Remove',
  'common.close': 'Close',
  'common.back': 'Back',
  'common.done': 'Done',
  'common.all': 'All',
  'common.clear': 'Clear',
  'common.seeAll': 'See all',
  'common.egp': 'EGP',
  'common.perPerson': 'per person',

  'nav.home': 'Home',
  'nav.explore': 'Explore',
  'nav.bookings': 'My Bookings',
  'nav.favorites': 'Favorites',
  'nav.profile': 'Profile',

  'home.greeting': 'Hello',
  'home.city': 'City',
  'home.chooseCity': 'Choose your city',
  'home.searchPlaceholder': 'Restaurant, cuisine or area',
  'home.cuisines': 'Cuisines',
  'home.nearby': 'Near you',
  'home.availableNow': 'Available to book',
  'home.upcoming': 'Your next booking',
  'home.noLocation': 'Turn on location to see restaurants near you',
  'home.noUpcoming': 'No upcoming booking',

  'explore.title': 'Explore',
  'explore.filters': 'Filters',
  'explore.cuisine': 'Cuisine',
  'explore.area': 'Area',
  'explore.price': 'Price',
  'explore.partySize': 'Party size',
  'explore.date': 'Date',
  'explore.time': 'Time',
  'explore.atmosphere': 'Atmosphere',
  'explore.place': 'Seating',
  'explore.openNow': 'Open now',
  'explore.availableTables': 'Tables free',
  'explore.results': 'Results',
  'explore.noResults': 'Nothing matches these filters',
  'explore.noResultsBody': 'Try widening the search or clearing a filter',

  'atmosphere.quiet': 'Quiet',
  'atmosphere.family': 'Family',
  'atmosphere.friends': 'Friends',
  'atmosphere.romantic': 'Romantic',
  'atmosphere.business': 'Business',

  'place.window': 'Window',
  'place.indoor': 'Indoor',
  'place.outdoor': 'Outdoor',
  'place.terrace': 'Terrace',

  'price.1': 'Budget',
  'price.2': 'Mid range',
  'price.3': 'Pricey',
  'price.4': 'Fine dining',

  'restaurant.about': 'About',
  'restaurant.hours': 'Opening hours',
  'restaurant.address': 'Address',
  'restaurant.open': 'Open',
  'restaurant.closed': 'Closed',
  'restaurant.tables': 'Available tables',
  'restaurant.menu': 'Menu',
  'restaurant.depositPolicy': 'Deposit policy',
  'restaurant.cancellationPolicy': 'Cancellation policy',
  'restaurant.reviews': 'Reviews',
  'restaurant.verifiedReviews': 'Reviews from confirmed visits',
  'restaurant.reserve': 'Reserve a Table',
  'restaurant.viewMenu': 'View Menu',
  'restaurant.rating': 'Rating',
  'restaurant.noRating': 'No rating yet',

  'bookings.upcoming': 'Upcoming',
  'bookings.previous': 'Previous',
  'bookings.cancelled': 'Cancelled',
  'bookings.date': 'Date',
  'bookings.time': 'Time',
  'bookings.party': 'Party size',
  'bookings.table': 'Table',
  'bookings.deposit': 'Deposit',
  'bookings.empty': 'No bookings yet',
  'bookings.emptyBody': 'Book your first table from Home',

  'status.pendingDeposit': 'Deposit pending',
  'status.held': 'Held for 10 minutes',
  'status.awaitingTransfer': 'Awaiting transfer',
  'status.underReview': 'Under review',
  'status.confirmed': 'Confirmed',
  'status.rejected': 'Rejected',
  'status.expired': 'Expired',

  'favorites.title': 'Favorites',
  'favorites.empty': 'No saved restaurants',
  'favorites.emptyBody': 'Tap the heart on a restaurant to save it',

  'profile.customer': 'My details',
  'profile.language': 'Language',
  'profile.theme': 'Theme',
  'profile.themeAuto': 'Auto (follow phone)',
  'profile.themeLight': 'Light',
  'profile.themeDark': 'Dark',
  'profile.history': 'Booking history',
  'profile.notifications': 'Notifications',
  'profile.privacy': 'Privacy',
  'profile.logout': 'Log out',

  'state.loading': 'Loading…',
  'state.empty': 'Nothing here yet',
  'state.offline': 'You are offline',
  'state.offlineBody': 'Check your connection and try again',
  'state.error': 'Something went wrong',
  'state.errorBody': 'We could not load this, please try again',
};

export const dictionaries: Record<Language, Dict> = { ar, en };

const AR_NUMERALS = ['\u0660', '\u0661', '\u0662', '\u0663', '\u0664', '\u0665', '\u0666', '\u0667', '\u0668', '\u0669'];

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export type I18nValue = {
  language: Language;
  isRTL: boolean;
  t: Translate;
  setLanguage: (next: Language) => void;
  /** Cairo for Arabic, Inter for English. */
  fontFamily: string;
  /** Row layout that flips with the language. */
  row: ViewStyle;
  /** Text alignment that flips with the language. */
  textAlign: TextStyle;
  /** Numerals in the script the language reads. */
  numerals: (value: number | string) => string;
  /** EGP, formatted as a whole pound amount. */
  currency: (egp: number) => string;
  /** Date in the language's own format. */
  formatDate: (input: string | number | Date) => string;
  /** Time in the language's own format. */
  formatTime: (input: string | number | Date) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

function toDate(input: string | number | Date): Date {
  return input instanceof Date ? input : new Date(input);
}

export function I18nProvider({
  children,
  initialLanguage = 'ar',
  onLanguageChange,
}: {
  children: React.ReactNode;
  initialLanguage?: Language;
  onLanguageChange?: (next: Language) => void;
}) {
  const [localLanguage, setLanguageState] = useState<Language>(initialLanguage);
  const language = onLanguageChange ? initialLanguage : localLanguage;

  const setLanguage = useCallback(
    (next: Language) => {
      setLanguageState(next);
      if (onLanguageChange) onLanguageChange(next);
    },
    [onLanguageChange],
  );

  const value = useMemo<I18nValue>(() => {
    const dict = dictionaries[language];
    const isRTL = language === 'ar';
    const locale = isRTL ? 'ar-EG' : 'en-EG';

    const t: Translate = (key, vars) => {
      const template = dict[key] || dictionaries.en[key] || key;
      if (!vars) return template;
      return Object.keys(vars).reduce(
        (acc, name) => acc.split('{' + name + '}').join(String(vars[name])),
        template,
      );
    };

    const numerals = (v: number | string) => {
      const text = String(v);
      if (!isRTL) return text;
      return text.replace(/[0-9]/g, (d) => AR_NUMERALS[Number(d)]);
    };

    return {
      language,
      isRTL,
      t,
      setLanguage,
      fontFamily: isRTL ? 'Cairo' : 'Inter',
      row: { flexDirection: isRTL ? 'row-reverse' : 'row' },
      textAlign: { textAlign: isRTL ? 'right' : 'left', writingDirection: isRTL ? 'rtl' : 'ltr' },
      numerals,
      currency: (egp: number) =>
        isRTL
          ? numerals(Math.round(egp)) + ' ' + t('common.egp')
          : t('common.egp') + ' ' + Math.round(egp),
      formatDate: (input) =>
        new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(toDate(input)),
      formatTime: (input) =>
        new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(toDate(input)),
    };
  }, [language, setLanguage]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

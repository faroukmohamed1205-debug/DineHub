import { brandLogo, switchScheme } from './marketplace/brand';
import { AssetImage } from './marketplace/AssetImage';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Pressable, Text, Platform, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, deadline, list, request, type Branch, type Mood, type Reservation, type Session, type Table } from './api';
import { Detail, Tables, type Search } from './Discovery';
import { EmailProvider } from './EmailMember';
import { Login } from './Login';
import { CapabilitiesProvider, useCapabilities } from './marketplace/capabilities';
import { directionOf, useCopy } from './marketplace/copy';
import { FavoritesProvider } from './marketplace/favorites';
import { MButton, MEmpty, MLoading, T } from './marketplace/kit';
import type { MarketplaceNav, RestaurantRef, Tab } from './marketplace/nav';
import { afterBooking, afterSignIn, backScreen, canGoBack, pushScreen, resetTo } from './marketplace/nav-stack';
import { MarketplaceProvider, useMarketplace } from './marketplace/provider';
import { BookingsScreen } from './marketplace/screens/BookingsScreen';
import { ExploreScreen } from './marketplace/screens/ExploreScreen';
import { FavoritesScreen } from './marketplace/screens/FavoritesScreen';
import { HomeScreen } from './marketplace/screens/HomeScreen';
import { MenuScreen } from './marketplace/screens/MenuScreen';
import { OrderScreen } from './marketplace/screens/OrderScreen';
import { ProfileScreen } from './marketplace/screens/ProfileScreen';
import { RestaurantScreen } from './marketplace/screens/RestaurantScreen';
import { clearPlan, parseStoredSession, sessionExpired, type ClearReason } from './marketplace/session';
import { TabBar } from './marketplace/TabBar';
import { GuestMenu } from './Menu';
import { Booking, MyReservations, Preorder, useAction } from './Reservations';
import { selectTenant } from './api';
import { ThemeProvider, useTheme } from './theme';

type DetailScreen = { name: 'detail'; branch: Branch; table: Table; search: Search };
type Screen =
  | { name: 'home' }
  | { name: 'explore'; query?: string; mood?: Mood }
  | { name: 'bookings' }
  | { name: 'favorites' }
  | { name: 'profile' }
  | { name: 'login'; next?: Screen }
  | { name: 'restaurant'; target: RestaurantRef }
  | { name: 'menu'; branchId: string; branchName: string; slug?: string }
  | { name: 'order'; slug: string; orderId: string }
  | { name: 'storefront' }
  | { name: 'tables'; branch: Branch; search?: Search }
  | DetailScreen
  | { name: 'reservations' }
  | { name: 'booking'; reservation: Reservation }
  | { name: 'preorder'; reservation: Reservation };

/** The root of the history, named once so a reset and a pop agree on it. */
const HOME: Screen = { name: 'home' };

const TAB_SCREENS: Record<Tab, Screen> = {
  home: HOME,
  explore: { name: 'explore' },
  bookings: { name: 'bookings' },
  favorites: { name: 'favorites' },
  profile: { name: 'profile' },
};

function activeTab(screen: Screen): Tab | undefined {
  switch (screen.name) {
    case 'home':
    case 'explore':
    case 'bookings':
    case 'favorites':
    case 'profile':
      return screen.name;
    default:
      return undefined;
  }
}

const storageKey = 'customer-session';

function useHoldRelease(token: string | undefined, onUnauthorized: () => void) {
  const [now, setNow] = useState(Date.now);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const pending = useRef(new Map<string, Reservation>());
  const settled = useRef(new Set<string>());
  const track = useCallback((reservation: Reservation) => {
    if (reservation.status === 'held') {
      if (!settled.current.has(reservation.id)) pending.current.set(reservation.id, reservation);
    } else {
      settled.current.add(reservation.id);
      pending.current.delete(reservation.id);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      pending.current.clear();
      settled.current.clear();
      setErrors({});
      return;
    }
    const controller = new AbortController();
    const releasing = new Set<string>();
    const retries = new Map<string, number>();
    const options = { token, signal: controller.signal };
    let syncing = false;
    async function sync() {
      if (syncing) return;
      syncing = true;
      try {
        const reservations = await list<Reservation>('/v1/reservations?status=held', options);
        if (!controller.signal.aborted) reservations.forEach(track);
      } catch (error) {
        if (!controller.signal.aborted && error instanceof ApiError && error.code === 'UNAUTHENTICATED') onUnauthorized();
      } finally {
        syncing = false;
      }
    }
    async function release(reservation: Reservation) {
      const path = '/v1/reservations/' + reservation.id;
      releasing.add(reservation.id);
      try {
        const current = await request<Reservation>(path, options);
        if (controller.signal.aborted) return;
        track(current.status === 'held' ? await request<Reservation>(path, {
          ...options, method: 'PATCH', body: { status: 'cancelled' },
        }) : current);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') onUnauthorized();
        else if (error instanceof ApiError && ['HOLD_EXPIRED', 'NOT_FOUND'].includes(error.code)) pending.current.delete(reservation.id);
        else {
          retries.set(reservation.id, Date.now() + 5000);
          setErrors(current => ({ ...current, [reservation.id]: 'الاتصال مش متاح دلوقتي. هنحاول نسيب الترابيزة تاني.' }));
        }
      } finally {
        releasing.delete(reservation.id);
      }
    }
    function tick() {
      const time = Date.now();
      setNow(time);
      for (const hold of pending.current.values()) {
        if (deadline(hold) <= time && (retries.get(hold.id) ?? 0) <= time && !releasing.has(hold.id)) {
          void release(hold);
        }
      }
    }
    tick();
    void sync();
    const clock = setInterval(tick, 1000);
    const catalog = setInterval(sync, 15000);
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') {
        tick();
        void sync();
      }
    });
    return () => {
      controller.abort();
      clearInterval(clock);
      clearInterval(catalog);
      foreground.remove();
    };
  }, [token, onUnauthorized, track]);
  return { now, track, errors };
}

function useLayout() {
  const { app, language } = useMarketplace();
  const direction = directionOf(language);
  return useMemo(() => StyleSheet.create({
    root: { flex: 1, backgroundColor: app.colors.bg, direction },
    frame: { flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center', direction },
    header: {
      minHeight: 64,
      flexWrap: 'wrap',
      paddingHorizontal: app.spacing.lg,
      paddingVertical: app.spacing.sm,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: app.spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: app.colors.border,
    },
    brand: { flexDirection: 'row', alignItems: 'center', gap: app.spacing.sm, flexShrink: 1 },
    logo: { width: 34, height: 34, borderRadius: 17, resizeMode: 'contain', backgroundColor: app.colors.surfaceAlt },
    actions: { flexDirection: 'row', alignItems: 'center', gap: app.spacing.sm },
    content: { padding: app.spacing.lg, gap: app.spacing.md },
    /** The bounded parent a virtualized screen needs, in place of the ScrollView. */
    fill: { flex: 1 },
  }), [app, direction]);
}

/**
 * Scopes favorites to the signed-in customer.
 *
 * It sits inside CapabilitiesProvider because that is where the token and the
 * account UUID meet: the provider caches under the account UUID the service
 * returned, so switching account changes the cache key and one customer's list
 * can never be shown to another.
 */
function Capabilities({ token, children }: { token?: string; children: ReactNode }) {
  const { features, account } = useCapabilities();
  return (
    <FavoritesProvider token={token} accountId={account?.id} features={features}>
      {children}
    </FavoritesProvider>
  );
}

export default function App() {
  const [target, switchTo] = useState<RestaurantRef>();
  const changeTenant = useCallback((next: RestaurantRef) => {
    if (next.slug) { selectTenant(next.slug); switchTo(next); }
  }, []);
  return (
    <SafeAreaProvider><EmailProvider>
      <ThemeProvider key={target?.slug}>
        <MarketplaceProvider>
          <CustomerApp target={target} changeTenant={changeTenant} />
        </MarketplaceProvider>
      </ThemeProvider>
    </EmailProvider></SafeAreaProvider>
  );
}

function CustomerApp({target, changeTenant}: {target?:RestaurantRef; changeTenant:(next:RestaurantRef)=>void}) {
  const { tenant } = useTheme();
  const {
    app, appName, ready: marketplaceReady, error: themeError, refresh: refreshTheme,
    scheme, language, setLanguage, setModePreference,
  } = useMarketplace();
  const { t } = useCopy();
  const [history, setHistory] = useState<Screen[]>(target ? [HOME, {name:'restaurant', target}] : [HOME]);
  const screen = history[history.length - 1];
  const [session, setSession] = useState<Session>();
  const [ready, setReady] = useState(Platform.OS === 'web');
  const token = session?.sessionToken;
  const keys = useRef(new Map<string, string>());
  const styles = useLayout();
  const en = language === 'en';
  const logo = brandLogo(tenant.slug, app.logoUrl);
  const dark = scheme === 'dark';
  const booking = useAction();
  const logout = useAction();

  /**
   * Dropping the session is not the same act as signing out.
   *
   * A sign-out is the customer's own decision and starts over: no token, no held
   * order keys, and the history back at the front door. An expiry is the service's
   * decision and must not cost the customer the screen they are on, so the history
   * stays exactly where it was and only the token goes: the ordering screen keeps
   * its variant cart and shows the sign-in gate instead of being unmounted back to
   * home. `clearPlan` is where that distinction is written down and tested.
   */
  const dropSession = useCallback((reason: ClearReason) => {
    const plan = clearPlan(reason);
    if (plan.session) setSession(undefined);
    if (plan.clearOrderKeys) keys.current.clear();
    if (plan.resetHistory) setHistory([HOME]);
    if (Platform.OS !== 'web') void SecureStore.deleteItemAsync(storageKey).catch(() => undefined);
  }, []);
  const clear = useCallback(() => dropSession('sign-out'), [dropSession]);
  const expire = useCallback(() => dropSession('expired'), [dropSession]);

  const hold = useHoldRelease(token, expire);

  const push = useCallback((next: Screen) => setHistory(screens => pushScreen<Screen>(screens, next)), []);
  const back = useCallback(() => {
    if (!canGoBack(history)) return false;
    setHistory(screens => backScreen<Screen>(screens).history);
    return true;
  }, [history]);

  /**
   * The order route, owned once.
   *
   * `nav.openOrder` is optional because a nav built for a screen that never
   * tracks an order has nothing to point at, so calling it through the nav is a
   * maybe-call. Both the nav literal and the storefront's tracking hand-off use
   * this one callback instead: the app shell is the only place that knows the
   * order screen, and a tap can never be silently dropped.
   */
  const openOrder = useCallback((target: { slug: string; orderId: string }) => {
    push({ name: 'order', slug: target.slug, orderId: target.orderId });
  }, [push]);

  const signOut = useCallback(() => {
    void logout.run(async () => {
      try {
        await request('/v1/sessions/current', { method: 'DELETE', token });
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'UNAUTHENTICATED')) throw error;
      }
      clear();
    });
  }, [clear, logout, token]);

  const nav = useMemo<MarketplaceNav>(() => ({
    openExplore: options => setHistory(resetTo<Screen>({ name: 'explore', query: options?.query, mood: options?.mood })),
    openRestaurant: next => {
      if (next.slug && next.slug !== tenant.slug) {
        if (token) void request('/v1/sessions/current', {method:'DELETE', token}).catch(() => undefined);
        clear();
        changeTenant(next);
      } else push({name:'restaurant',target:next});
    },
    openMenu: (branchId, branchName, slug) => push({ name: 'menu', branchId, branchName, slug }),
    openOrder,
    openStorefront: () => push({ name: 'storefront' }),
    openBookings: () => setHistory(resetTo<Screen>({ name: 'bookings' })),
    openReservationList: () => push({ name: 'reservations' }),
    openReservation: reservation => push({ name: 'booking', reservation }),
    openFavorites: () => setHistory(resetTo<Screen>({ name: 'favorites' })),
    openProfile: () => setHistory(resetTo<Screen>({ name: 'profile' })),
    openLogin: () => push({ name: 'login' }),
    reserve: (branch, search) => push({ name: 'tables', branch, search }),
    signOut,
  }), [openOrder, push, signOut, tenant.slug, token, clear, changeTenant]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (target) { setReady(true); return; }
    let active = true;
    SecureStore.getItemAsync(storageKey).then(value => {
      if (!active) return;
      const saved = parseStoredSession(value);
      if (saved !== null) setSession(saved);
    }).catch(() => undefined).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (session && sessionExpired(session, hold.now)) expire();
  }, [session, hold.now, expire]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', back);
    return () => subscription.remove();
  }, [back]);

  async function login(value: Session) {
    if (Platform.OS !== 'web') {
      await SecureStore.setItemAsync(storageKey, JSON.stringify(value)).catch(() => undefined);
    }
    setSession(value);
    const next = screen.name === 'login' ? screen.next : undefined;
    setHistory(screens => afterSignIn<Screen>(screens, next, HOME));
  }

  function book(detail: DetailScreen) {
    if (!token) {
      push({ name: 'login', next: detail });
      return;
    }
    const body = {
      tableId: detail.table.id,
      partySize: detail.search.partySize,
      slot: { startAt: detail.search.slot.startAt },
      mood: detail.search.mood,
    };
    const fingerprint = token + JSON.stringify(body);
    void booking.run(async () => {
      const key = keys.current.get(fingerprint) ?? randomUUID();
      keys.current.set(fingerprint, key);
      try {
        const reservation = await request<Reservation>('/v1/reservations', { method: 'POST', token, body, key });
        keys.current.delete(fingerprint);
        hold.track(reservation);
        setHistory(screens => afterBooking<Screen>(
          screens,
          detail,
          { name: 'tables', branch: detail.branch, search: detail.search },
          { name: 'booking', reservation },
        ));
      } catch (error) {
        if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') expire();
        throw error;
      }
    });
  }

  const signInPrompt = (
    <MEmpty
      title={t('bookings.empty')}
      body={t('bookings.signInBody')}
      action={t('common.signIn')}
      onAction={nav.openLogin}
    />
  );

  let content: ReactNode = null;
  if (!marketplaceReady && !themeError) {
    content = <MLoading />;
  } else if (themeError) {
    content = (
      <MEmpty title={t('state.error')} body={t('state.errorBody')} action={t('common.retry')} onAction={refreshTheme} />
    );
  } else if (!ready) {
    content = <MLoading />;
  } else {
    switch (screen.name) {
      case 'home': content = <HomeScreen token={token} nav={nav} />; break;
      case 'explore': content = <ExploreScreen nav={nav} initialQuery={screen.query} initialMood={screen.mood} />; break;
      case 'bookings': content = <BookingsScreen token={token} nav={nav} />; break;
      case 'favorites': content = <FavoritesScreen nav={nav} />; break;
      case 'profile': content = <ProfileScreen session={session} nav={nav} />; break;
      case 'login': content = <Login booking={!!screen.next} onMember={() => setHistory(resetTo<Screen>({ name: 'profile' }))} onLogin={login} onBrowse={() => setHistory(resetTo<Screen>(HOME))} />; break;
      case 'restaurant': content = <RestaurantScreen target={screen.target} nav={nav} />; break;
      case 'menu':
        content = (
          <MenuScreen
            branchId={screen.branchId}
            branchName={screen.branchName}
            slug={screen.slug}
            token={token}
            nav={nav}
          />
        );
        break;
      case 'order': content = <OrderScreen slug={screen.slug} orderId={screen.orderId} token={token} />; break;
      case 'storefront':
        content = (
          <GuestMenu
            token={token}
            onBook={() => nav.openExplore()}
            onTrack={openOrder}
          />
        );
        break;
      case 'tables':
        content = (
          <Tables branch={screen.branch} initial={screen.search}
            choose={(table, search) => setHistory(screens => [
              ...screens.slice(0, -1),
              { name: 'tables', branch: screen.branch, search },
              { name: 'detail', branch: screen.branch, table, search },
            ])} />
        );
        break;
      case 'detail':
        content = (
          <Detail branch={screen.branch} table={screen.table} search={screen.search}
            book={() => book(screen)} waiting={booking.busy} error={booking.error} />
        );
        break;
      case 'reservations':
        content = token ? <MyReservations token={token} choose={reservation => push({ name: 'booking', reservation })} /> : signInPrompt;
        break;
      case 'booking':
        content = token ? (
          <Booking key={screen.reservation.id} initial={screen.reservation} token={token} now={hold.now}
            track={hold.track} releaseError={hold.errors[screen.reservation.id]}
            menu={reservation => push({ name: 'preorder', reservation })} />
        ) : signInPrompt;
        break;
      case 'preorder':
        content = token ? <Preorder reservation={screen.reservation} token={token} /> : signInPrompt;
        break;
    }
  }

  /**
   * The screens that own a virtualized list cannot sit inside the shell's
   * ScrollView: a FlatList nested in a ScrollView is measured at its full height
   * and mounts every row, which is exactly what the list was added to avoid. Those
   * screens get a flex:1 View and supply their own padding; everything else keeps
   * the ScrollView it has always had.
   */
  const fillsViewport = screen.name === 'home'
    || screen.name === 'explore'
    || screen.name === 'menu'
    || screen.name === 'storefront';

  return (
    <CapabilitiesProvider token={token}>
      <Capabilities token={token}>
        <SafeAreaView style={styles.root}>
          <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
          <View style={styles.frame}>
            <View style={styles.header}>
              <View style={styles.brand}>
                {logo ? <AssetImage accessibilityLabel={appName} uri={logo} style={styles.logo} /> : null}
                <T tone="title" numberOfLines={1}>{appName}</T>
              </View>
              <View style={styles.actions}>
                <Pressable accessibilityRole="button" accessibilityLabel={dark ? (en ? 'Light mode' : 'الوضع الفاتح') : (en ? 'Dark mode' : 'الوضع الداكن')}
                  style={{width:44,height:44,borderRadius:22,alignItems:'center',justifyContent:'center',backgroundColor:app.colors.surfaceAlt}}
                  onPress={() => setModePreference(switchScheme(dark))}>
                  <Text style={{fontSize:24,color:app.colors.text}}>{dark ? '☀' : '☾'}</Text>
                </Pressable>
                <MButton label={en ? 'عربي' : 'EN'} variant="ghost" onPress={() => setLanguage(en ? 'ar' : 'en')} />
                {canGoBack(history) ? <MButton label={t('common.back')} variant="secondary" onPress={() => { back(); }} /> : null}
              </View>
            </View>
            {fillsViewport ? (
              <View key={screen.name} style={styles.fill}>{content}</View>
            ) : (
              <ScrollView key={screen.name} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
                {content}
              </ScrollView>
            )}
            {screen.name !== 'login' ? (
              <TabBar active={activeTab(screen)} onSelect={tab => setHistory(resetTo<Screen>(TAB_SCREENS[tab]))} />
            ) : null}
          </View>
        </SafeAreaView>
      </Capabilities>
    </CapabilitiesProvider>
  );
}

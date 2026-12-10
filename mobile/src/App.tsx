import { useGuestCopy } from './guestCopy';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Image, Platform, ScrollView, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, Branch, deadline, list, request, Reservation, Restaurant, Session, Table } from './api';
import { Branches, Detail, Restaurants, Search, Tables } from './Discovery';
import { Login } from './Login';
import { GuestMenu } from './Menu';
import { Booking, MyReservations, Preorder, useAction } from './Reservations';
import { ThemeProvider, useTheme } from './theme';
import { Button, Copy, fade, Loading, Row } from './ui';

type DetailScreen = { name: 'detail'; branch: Branch; table: Table; search: Search };
type Screen =
  | { name: 'menu' | 'restaurants' | 'reservations' | 'profile' }
  | { name: 'login'; next?: Screen }
  | { name: 'branches'; restaurant: Restaurant }
  | { name: 'tables'; branch: Branch; search?: Search }
  | DetailScreen
  | { name: 'booking' | 'preorder'; reservation: Reservation };

const storageKey = 'customer-session';
// The app only owns the search-step hold. Once the guest starts a transfer the
// reservation is theirs to finish inside the transfer window, and while reception
// reviews the claim there is no deadline at all — so only a `held` row is ever
// released from here.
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
  const { theme, language } = useTheme();
  const direction = language === 'ar' ? 'rtl' : 'ltr';
  return useMemo(() => StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.bg, direction },
    frame: { flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center', direction },
    header: { minHeight: 64, paddingHorizontal: 20, paddingVertical: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderColor: fade(theme.text, 0.14) },
    brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
    preferences: { paddingHorizontal: 20, paddingVertical: 8, backgroundColor: theme.surface },
    logo: { width: 34, height: 34, borderRadius: 17, resizeMode: 'contain', backgroundColor: fade(theme.text, 0.08) },
    content: { padding: 20, gap: 14 },
    footer: { borderTopWidth: 1, borderColor: fade(theme.text, 0.14), padding: 12, alignItems: 'center', backgroundColor: theme.surface },
  }), [theme, direction]);
}

export default function App() {
  return <SafeAreaProvider><ThemeProvider><CustomerApp /></ThemeProvider></SafeAreaProvider>;
}
function CustomerApp() {
  const { t } = useGuestCopy();
  // The storefront opens on the tenant's menu: no splash, no intro, no signup.
  const [history, setHistory] = useState<Screen[]>([{ name: 'menu' }]);
  const screen = history[history.length - 1];
  const [session, setSession] = useState<Session>();
  const [ready, setReady] = useState(Platform.OS === 'web');
  const token = session?.sessionToken;
  const keys = useRef(new Map<string, string>());
  const { tenant, theme, language, dark, preferencesReady, toggleLanguage, toggleMode, ready: themeReady, error: themeError, refresh: refreshTheme } = useTheme();
  const en = language === 'en';
  const styles = useLayout();
  const clear = useCallback(() => {
    setSession(undefined);
    keys.current.clear();
    setHistory([{ name: 'menu' }]);
    if (Platform.OS !== 'web') void SecureStore.deleteItemAsync(storageKey).catch(() => undefined);
  }, []);
  const hold = useHoldRelease(token, clear);
  const browse = { name: 'restaurants' } as const;
  const booking = useAction();
  const logout = useAction();
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    SecureStore.getItemAsync(storageKey).then(value => {
      if (!active || !value) return;
      const saved: Session = JSON.parse(value);
      if (saved.principal.type === 'customer' && Date.parse(saved.expiresAt) > Date.now()) {
        setSession(saved);
      }
    }).catch(() => undefined).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (session && Date.now() >= Date.parse(session.expiresAt)) clear();
  }, [session, hold.now, clear]);
  const back = useCallback(() => {
    if (history.length < 2) return false;
    setHistory(screens => screens.slice(0, -1));
    return true;
  }, [history.length]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', back);
    return () => subscription.remove();
  }, [back]);

  function push(next: Screen) {
    setHistory(screens => [...screens, next]);
  }
  function tab(next: Screen) {
    if (next.name !== 'restaurants' && next.name !== 'menu' && !session) {
      push({ name: 'login', next });
      return;
    }
    setHistory([next]);
  }
  async function login(value: Session) {
    if (Platform.OS !== 'web') {
      await SecureStore.setItemAsync(storageKey, JSON.stringify(value)).catch(() => undefined);
    }
    setSession(value);
    const next = screen.name === 'login' ? screen.next : undefined;
    setHistory(screens => next && screens.length > 1 ?
      (screens[screens.length - 2] === next ? screens.slice(0, -1) : [...screens.slice(0, -1), next]) :
      [{ name: 'menu' }]);
  }
  function book(detail: DetailScreen) {
    if (!token) {
      push({ name: 'login', next: detail });
      return;
    }
    // Date, time, party size and mood — the sitting length is the house's call, so
    // the body carries only the start of the slot.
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
        setHistory(screens => {
          const last = screens[screens.length - 1];
          if (last !== detail) return screens;
          return [...screens.slice(0, -2), { name: 'tables', branch: detail.branch, search: detail.search }, { name: 'booking', reservation }];
        });
      } catch (error) {
        if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') clear();
        throw error;
      }
    });
  }
  function signOut() {
    void logout.run(async () => {
      try {
        await request('/v1/sessions/current', { method: 'DELETE', token });
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'UNAUTHENTICATED')) throw error;
      }
      clear();
    });
  }

  let content;
  if (screen.name === 'menu' && !themeReady) content = themeError ? <>
    <Copy tone="error">{en ? 'Could not load the restaurant.' : 'تعذّر تحميل بيانات المطعم.'}</Copy>
    <Button label={t('جرّب تاني')} onPress={refreshTheme} secondary />
  </> : <Loading />;
  else if (!ready && screen.name !== 'menu') content = <Loading />;
  else switch (screen.name) {
    case 'menu':
      content = <GuestMenu token={token} onBook={() => tab(browse)} />;
      break;
    case 'login':
      content = <Login onLogin={login} onBrowse={() => tab(browse)} />;
      break;
    case 'restaurants':
      content = <Restaurants choose={restaurant => push({ name: 'branches', restaurant })} />;
      break;
    case 'branches':
      content = <Branches restaurant={screen.restaurant} choose={branch => push({ name: 'tables', branch })} />;
      break;
    case 'tables':
      content = <Tables branch={screen.branch} initial={screen.search}
        choose={(table, search) => setHistory(screens => [...screens.slice(0, -1), { ...screen, search },
          { name: 'detail', branch: screen.branch, table, search }])} />;
      break;
    case 'detail':
      content = <Detail {...screen} book={() => book(screen)} waiting={booking.busy} error={booking.error} />;
      break;
    case 'reservations':
      content = token && <MyReservations token={token} choose={reservation => push({ name: 'booking', reservation })} />;
      break;
    case 'booking':
      content = token && <Booking key={screen.reservation.id} initial={screen.reservation} token={token}
        now={hold.now} track={hold.track} releaseError={hold.errors[screen.reservation.id]}
        menu={reservation => push({ name: 'preorder', reservation })} />;
      break;
    case 'preorder':
      content = token && <Preorder reservation={screen.reservation} token={token} />;
      break;
    case 'profile':
      content = <>
        <Copy tone="title">{t('حسابي')}</Copy>
        <Copy tone="muted">{t('رقم الموبايل المسجّل')}</Copy>
        {session?.principal.type === 'customer' && <Copy>{'\u2066' + session.principal.phone + '\u2069'}</Copy>}
        {logout.error && <Copy tone="error">{t(logout.error)}</Copy>}
        <Button label={t('تسجيل الخروج')} onPress={signOut} disabled={logout.busy} />
      </>;
      break;
  }
  const inCatalog = ['restaurants', 'branches', 'tables', 'detail'].includes(screen.name);
  const inReservations = ['reservations', 'booking', 'preorder'].includes(screen.name);
  return <SafeAreaView style={styles.root}>
    <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
    <View style={styles.frame}>
      <View style={styles.header}>
        <View style={styles.brand}>
          {!!theme.logoUrl && <Image accessibilityLabel={tenant.name} source={{ uri: theme.logoUrl }} style={styles.logo} />}
          {themeReady && <Copy tone="brand">{tenant.name}</Copy>}
        </View>
        {history.length > 1 && <Button label={t('رجوع')} onPress={back} secondary />}
      </View>
      <View style={styles.preferences}>
        <Row>
          <Button label={en ? 'العربية' : 'English'} onPress={toggleLanguage} disabled={!preferencesReady} secondary />
          <Button label={en ? 'Dark mode' : 'الوضع الداكن'} onPress={toggleMode} disabled={!preferencesReady} selected={dark} secondary />
        </Row>
      </View>
      <ScrollView key={screen.name} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {content}
      </ScrollView>
      {ready && screen.name !== 'login' && <View style={styles.footer}>
        <Row>
          <Button label={t('المنيو')} selected={screen.name === 'menu'} secondary onPress={() => tab({ name: 'menu' })} />
          <Button label={t('المطاعم')} selected={inCatalog} secondary onPress={() => tab(browse)} />
          <Button label={t('حجوزاتي')} selected={inReservations} secondary onPress={() => tab({ name: 'reservations' })} />
          <Button label={t('حسابي')} selected={screen.name === 'profile'} secondary onPress={() => tab({ name: 'profile' })} />
        </Row>
      </View>}
    </View>
  </SafeAreaView>;
}

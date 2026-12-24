import { AssetImage } from '../AssetImage';
import { DishPicks } from '../DiningPicks';
import { randomUUID } from 'expo-crypto';
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { View } from 'react-native';
import { ApiError, money, moods, type MarketplaceBooking, type Mood } from '../../api';
import type { Language } from '../../theme';
import { readBookings } from '../accounts';
import { useCapabilities } from '../capabilities';
import { cartReducer, initialCartState } from '../cart-state';
import { useCopy } from '../copy';
import { ItemCustomization } from '../ItemCustomization';
import { MBadge, MButton, MCard, MChip, MEmpty, MError, MLoading, MOffline, MRow, T } from '../kit';
import { lineTotal, menuLabel, optionLabels, unitPrice, type MenuDish, type Selections } from '../menu';
import { previewTotal, variantCount } from '../menu-cart';
import { menuText } from '../menu-copy';
import { isSoldOut, readDishMenu } from '../menu-route';
import { orderGate, priceCheck, reconcileCart, sendCartOrder } from '../order-flow';
import { createOrderKeys, pickOrderableBooking, type ServedOrder } from '../orders';
import { useMarketplace } from '../provider';
import { isStaleResponse, paymentFor, restaurantKey, switchTo } from '../restaurant-switch';
import { VirtualList } from '../VirtualList';

const NO_DISHES: MenuDish[] = [];

/**
 * The mood chips' labels. The Arabic ones are the mood names the API already
 * carries; the English ones are this file's, because the service only serves the
 * Arabic label and a chip must never print an untranslated key.
 */
const MOOD_KEYS: Mood[] = ['quiet', 'family', 'friends', 'window', 'study'];
const MOOD_LABELS: Record<Mood, { ar: string; en: string }> = {
  quiet: { ar: moods.quiet, en: 'Quiet' },
  family: { ar: moods.family, en: 'Family' },
  friends: { ar: moods.friends, en: 'Friends' },
  window: { ar: moods.window, en: 'Window' },
  study: { ar: moods.study, en: 'Study' },
};

/**
 * One dish row, memoized.
 *
 * The menu is the longest list the customer scrolls and the cart sits in the same
 * component, so without this every quantity press or note edit re-rendered every
 * dish card on the screen. Its props are the dish, the language, the radius and
 * one stable callback, so a cart change leaves the rows untouched: the cart card
 * is the list footer and re-renders on its own.
 */
const DishCard = memo(function DishCard({
  dish,
  language,
  radius,
  onCustomise,
}: {
  dish: MenuDish;
  language: Language;
  radius: number;
  onCustomise: (dish: MenuDish) => void;
}) {
  const name = language === 'en' ? dish.name : dish.nameAr;
  const description = language === 'en' ? dish.description : dish.descriptionAr;
  const soldOut = isSoldOut(dish);
  return (
    <MCard>
      {dish.imageUrl ? (
        <AssetImage
          accessibilityLabel={name}
          uri={dish.imageUrl}
          style={{ height: 120, borderRadius: radius, resizeMode: 'cover' }}
        />
      ) : null}
      <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <T tone="heading" style={{ flexShrink: 1 }}>{name}</T>
        <T>{money(dish.pricePiastres, language)}</T>
      </MRow>
      {description.length > 0 ? <T tone="caption" muted>{description}</T> : null}
      {soldOut ? <MBadge label={menuLabel('soldOut', language)} tone="neutral" /> : null}
      <MButton
        label={menuLabel('customise', language)}
        variant="secondary"
        disabled={soldOut}
        onPress={() => onCustomise(dish)}
      />
    </MCard>
  );
});

type Read = {
  /** The restaurant key this menu was read for. */
  key: string;
  /** The tenant slug the read was made under; the payment destination's owner. */
  slug: string;
  /** The branch name as it was when the read happened. */
  name: string;
  dishes: MenuDish[];
  /** A later menu page failed: the dishes that arrived are still usable. */
  error?: unknown;
};

type Notice = { key: string; count: number };

/**
 * The ordering body of a branch menu: the dishes with their choice groups, the
 * item sheet, the variant-aware cart, the send action and the served order.
 *
 * Everything here is driven by what the tenant route served. The menu read walks
 * the route's cursor pages (see menu-route.ts) and remembers the restaurant it
 * was made for, so an answer for a restaurant the customer already left can
 * never replace the active one: the walk itself stops at the page boundary and
 * the answer is dropped when the key moved. A menu whose later pages failed
 * keeps the dishes that arrived and says so with a retry line instead of
 * replacing them with the offline state. The cart is the variant cart from
 * `cart-state.ts`, so switching restaurant empties it and a foreign branch is
 * refused rather than merged.
 *
 * A line is edited through the same sheet that added it: `editing` holds the key
 * of the line being changed, the sheet opens prefilled with its options, notes
 * and quantity, and the submit action re-keys the line in place — merging into an
 * identical variant the cart already holds rather than keeping the same variant
 * twice.
 *
 * `moodFilter` is the storefront's own mood chips, over the mood tags the served
 * rows carry: the chips only appear when at least one row really has a tag, and
 * nothing is invented for a row that serves none.
 *
 * The send action goes through `sendCartOrder`, which owns the Idempotency-Key:
 * a failed attempt keeps its key, so pressing send again replays it and the
 * service either returns the order it already placed or places exactly one. A
 * total that differs from the preview is reported as a price change and the
 * served total is the one shown.
 *
 * The dish rows are a VirtualList and the cart is its footer: the menu can serve
 * well over a hundred dishes, and only the window around the viewport is mounted.
 */
export function OrderableMenu({
  slug,
  branchId,
  branchName,
  token,
  onTrack,
  moodFilter = false,
}: {
  slug: string;
  branchId: string;
  branchName: string;
  token?: string;
  onTrack: (orderId: string) => void;
  /** Show the mood chips over the served mood tags, when any row carries one. */
  moodFilter?: boolean;
}) {
  const { app } = useMarketplace();
  const { t, language } = useCopy();
  const { features } = useCapabilities();

  const activeKey = useMemo(() => restaurantKey({ slug, branchId }), [slug, branchId]);
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;

  const [read, setRead] = useState<Read | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<'network' | 'other' | null>(null);
  const [version, setVersion] = useState(0);
  const [sheet, setSheet] = useState<MenuDish | undefined>(undefined);
  /** The key of the cart line the open sheet is editing, when it is editing one. */
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [mood, setMood] = useState<Mood | undefined>(undefined);
  const [state, dispatch] = useReducer(cartReducer, initialCartState);
  const [notice, setNotice] = useState<Notice | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [served, setServed] = useState<ServedOrder | undefined>(undefined);
  const [booking, setBooking] = useState<MarketplaceBooking | undefined>(undefined);
  const keys = useRef(createOrderKeys());
  /**
   * The send guard that state alone cannot provide.
   *
   * `setSending(true)` does not take effect until the next render, so two presses
   * delivered in the same tick both pass a `sending` check and both call
   * `sendCartOrder`. They would share one Idempotency-Key and the service would
   * still place a single order, but the second answer would overwrite the first
   * served order and the second `dispatch` would clear a cart already cleared. A
   * ref is set synchronously, so the second press returns before it starts.
   */
  const sendingRef = useRef(false);

  const cartRef = useRef(state.cart);
  cartRef.current = state.cart;

  // The menu, read for exactly one restaurant. The walk stops as soon as this
  // restaurant is no longer active, and an answer that arrives after the
  // customer moved on is dropped instead of branding the new restaurant.
  useEffect(() => {
    const controller = new AbortController();
    const key = activeKey;
    setLoading(true);
    setProblem(null);
    readDishMenu(
      slug,
      branchId,
      controller.signal,
      () => controller.signal.aborted || isStaleResponse(activeKeyRef.current, key),
    )
      .then(result => {
        if (controller.signal.aborted) return;
        if (isStaleResponse(activeKeyRef.current, key)) return;
        setRead({ key, slug, name: branchName, dishes: result.dishes, error: result.error });
        setLoading(false);
        setProblem(result.error === undefined
          ? null
          : result.error instanceof ApiError && result.error.code === 'NETWORK' ? 'network' : 'other');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStaleResponse(activeKeyRef.current, key)) return;
        setProblem(error instanceof ApiError && error.code === 'NETWORK' ? 'network' : 'other');
        setLoading(false);
      });
    return () => controller.abort();
  }, [slug, branchId, branchName, activeKey, version]);

  // Switching restaurant is a real switch: the cart of the restaurant left
  // behind is dropped rather than carried into the new one.
  const previousKey = useRef<string | null>(null);
  useEffect(() => {
    const decision = switchTo(previousKey.current, { slug, branchId, name: branchName });
    previousKey.current = decision.key;
    if (decision.clearCart) dispatch({ type: 'switchRestaurant', branchId });
  }, [slug, branchId, branchName]);

  // Only a read made for the active restaurant may drive the screen.
  const current = read !== null && read.key === activeKey ? read : null;
  const dishes = current === null ? NO_DISHES : current.dishes;
  const incomplete = current !== null && current.error !== undefined;

  // The mood chips only exist when a served row really carries a tag.
  const tagged = dishes.some(dish => (dish.moodTags ?? []).length > 0);
  const visible = mood === undefined
    ? dishes
    : dishes.filter(dish => (dish.moodTags ?? []).indexOf(mood) >= 0);

  const byId = useMemo(() => {
    const map: Record<string, MenuDish> = {};
    for (const dish of dishes) map[dish.id] = dish;
    return map;
  }, [dishes]);

  const lookup = useCallback((menuItemId: string) => byId[menuItemId], [byId]);

  // A dish that sold out, or left the menu, between two reads leaves the cart
  // instead of being sent for the service to refuse.
  useEffect(() => {
    if (read === null || read.key !== activeKey) return;
    const result = reconcileCart(cartRef.current, read.dishes);
    const dropped = result.removed.concat(result.soldOut);
    for (const key of dropped) dispatch({ type: 'remove', key });
    if (result.soldOut.length > 0) {
      setNotice({ key: 'cart.soldOutRemoved', count: result.soldOut.length });
    }
  }, [read, activeKey]);

  // The booking an order belongs to: the customer's own confirmed or seated
  // booking at this restaurant. Nothing is invented when there is none.
  useEffect(() => {
    if (!token) {
      setBooking(undefined);
      return;
    }
    const controller = new AbortController();
    readBookings(token, controller.signal)
      .then(list => {
        if (controller.signal.aborted) return;
        setBooking(pickOrderableBooking(list, slug));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setBooking(undefined);
      });
    return () => controller.abort();
  }, [token, slug]);

  const retry = () => setVersion(value => value + 1);
  const total = previewTotal(state.cart, lookup);
  const count = variantCount(state.cart);
  const gate = orderGate(features, token);
  const payment = paymentFor<string>(slug, read === null ? null : { slug: read.slug, value: read.name });

  const gateText = gate === 'sign-in'
    ? menuText('cart.signIn', language)
    : gate === 'checking'
      ? menuText('cart.checking', language)
      : gate === 'unavailable'
        ? menuText('cart.unavailable', language)
        : booking
          ? null
          : menuText('cart.needBooking', language);

  const noticeText = notice === undefined
    ? null
    : menuText(notice.key, language).replace('{count}', String(notice.count));

  const openSheet = useCallback((dish: MenuDish) => setSheet(dish), []);
  const renderDish = useCallback((dish: MenuDish) => (
    <DishCard dish={dish} language={language} radius={app.radius.lg} onCustomise={openSheet} />
  ), [app.radius.lg, language, openSheet]);
  const keyOfDish = useCallback((dish: MenuDish) => dish.id, []);
  const contentStyle = useMemo(
    () => ({ padding: app.spacing.lg, gap: app.spacing.md }),
    [app.spacing.lg, app.spacing.md],
  );

  const closeSheet = () => {
    setSheet(undefined);
    setEditing(undefined);
  };

  const add = (dish: MenuDish) => (selections: Selections, notes: string, quantity: number) => {
    dispatch({ type: 'add', branchId, menuItemId: dish.id, selections, notes, quantity });
    closeSheet();
    setNotice({ key: 'item.added', count: 0 });
  };

  // The edit path keeps the line's own quantity and re-keys it in place; the
  // reducer merges it into an identical variant the cart already holds.
  const editLine = (dish: MenuDish) => (selections: Selections, notes: string, quantity: number) => {
    if (editing === undefined) return;
    dispatch({ type: 'edit', key: editing, menuItemId: dish.id, selections, notes, quantity });
    closeSheet();
    setNotice({ key: 'item.updated', count: 0 });
  };

  const send = () => {
    if (!token || !booking || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setNotice(undefined);
    const preview = total;
    void sendCartOrder({
      slug,
      reservationId: booking.id,
      token,
      cart: state.cart,
      keys: keys.current,
      generate: randomUUID,
    })
      .then(outcome => {
        if (outcome.state === 'sent') {
          setServed(outcome.order);
          dispatch({ type: 'clear' });
          setNotice(priceCheck(preview, outcome.order).changed
            ? { key: 'problem.priceChanged', count: 0 }
            : { key: 'cart.sent', count: 0 });
          return;
        }
        if (outcome.state === 'empty') {
          setNotice({ key: 'cart.empty', count: 0 });
          return;
        }
        setNotice({ key: outcome.labelKey, count: 0 });
      })
      .finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
  };

  if (current === null) {
    if (problem === 'network' && !loading) return <MOffline onRetry={retry} />;
    if (problem === 'other' && !loading) return <MError onRetry={retry} />;
    return <MLoading />;
  }

  if (sheet) {
    const line = editing === undefined
      ? undefined
      : state.cart.lines.find(candidate => candidate.key === editing);
    const initial = line && line.menuItemId === sheet.id
      ? { selections: line.selections, notes: line.notes, quantity: line.quantity }
      : undefined;
    return (
      <ItemCustomization
        dish={sheet}
        initial={initial}
        submitLabel={initial ? menuText('item.save', language) : undefined}
        onCancel={closeSheet}
        onAdd={initial ? editLine(sheet) : add(sheet)}
      />
    );
  }

  const header = (
    <View style={{ gap: app.spacing.md }}>
      <T tone="title">{t('restaurant.menu')}</T>
      <T tone="caption" muted>{branchName}</T>

      {!incomplete && visible.length > 0 ? <DishPicks key={activeKey} dishes={visible} choose={openSheet} /> : null}
      {moodFilter && tagged ? (
        <MCard>
          <T tone="heading">{menuText('mood.filter', language)}</T>
          <MRow style={{ flexWrap: 'wrap' }}>
            <MChip
              label={menuText('mood.all', language)}
              selected={mood === undefined}
              onPress={() => setMood(undefined)}
            />
            {MOOD_KEYS.map(key => (
              <MChip
                key={key}
                label={language === 'en' ? MOOD_LABELS[key].en : MOOD_LABELS[key].ar}
                selected={mood === key}
                onPress={() => setMood(key)}
              />
            ))}
          </MRow>
        </MCard>
      ) : null}

      {incomplete ? (
        <MCard>
          <T tone="caption" muted>{menuText('menu.incomplete', language)}</T>
          <MButton label={menuText('menu.retry', language)} variant="secondary" onPress={retry} />
        </MCard>
      ) : null}

      {dishes.length === 0 ? <MEmpty title={t('menu.empty')} body={t('explore.noResultsBody')} /> : null}
      {dishes.length > 0 && visible.length === 0
        ? <MEmpty title={menuText('mood.none', language)} />
        : null}
    </View>
  );

  const cartCard = (
    <MCard>
      <MRow style={{ justifyContent: 'space-between' }}>
        <T tone="heading">{menuText('cart.title', language)}</T>
        <T tone="caption" muted>{String(count)}</T>
      </MRow>

      {state.cart.lines.length === 0 ? <T tone="caption" muted>{menuText('cart.empty', language)}</T> : null}
      {state.rejected ? <T tone="caption" muted>{menuText('cart.foreignBranch', language)}</T> : null}

      {state.cart.lines.map(line => {
        const dish = byId[line.menuItemId];
        const labels = dish ? optionLabels(dish, line.selections, language) : [];
        const unit = dish ? unitPrice(dish, line.selections) : 0;
        return (
          <View key={line.key} style={{ gap: app.spacing.sm }}>
            <MRow style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <T tone="label" style={{ flexShrink: 1 }}>
                {dish ? (language === 'en' ? dish.name : dish.nameAr) : line.menuItemId}
              </T>
              <T>{money(lineTotal(unit, line.quantity), language)}</T>
            </MRow>
            {labels.length > 0 ? <T tone="caption" muted>{labels.join(' \u00b7 ')}</T> : null}
            {line.notes.length > 0 ? <T tone="caption" muted>{line.notes}</T> : null}
            <MRow style={{ flexWrap: 'wrap' }}>
              <MButton
                label="\u2212"
                variant="secondary"
                disabled={line.quantity <= 1}
                onPress={() => dispatch({ type: 'setQuantity', key: line.key, quantity: line.quantity - 1 })}
              />
              <T tone="label">{String(line.quantity)}</T>
              <MButton
                label="+"
                variant="secondary"
                disabled={line.quantity >= 99}
                onPress={() => dispatch({ type: 'setQuantity', key: line.key, quantity: line.quantity + 1 })}
              />
              {dish === undefined ? null : (
                <MButton
                  label={menuText('cart.edit', language)}
                  variant="ghost"
                  onPress={() => {
                    if (dish === undefined) return;
                    setEditing(line.key);
                    setSheet(dish);
                  }}
                />
              )}
              <MButton
                label={menuText('cart.remove', language)}
                variant="ghost"
                onPress={() => dispatch({ type: 'remove', key: line.key })}
              />
            </MRow>
          </View>
        );
      })}

      {state.cart.lines.length > 0 ? (
        <>
          <MRow style={{ justifyContent: 'space-between' }}>
            <T tone="label">{menuText('cart.expectedTotal', language)}</T>
            <T tone="heading">{money(total, language)}</T>
          </MRow>
          <T tone="caption" muted>{menuText('cart.previewNote', language)}</T>
          <T tone="caption" muted>{menuText('cart.oneRestaurant', language)}</T>
        </>
      ) : null}

      {payment ? (
        <MRow style={{ justifyContent: 'space-between' }}>
          <T tone="caption" muted>{menuText('payment.title', language)}</T>
          <T tone="caption" muted>{payment}</T>
        </MRow>
      ) : null}

      {gateText ? <T tone="caption" muted>{gateText}</T> : null}
      {noticeText ? <T tone="caption" muted>{noticeText}</T> : null}

      <MButton
        label={menuText('cart.send', language)}
        disabled={gate !== 'ready' || !booking || state.cart.lines.length === 0 || sending}
        onPress={send}
      />
    </MCard>
  );

  const footer = (
    <View style={{ gap: app.spacing.md }}>
      {cartCard}
      {served ? (
        <MCard>
          <MRow style={{ justifyContent: 'space-between' }}>
            <T tone="heading">{menuText('cart.sent', language)}</T>
            <MBadge label={served.status} tone="success" />
          </MRow>
          <MRow style={{ justifyContent: 'space-between' }}>
            <T tone="label">{menuText('track.total', language)}</T>
            <T tone="heading">{money(served.totalPiastres, language)}</T>
          </MRow>
          <MButton
            label={menuText('cart.track', language)}
            variant="secondary"
            onPress={() => onTrack(served.id)}
          />
        </MCard>
      ) : null}
    </View>
  );

  return (
    <VirtualList
      items={visible}
      keyFor={keyOfDish}
      renderItem={renderDish}
      header={header}
      footer={footer}
      contentStyle={contentStyle}
      keyboardShouldPersistTaps="handled"
    />
  );
}

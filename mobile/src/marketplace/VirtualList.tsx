import { useCallback, type ReactElement } from 'react';
import { FlatList, type ListRenderItem, type StyleProp, type ViewStyle } from 'react-native';

/**
 * The list every long screen uses, so no screen renders its rows eagerly.
 *
 * A tenant menu can serve well over a hundred dishes and the directory is read a
 * page at a time, so rendering them with `items.map(...)` mounts a card, an image
 * and its handlers for every row on first paint and keeps them all mounted while
 * the customer scrolls. A FlatList mounts only the window around the viewport:
 * `initialNumToRender` keeps the first paint short and `windowSize` bounds how
 * much stays retained off screen.
 *
 * The caller must give this list a bounded parent. A FlatList nested inside a
 * ScrollView cannot virtualize, so the app shell renders the screens that use
 * this component in a flex:1 View instead of its ScrollView, and those screens
 * supply their own padding through `contentStyle`.
 *
 * `header`, `footer` and `empty` are elements rather than components on purpose:
 * they are built once by the screen with its own state already closed over, and
 * no screen has to wrap a component in a closure to hand it over.
 */
export type VirtualListProps<T> = {
  items: readonly T[];
  renderItem: (item: T, index: number) => ReactElement;
  keyFor: (item: T, index: number) => string;
  header?: ReactElement | null;
  footer?: ReactElement | null;
  empty?: ReactElement | null;
  contentStyle?: StyleProp<ViewStyle>;
  keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
};

export function VirtualList<T>({
  items,
  renderItem,
  keyFor,
  header = null,
  footer = null,
  empty = null,
  contentStyle,
  keyboardShouldPersistTaps,
}: VirtualListProps<T>) {
  const render = useCallback<ListRenderItem<T>>(info => renderItem(info.item, info.index), [renderItem]);
  const extract = useCallback((item: T, index: number) => keyFor(item, index), [keyFor]);
  return (
    <FlatList<T>
      style={{ flex: 1 }}
      data={items}
      renderItem={render}
      keyExtractor={extract}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      ListEmptyComponent={empty}
      contentContainerStyle={contentStyle}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      initialNumToRender={8}
      windowSize={11}
    />
  );
}

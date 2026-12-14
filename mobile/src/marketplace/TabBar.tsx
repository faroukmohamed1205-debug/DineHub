import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import { TABS, type Tab } from './nav';
import { useMarketplace } from './provider';

/**
 * The five marketplace tabs.
 *
 * Drawn on the app's own history navigation, so no navigation dependency is
 * added. Each tab is a real 44pt+ target with a selected state for screen
 * readers, and the active tab is marked with a bar as well as colour.
 */
export function TabBar({ active, onSelect }: { active?: Tab; onSelect: (tab: Tab) => void }) {
  const { app } = useMarketplace();
  const { t, fontFamily } = useI18n();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        alignItems: 'stretch',
        backgroundColor: app.colors.surface,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: app.colors.border,
      }}
    >
      {TABS.map(item => {
        const selected = item.tab === active;
        return (
          <Pressable
            key={item.tab}
            accessibilityRole="tab"
            accessibilityLabel={t(item.labelKey)}
            accessibilityState={{ selected }}
            onPress={() => onSelect(item.tab)}
            style={{
              flex: 1,
              minHeight: app.touchTarget + 8,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              paddingVertical: app.spacing.sm,
              paddingHorizontal: app.spacing.xs,
            }}
          >
            <View
              style={{
                width: 20,
                height: 3,
                borderRadius: 2,
                backgroundColor: selected ? app.colors.accent : 'transparent',
              }}
            />
            <Text
              numberOfLines={1}
              style={[app.type.label, { color: selected ? app.colors.primary : app.colors.textMuted, fontFamily }]}
            >
              {t(item.labelKey)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

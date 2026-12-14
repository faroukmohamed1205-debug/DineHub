import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { brand, radius, spacing, touchTarget, type } from '../design/tokens';
import { useI18n } from '../i18n';

/**
 * Presentational primitives for the DineHub marketplace.
 * They read colour, spacing and type from the caller's theme so a
 * restaurant's own branding flows through without being hardcoded here.
 */

export type ThemeLike = {
  colors: {
    primary: string;
    accent: string;
    bg: string;
    surface: string;
    surfaceAlt: string;
    text: string;
    textMuted: string;
    border: string;
    onPrimary: string;
    success: string;
    successBg: string;
    warning: string;
    warningBg: string;
    danger: string;
    dangerBg: string;
  };
  radius: typeof radius;
  spacing: typeof spacing;
  touchTarget: number;
};

export function Screen({
  theme,
  children,
  style,
}: {
  theme: ThemeLike;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ flex: 1, backgroundColor: theme.colors.bg }, style]}>{children}</View>
  );
}

export function Row({
  theme,
  children,
  style,
}: {
  theme: ThemeLike;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { row } = useI18n();
  return (
    <View style={[row, { alignItems: 'center', gap: theme.spacing.sm }, style]}>{children}</View>
  );
}

export function Divider({ theme, style }: { theme: ThemeLike; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: theme.colors.border }, style]} />;
}

export function Button({
  theme,
  label,
  onPress,
  variant = 'primary',
  disabled,
  style,
}: {
  theme: ThemeLike;
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { fontFamily } = useI18n();
  const background =
    variant === 'primary' ? theme.colors.primary : variant === 'secondary' ? theme.colors.surfaceAlt : 'transparent';
  const foreground = variant === 'primary' ? theme.colors.onPrimary : theme.colors.text;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: touchTarget,
          borderRadius: theme.radius.md,
          paddingHorizontal: theme.spacing.lg,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: background,
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        },
        variant === 'ghost' ? { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.border } : null,
        style,
      ]}
    >
      <Text style={[type.label, { color: foreground, fontFamily }]}>{label}</Text>
    </Pressable>
  );
}

export function Card({
  theme,
  children,
  style,
}: {
  theme: ThemeLike;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          backgroundColor: theme.colors.surface,
          borderRadius: theme.radius.lg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          padding: theme.spacing.lg,
          gap: theme.spacing.sm,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionHeader({
  theme,
  title,
  action,
  onAction,
}: {
  theme: ThemeLike;
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  const { fontFamily, t } = useI18n();
  return (
    <Row theme={theme} style={{ justifyContent: 'space-between', marginBottom: theme.spacing.sm }}>
      <Text style={[type.heading, { color: theme.colors.text, fontFamily }]}>{title}</Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}>
          <Text style={[type.label, { color: theme.colors.primary, fontFamily }]}>
            {action || t('common.seeAll')}
          </Text>
        </Pressable>
      ) : null}
    </Row>
  );
}

export function Chip({
  theme,
  label,
  selected,
  onPress,
}: {
  theme: ThemeLike;
  label: string;
  selected?: boolean;
  onPress?: () => void;
}) {
  const { fontFamily } = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={{
        minHeight: 36,
        paddingHorizontal: theme.spacing.md,
        justifyContent: 'center',
        borderRadius: theme.radius.pill,
        backgroundColor: selected ? theme.colors.primary : theme.colors.surfaceAlt,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: selected ? theme.colors.primary : theme.colors.border,
      }}
    >
      <Text
        style={[
          type.label,
          { color: selected ? theme.colors.onPrimary : theme.colors.text, fontFamily },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger';

export function Badge({
  theme,
  label,
  tone = 'neutral',
}: {
  theme: ThemeLike;
  label: string;
  tone?: BadgeTone;
}) {
  const { fontFamily } = useI18n();
  const map: Record<BadgeTone, { fg: string; bg: string }> = {
    neutral: { fg: theme.colors.textMuted, bg: theme.colors.surfaceAlt },
    success: { fg: theme.colors.success, bg: theme.colors.successBg },
    warning: { fg: theme.colors.warning, bg: theme.colors.warningBg },
    danger: { fg: theme.colors.danger, bg: theme.colors.dangerBg },
  };
  const tone2 = map[tone];
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: theme.spacing.sm,
        paddingVertical: 4,
        borderRadius: theme.radius.pill,
        backgroundColor: tone2.bg,
      }}
    >
      <Text style={[type.caption, { color: tone2.fg, fontFamily }]}>{label}</Text>
    </View>
  );
}

/** Only render with a verified rating; never invent one. */
export function RatingPill({
  theme,
  rating,
  reviews,
}: {
  theme: ThemeLike;
  rating: number | null | undefined;
  reviews?: number;
}) {
  const { fontFamily, numerals, t } = useI18n();
  if (rating === null || rating === undefined) {
    return <Text style={[type.caption, { color: theme.colors.textMuted, fontFamily }]}>{t('restaurant.noRating')}</Text>;
  }
  return (
    <Row theme={theme} style={{ gap: 4 }}>
      <Text style={[type.label, { color: theme.colors.accent, fontFamily }]}>★</Text>
      <Text style={[type.label, { color: theme.colors.text, fontFamily }]}>{numerals(rating.toFixed(1))}</Text>
      {reviews !== undefined ? (
        <Text style={[type.caption, { color: theme.colors.textMuted, fontFamily }]}>
          ({numerals(reviews)})
        </Text>
      ) : null}
    </Row>
  );
}

/** Composite price information. A null value shows nothing rather than a guess. */
export function PriceRange({
  theme,
  level,
}: {
  theme: ThemeLike;
  level: 1 | 2 | 3 | 4 | null | undefined;
}) {
  const { fontFamily, numerals, t } = useI18n();
  if (!level) return null;
  return (
    <Text style={[type.caption, { color: theme.colors.textMuted, fontFamily }]}>
      {numerals('●'.repeat(level)) + ' ' + t('price.' + level)}
    </Text>
  );
}

export function SearchBar({
  theme,
  value,
  onChangeText,
  placeholder,
  onSubmit,
}: {
  theme: ThemeLike;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  onSubmit?: () => void;
}) {
  const { fontFamily, textAlign, t } = useI18n();
  return (
    <View
      style={{
        minHeight: touchTarget,
        backgroundColor: theme.colors.surface,
        borderRadius: theme.radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        paddingHorizontal: theme.spacing.md,
        justifyContent: 'center',
      }}
    >
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        returnKeyType="search"
        accessibilityLabel={placeholder || t('common.search')}
        placeholder={placeholder || t('home.searchPlaceholder')}
        placeholderTextColor={theme.colors.textMuted}
        style={[type.body, textAlign, { color: theme.colors.text, fontFamily, paddingVertical: theme.spacing.sm }]}
      />
    </View>
  );
}

export function LoadingState({ theme, label }: { theme: ThemeLike; label?: string }) {
  const { fontFamily, t } = useI18n();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: theme.spacing.md }}>
      <ActivityIndicator color={theme.colors.primary} />
      <Text style={[type.body, { color: theme.colors.textMuted, fontFamily }]}>{label || t('state.loading')}</Text>
    </View>
  );
}

export function EmptyState({
  theme,
  title,
  body,
  action,
  onAction,
}: {
  theme: ThemeLike;
  title?: string;
  body?: string;
  action?: string;
  onAction?: () => void;
}) {
  const { fontFamily, t, textAlign } = useI18n();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: theme.spacing.xl, gap: theme.spacing.sm }}>
      <Text style={[type.heading, textAlign, { color: theme.colors.text, fontFamily }]}>
        {title || t('state.empty')}
      </Text>
      {body ? (
        <Text style={[type.body, textAlign, { color: theme.colors.textMuted, fontFamily }]}>{body}</Text>
      ) : null}
      {action && onAction ? (
        <Button theme={theme} label={action} onPress={onAction} variant="secondary" style={{ marginTop: theme.spacing.md }} />
      ) : null}
    </View>
  );
}

export function ErrorState({
  theme,
  title,
  body,
  onRetry,
}: {
  theme: ThemeLike;
  title?: string;
  body?: string;
  onRetry?: () => void;
}) {
  const { fontFamily, t, textAlign } = useI18n();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: theme.spacing.xl, gap: theme.spacing.sm }}>
      <Text style={[type.heading, textAlign, { color: theme.colors.text, fontFamily }]}>
        {title || t('state.error')}
      </Text>
      <Text style={[type.body, textAlign, { color: theme.colors.textMuted, fontFamily }]}>
        {body || t('state.errorBody')}
      </Text>
      {onRetry ? (
        <Button theme={theme} label={t('common.retry')} onPress={onRetry} style={{ marginTop: theme.spacing.md }} />
      ) : null}
    </View>
  );
}

export function OfflineState({ theme, onRetry }: { theme: ThemeLike; onRetry?: () => void }) {
  const { fontFamily, t, textAlign } = useI18n();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: theme.spacing.xl, gap: theme.spacing.sm }}>
      <Text style={[type.heading, textAlign, { color: theme.colors.text, fontFamily }]}>{t('state.offline')}</Text>
      <Text style={[type.body, textAlign, { color: theme.colors.textMuted, fontFamily }]}>{t('state.offlineBody')}</Text>
      {onRetry ? (
        <Button theme={theme} label={t('common.retry')} onPress={onRetry} style={{ marginTop: theme.spacing.md }} />
      ) : null}
    </View>
  );
}

/** Shared text style helper so screens keep one typographic voice. */
export function themedText(
  theme: ThemeLike,
  fontFamily: string,
  key: keyof typeof type,
  colorKey: 'text' | 'textMuted' | 'primary' | 'accent' = 'text',
): TextStyle {
  return { ...type[key], color: theme.colors[colorKey], fontFamily };
}

export const brandAccent = brand.gold[500];

import { ReactNode, useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { useGuestCopy } from './guestCopy';
import { Language, Theme, useTheme } from './theme';

export function fade(hex: string, alpha: number) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  return hex + Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, '0');
}

export function palette(theme: Theme) {
  return {
    background: theme.bg,
    ink: theme.text,
    muted: fade(theme.text, 0.7),
    primary: theme.primary,
    accent: theme.accent,
    border: fade(theme.text, 0.14),
    surface: theme.surface,
    light: fade(theme.primary, 0.12),
    danger: theme.text,
  };
}

export function stylesFor(theme: Theme, language: Language, dark: boolean) {
  const rtl = language === 'ar';
  const direction = rtl ? 'rtl' : 'ltr';
  const alignment = rtl ? 'right' : 'left';
  const fontFamily = rtl ? theme.fontAr : theme.fontEn;
  const color = palette(theme);
  const radius = theme.radius;
  return StyleSheet.create({
    copy: { textAlign: alignment, writingDirection: direction, color: color.ink, fontFamily },
    body: { fontSize: 16, lineHeight: 26 },
    title: { fontSize: 32, lineHeight: 47, fontWeight: '800' },
    heading: { fontSize: 21, lineHeight: 32, fontWeight: '700' },
    brand: { color: color.ink, fontSize: 18, fontWeight: '800' },
    accent: { color: color.accent, fontSize: 15, lineHeight: 23, fontWeight: '700' },
    muted: { color: color.muted, fontSize: 15, lineHeight: 23 },
    error: { color: color.danger, fontWeight: '700', fontSize: 15, lineHeight: 23 },
    button: { justifyContent: 'center', minHeight: 46, backgroundColor: color.primary, paddingHorizontal: 16, paddingVertical: 8, borderRadius: radius * 0.66 },
    secondary: { backgroundColor: color.light },
    selected: { borderWidth: 1, borderColor: color.accent },
    faded: { opacity: 0.55 },
    buttonText: { fontWeight: '700', fontSize: 15, color: dark ? color.ink : color.surface, textAlign: 'center', writingDirection: direction, fontFamily },
    secondaryText: { color: color.ink },
    card: { borderColor: color.border, borderWidth: 1, borderRadius: radius, padding: 17, gap: 8, backgroundColor: color.surface },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
    field: { gap: 4, alignSelf: 'stretch' },
    input: { backgroundColor: color.surface, color: color.ink, borderWidth: 1, borderColor: color.border, borderRadius: radius * 0.66, minHeight: 48, paddingHorizontal: 14, fontSize: 16, textAlign: alignment, writingDirection: 'ltr', fontFamily },
    photo: { width: '100%', height: 168, borderRadius: radius * 0.8, backgroundColor: color.light },
    logo: { width: 36, height: 36, borderRadius: 18 },
  });
}

export type Styles = ReturnType<typeof stylesFor>;

export function useStyles() {
  const { theme, language, dark } = useTheme();
  return useMemo(() => stylesFor(theme, language, dark), [theme, language, dark]);
}

export function Copy({ children, tone = 'body' }: { children: ReactNode; tone?: 'body' | 'title' | 'heading' | 'muted' | 'error' | 'brand' | 'accent' }) {
  const styles = useStyles();
  return <Text accessibilityRole={tone === 'title' || tone === 'heading' ? 'header' : undefined}
    accessibilityLiveRegion={tone === 'error' ? 'polite' : undefined} style={[styles.copy, styles[tone]]}>{children}</Text>;
}
export function Button({ label, onPress, disabled, secondary, selected }: {
  label: string; onPress: () => void; disabled?: boolean; secondary?: boolean; selected?: boolean;
}) {
  const styles = useStyles();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled, selected }}
    onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.button, secondary && !selected && styles.secondary, selected && styles.selected, (pressed || disabled) && styles.faded]}>
    <Text style={[styles.buttonText, secondary && !selected && styles.secondaryText]}>{label}</Text>
  </Pressable>
}
export function Input({ label, ...props }: TextInputProps & { label: string }) {
  const styles = useStyles();
  const color = palette(useTheme().theme);
  return <View style={styles.field}>
    <Copy>{label}</Copy>
    <TextInput accessibilityLabel={label} placeholderTextColor={color.muted} {...props} style={[styles.input, props.style]} />
  </View>
}
export function Card({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.card}>{children}</View>;
}
export function Row({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.row}>{children}</View>;
}
export function Loading() {
  const { theme, language } = useTheme();
  const color = palette(theme);
  return <ActivityIndicator accessibilityLabel={language === 'en' ? 'Loading' : 'جاري التحميل'} color={color.accent} />;
}
// A read that has not resolved yet, or that failed and can be retried.
export function LoadState({ error, refresh }: { error?: string; refresh: () => void }) {
  const { en, t } = useGuestCopy();
  return error ? <>
    <Copy tone="error">{t(error)}</Copy>
    <Button label={en ? 'Try again' : 'إعادة المحاولة'} onPress={refresh} secondary />
  </> : <Loading />;
}

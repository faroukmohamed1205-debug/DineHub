import { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';

export const colors = { background: '#F8F3EA', ink: '#212A24', muted: '#515D54', accent: '#245344', border: '#DEDBCD', white: '#FFFCF6', light: '#DBE9DD', danger: '#9B382A' };
export function Copy({ children, tone = 'body' }: { children: ReactNode; tone?: 'body' | 'title' | 'heading' | 'muted' | 'error' | 'brand' }) {
  return <Text accessibilityRole={tone === 'title' || tone === 'heading' ? 'header' : undefined}
    accessibilityLiveRegion={tone === 'error' ? 'polite' : undefined} style={[styles.copy, styles[tone]]}>{children}</Text>;
}
export function Button({ label, onPress, disabled, secondary, selected }: {
  label: string; onPress: () => void; disabled?: boolean; secondary?: boolean; selected?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled, selected }}
    onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.button, secondary && !selected && styles.secondary, (pressed || disabled) && styles.faded]}>
    <Text style={[styles.buttonText, secondary && !selected && styles.secondaryText]}>{label}</Text>
  </Pressable>;
}
export function Input({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={styles.field}>
    <Copy>{label}</Copy>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} {...props} style={[styles.input, props.style]} />
  </View>;
}
export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}
export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}
export function Loading() {
  return <ActivityIndicator accessibilityLabel="جاري التحميل" color={colors.accent} />;
}
const styles = StyleSheet.create({
  copy: { textAlign: 'right', writingDirection: 'rtl', color: colors.ink },
  body: { fontSize: 16, lineHeight: 26 },
  title: { fontSize: 32, lineHeight: 47, fontWeight: '800' },
  heading: { fontSize: 21, lineHeight: 32, fontWeight: '700' },
  brand: { color: colors.accent, fontSize: 18, fontWeight: '800' },
  muted: { color: colors.muted, fontSize: 15, lineHeight: 23 },
  error: { color: colors.danger, fontSize: 15, lineHeight: 23 },
  button: { justifyContent: 'center', minHeight: 46, backgroundColor: colors.accent, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12 },
  secondary: { backgroundColor: colors.light },
  faded: { opacity: 0.55 },
  buttonText: { fontWeight: '700', fontSize: 15, color: colors.white, textAlign: 'center', writingDirection: 'rtl' },
  secondaryText: { color: colors.accent },
  card: { borderColor: colors.border, borderWidth: 1, borderRadius: 18, padding: 17, gap: 8, backgroundColor: colors.white },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  field: { gap: 4, alignSelf: 'stretch' },
  input: { backgroundColor: colors.white, color: colors.ink, borderWidth: 1, borderColor: colors.border, borderRadius: 12, minHeight: 48, paddingHorizontal: 14, fontSize: 16, textAlign: 'right', writingDirection: 'ltr' },
});

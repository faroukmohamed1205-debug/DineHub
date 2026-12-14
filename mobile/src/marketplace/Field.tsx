import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useI18n } from '../i18n';
import { useMarketplace } from './provider';

/**
 * The marketplace's text field: same touch height, border and type scale as the
 * rest of the design system, with the language's own alignment and font.
 */
export function Field({
  value,
  onChangeText,
  label,
  placeholder,
  keyboardType,
  autoCapitalize,
}: {
  value: string;
  onChangeText: (next: string) => void;
  label?: string;
  placeholder?: string;
  keyboardType?: 'default' | 'number-pad';
  autoCapitalize?: 'none' | 'sentences';
}) {
  const { app } = useMarketplace();
  const { fontFamily, textAlign } = useI18n();
  return (
    <View style={{ gap: app.spacing.xs, flexGrow: 1, minWidth: 140 }}>
      {label ? (
        <Text style={[app.type.label, { color: app.colors.textMuted, fontFamily, textAlign: textAlign.textAlign }]}>
          {label}
        </Text>
      ) : null}
      <View
        style={{
          minHeight: app.touchTarget,
          backgroundColor: app.colors.surface,
          borderRadius: app.radius.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: app.colors.border,
          paddingHorizontal: app.spacing.md,
          justifyContent: 'center',
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={app.colors.textMuted}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          accessibilityLabel={label ?? placeholder}
          style={[app.type.body, textAlign, { color: app.colors.text, fontFamily, paddingVertical: app.spacing.sm }]}
        />
      </View>
    </View>
  );
}

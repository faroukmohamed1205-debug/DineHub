import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import {
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  EmptyState,
  ErrorState,
  LoadingState,
  OfflineState,
  PriceRange,
  RatingPill,
  Row,
  SearchBar,
  SectionHeader,
  type BadgeTone,
} from '../components/primitives';
import { useI18n } from '../i18n';
import { useMarketplace } from './provider';

/**
 * Thin wrappers over components/primitives that read the marketplace theme from
 * context, so no screen has to pass a theme down by hand and no screen hardcodes
 * a colour, radius or spacing value.
 */

export type TextTone = 'display' | 'title' | 'heading' | 'body' | 'label' | 'caption';

export function T({
  children,
  tone = 'body',
  muted,
  color,
  centered,
  numberOfLines,
  style,
}: {
  children: ReactNode;
  tone?: TextTone;
  muted?: boolean;
  color?: string;
  centered?: boolean;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}) {
  const { app } = useMarketplace();
  const { fontFamily, textAlign } = useI18n();
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        app.type[tone],
        {
          color: color ?? (muted ? app.colors.textMuted : app.colors.text),
          fontFamily,
          textAlign: centered ? 'center' : textAlign.textAlign,
          writingDirection: textAlign.writingDirection,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function MRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { app } = useMarketplace();
  return <Row theme={app} style={style}>{children}</Row>;
}

export function MCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { app } = useMarketplace();
  return <Card theme={app} style={style}>{children}</Card>;
}

export function MButton({
  label,
  onPress,
  variant,
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { app } = useMarketplace();
  return <Button theme={app} label={label} onPress={onPress} variant={variant} disabled={disabled} style={style} />;
}

export function MChip({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const { app } = useMarketplace();
  return <Chip theme={app} label={label} selected={selected} onPress={onPress} />;
}

export function MBadge({ label, tone }: { label: string; tone?: BadgeTone }) {
  const { app } = useMarketplace();
  return <Badge theme={app} label={label} tone={tone} />;
}

export function MSection({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { app } = useMarketplace();
  return <SectionHeader theme={app} title={title} action={action} onAction={onAction} />;
}

export function MRating({ rating, reviews }: { rating: number | null; reviews?: number }) {
  const { app } = useMarketplace();
  return <RatingPill theme={app} rating={rating} reviews={reviews} />;
}

export function MPriceRange({ level }: { level: 1 | 2 | 3 | 4 | null }) {
  const { app } = useMarketplace();
  return <PriceRange theme={app} level={level} />;
}

export function MSearchBar({
  value,
  onChangeText,
  placeholder,
  onSubmit,
}: {
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  onSubmit?: () => void;
}) {
  const { app } = useMarketplace();
  return <SearchBar theme={app} value={value} onChangeText={onChangeText} placeholder={placeholder} onSubmit={onSubmit} />;
}

export function MDivider() {
  const { app } = useMarketplace();
  return <Divider theme={app} />;
}

/** The state primitives are flex:1, so they need a real height in a scroller. */
function Panel({ children }: { children: ReactNode }) {
  return <View style={{ minHeight: 220, justifyContent: 'center' }}>{children}</View>;
}

export function MLoading({ label }: { label?: string }) {
  const { app } = useMarketplace();
  return <Panel><LoadingState theme={app} label={label} /></Panel>;
}

export function MEmpty({
  title,
  body,
  action,
  onAction,
}: {
  title?: string;
  body?: string;
  action?: string;
  onAction?: () => void;
}) {
  const { app } = useMarketplace();
  return <Panel><EmptyState theme={app} title={title} body={body} action={action} onAction={onAction} /></Panel>;
}

export function MError({ title, body, onRetry }: { title?: string; body?: string; onRetry?: () => void }) {
  const { app } = useMarketplace();
  return <Panel><ErrorState theme={app} title={title} body={body} onRetry={onRetry} /></Panel>;
}

export function MOffline({ onRetry }: { onRetry?: () => void }) {
  const { app } = useMarketplace();
  return <Panel><OfflineState theme={app} onRetry={onRetry} /></Panel>;
}

export const hairline = StyleSheet.hairlineWidth;

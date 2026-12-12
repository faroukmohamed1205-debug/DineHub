import { View } from 'react-native';
import type { Session } from '../../api';
import type { ThemePreference } from '../../design';
import { useCopy } from '../copy';
import { enabled } from '../flags';
import { MBadge, MButton, MCard, MChip, MRow, T } from '../kit';
import type { MarketplaceNav } from '../nav';
import { useMarketplace } from '../provider';

const THEMES: { value: ThemePreference; labelKey: string }[] = [
  { value: 'auto', labelKey: 'profile.themeAuto' },
  { value: 'light', labelKey: 'profile.themeLight' },
  { value: 'dark', labelKey: 'profile.themeDark' },
];

/**
 * Profile.
 *
 * The session carries a phone number and nothing else, so the customer block
 * shows the phone and never invents a name, email or address. Notification
 * preferences and privacy settings have no endpoint; both are gated by their
 * flag and appear as an explicit "not available yet" row rather than a switch
 * that does nothing.
 *
 * Light / Dark / Auto lives here, with Auto as the default: it is the same
 * preference the theme provider has always stored, now with a way back to auto.
 */
export function ProfileScreen({ session, nav }: { session?: Session; nav: MarketplaceNav }) {
  const { app, ready, modePreference, setModePreference, language, setLanguage } = useMarketplace();
  const { t } = useCopy();
  const phone = session && session.principal.type === 'customer' ? session.principal.phone : undefined;

  return (
    <View style={{ gap: app.spacing.lg }}>
      <T tone="title">{t('nav.profile')}</T>

      <MCard>
        <T tone="heading">{t('profile.customer')}</T>
        {phone ? (
          <>
            <T tone="caption" muted>{t('profile.phone')}</T>
            <T>{'\u2066' + phone + '\u2069'}</T>
          </>
        ) : (
          <>
            <T tone="caption" muted>{t('profile.signedOut')}</T>
            <T tone="caption" muted>{t('profile.signInPrompt')}</T>
            <MButton label={t('common.signIn')} onPress={nav.openLogin} />
          </>
        )}
      </MCard>

      <MCard>
        <T tone="heading">{t('profile.appearance')}</T>

        <T tone="label">{t('profile.theme')}</T>
        <MRow style={{ flexWrap: 'wrap' }}>
          {THEMES.map(theme => (
            <MChip
              key={theme.value}
              label={t(theme.labelKey)}
              selected={modePreference === theme.value}
              onPress={ready ? () => setModePreference(theme.value) : undefined}
            />
          ))}
        </MRow>

        <T tone="label">{t('profile.language')}</T>
        <MRow style={{ flexWrap: 'wrap' }}>
          <MChip
            label="العربية"
            selected={language === 'ar'}
            onPress={ready ? () => setLanguage('ar') : undefined}
          />
          <MChip
            label="English"
            selected={language === 'en'}
            onPress={ready ? () => setLanguage('en') : undefined}
          />
        </MRow>
      </MCard>

      <MCard>
        <T tone="heading">{t('profile.history')}</T>
        <MButton label={t('bookings.all')} variant="secondary" onPress={nav.openBookings} />
        <MButton label={t('profile.storefront')} variant="secondary" onPress={nav.openStorefront} />
      </MCard>

      <MCard>
        <T tone="heading">{t('profile.notifications')}</T>
        {enabled('notificationPreferences') ? null : (
          <>
            <MBadge label={t('common.notAvailable')} />
            <T tone="caption" muted>{t('profile.soonBody')}</T>
          </>
        )}
      </MCard>

      <MCard>
        <T tone="heading">{t('profile.privacy')}</T>
        {enabled('privacySettings') ? null : (
          <>
            <MBadge label={t('common.notAvailable')} />
            <T tone="caption" muted>{t('profile.soonBody')}</T>
          </>
        )}
      </MCard>

      {session ? (
        <MButton label={t('profile.logout')} variant="secondary" onPress={nav.signOut} />
      ) : null}
    </View>
  );
}

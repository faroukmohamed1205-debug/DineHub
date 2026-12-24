import { EmailMember, useMember } from '../../EmailMember';
import { View } from 'react-native';
import type { Session } from '../../api';
import type { ThemePreference } from '../../design';
import { useCapabilities } from '../capabilities';
import { useCopy } from '../copy';
import { enabled, pending } from '../flags';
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
 * When the account routes are served, the customer block is GET /v1/me: the
 * name the customer set, the immutable phone and the locale. When they are not,
 * it falls back to the phone the session carries and says so, and the account
 * card prints the honest "not enabled" state instead of an empty form. Nothing
 * here invents an email, an address or a name.
 *
 * Notification preferences and privacy settings have no route in the contract;
 * both stay gated and appear as an explicit "not available yet" row rather than
 * a switch that does nothing.
 *
 * Light / Dark / Auto lives here, with Auto as the default: it is the same
 * preference the theme provider has always stored, now with a way back to auto.
 */
export function ProfileScreen({ session, nav }: { session?: Session; nav: MarketplaceNav }) {
  const { app, ready, modePreference, setModePreference, language, setLanguage } = useMarketplace();
  const { t } = useCopy();
  const { account, features, checking } = useCapabilities();
  const { member } = useMember();
  const sessionPhone = session && session.principal.type === 'customer' ? session.principal.phone : undefined;
  const phone = account?.phone ?? sessionPhone;

  return (
    <View style={{ gap: app.spacing.lg }}>
      <T tone="title">{t('nav.profile')}</T>

      {member && <EmailMember phoneToken={session?.sessionToken} signOutPhone={session ? nav.signOut : undefined} />}
      {member && !session && <MButton label={language === "ar" ? "تأكيد رقم الموبايل" : "Verify phone"} onPress={nav.openLogin} />}
      <MCard>
        <T tone="heading">{t('profile.customer')}</T>
        {checking ? <T tone="caption" muted>{t('state.checkingBody')}</T> : null}
        {account?.name ? (
          <>
            <T tone="caption" muted>{t('profile.name')}</T>
            <T>{account.name}</T>
          </>
        ) : null}
        {phone ? (
          <>
            <T tone="caption" muted>{t('profile.phone')}</T>
            <T>{'\u2066' + phone + '\u2069'}</T>
          </>
        ) : !checking && !member ? (
          <>
            <T tone="caption" muted>{t('profile.signedOut')}</T>
            <T tone="caption" muted>{t('profile.signInPrompt')}</T>
            <MButton label={t('common.signIn')} onPress={nav.openLogin} />
          </>
        ) : null}
        {!checking && !enabled(features, 'profile') ? (
          <>
            <MBadge label={t('profile.unavailableTitle')} />
            <T tone="caption" muted>{t('profile.unavailableBody')}</T>
          </>
        ) : null}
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
        {pending(features, 'notificationPreferences') ? (
          <T tone="caption" muted>{t('state.checkingBody')}</T>
        ) : enabled(features, 'notificationPreferences') ? null : (
          <>
            <MBadge label={t('common.notAvailable')} />
            <T tone="caption" muted>{t('profile.soonBody')}</T>
          </>
        )}
      </MCard>

      <MCard>
        <T tone="heading">{t('profile.privacy')}</T>
        {pending(features, 'privacySettings') ? (
          <T tone="caption" muted>{t('state.checkingBody')}</T>
        ) : enabled(features, 'privacySettings') ? null : (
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

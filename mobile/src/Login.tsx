import { EmailMember, useMember } from './EmailMember';
import { useGuestCopy } from './guestCopy';
import { AuthRequest, exchangeCodeAsync, makeRedirectUri, Prompt } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { ApiError, demo, digits, message, request, Session } from './api';
import { Button, Card, Copy, Input } from './ui';

WebBrowser.maybeCompleteAuthSession();
const clientId = process.env.EXPO_PUBLIC_OIDC_CLIENT_ID?.trim();
const authorizationEndpoint = process.env.EXPO_PUBLIC_OIDC_AUTHORIZATION_URL?.trim();
const tokenEndpoint = process.env.EXPO_PUBLIC_OIDC_TOKEN_URL?.trim();

export function Login({ onLogin, onBrowse, onMember, booking }: { booking?: boolean; onMember?: () => void; onLogin: (session: Session) => Promise<void>; onBrowse?: () => void }) {
  const { en, t } = useGuestCopy();
  const { member } = useMember();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function verify() {
    if (lock.current) return;
    setError(undefined);
    lock.current = true;
    setBusy(true);
    try {
      if (demo) {
        const session = await request<Session>('/v1/dev/sessions', { method: 'POST', body: { role: 'customer' } });
        if (session.principal.type !== 'customer') throw new ApiError('FORBIDDEN');
        await onLogin(session);
        return;
      }
      const raw = digits(phone).replace(/[\s()-]/g, '');
      const normalized = /^01[0125]\d{8}$/.test(raw) ? '+20' + raw.slice(1) : raw;
      if (!/^\+201[0125]\d{8}$/.test(normalized)) {
        setError('اكتب رقم موبايل مصري صحيح.');
        return;
      }
      if (!clientId || !authorizationEndpoint?.startsWith('https://') || !tokenEndpoint?.startsWith('https://')) {
        setError('خدمة التحقق من الموبايل لسه مش متظبطة.');
        return;
      }
      const redirectUri = makeRedirectUri({ scheme: 'dinehub', path: 'auth' });
      const endpoints = { authorizationEndpoint, tokenEndpoint };
      const auth = new AuthRequest({
        clientId, redirectUri, scopes: ['openid', 'phone'], usePKCE: true,
        prompt: Prompt.Login, extraParams: { login_hint: normalized, ui_locales: en ? 'en' : 'ar-EG ar' },
      });
      const result = await auth.promptAsync(endpoints);
      if (result.type === 'cancel' || result.type === 'dismiss') return;
      if (result.type !== 'success' || !result.params.code || !auth.codeVerifier) {
        throw new ApiError('OTP', 'التحقق مكملش. جرّب تاني.');
      }
      const proof = await exchangeCodeAsync({
        clientId, redirectUri, code: result.params.code, extraParams: { code_verifier: auth.codeVerifier },
      }, endpoints);
      if (!proof.idToken) throw new ApiError('OTP', 'خدمة التحقق مرجّعتش بيانات الدخول.');
      const session = await request<Session>('/v1/sessions', { method: 'POST', body: { identityToken: proof.idToken } });
      if (session.principal.type !== 'customer') throw new ApiError('FORBIDDEN');
      await onLogin(session);
    } catch (cause) {
      setError(message(cause));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <>
    <EmailMember done={onMember} />
    {(!demo || (booking && !member)) && <>
    <Copy tone="title">{t('احجز ترابيزتك')}</Copy>
    {!demo && <Copy tone="muted">{t('ادخل رقم موبايلك، وكمّل التحقق بالكود اللي هيوصلك في رسالة.')}</Copy>}
    <Card>
      <Copy tone="heading">{t('تسجيل الدخول')}</Copy>
      {!demo && <Input label={t('رقم الموبايل')} value={phone} onChangeText={setPhone} placeholder={t('٠١٠١٢٣٤٥٦٧٨')} keyboardType="phone-pad" autoComplete="tel" editable={!busy} />}
      {error && <Copy tone="error">{t(error)}</Copy>}
      <Button label={busy ? t('جاري التحقق…') : demo ? t('ادخل بحساب العرض المحلي') : t('كمّل للتحقق')} onPress={verify} disabled={busy} />
    </Card></>}
    {onBrowse && <Button label={t('شوف المطاعم')} onPress={onBrowse} disabled={busy} secondary />}
  </>;
}

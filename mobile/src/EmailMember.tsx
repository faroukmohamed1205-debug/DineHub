import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { digits, request, ApiError } from './api';
import { useGuestCopy } from './guestCopy';
import { Button, Card, Copy, Input } from './ui';

type Member = { email: string; ticket: string; expiresIn: number };
const Context = createContext<{member?: Member; set: (value?: Member) => void}>({ set: () => {} });
export const useMember = () => useContext(Context);

export function EmailProvider({ children }: {children: ReactNode}) {
  const [member, set] = useState<Member>();
  useEffect(() => {
    if (!member) return;
    const timer = setTimeout(() => set(undefined), member.expiresIn * 1000);
    return () => clearTimeout(timer);
  }, [member]);
  return <Context.Provider value={{member, set}}>{children}</Context.Provider>;
}

export function EmailMember({ done, phoneToken, signOutPhone }: {phoneToken?: string; signOutPhone?: () => void; done?: () => void}) {
  const { member, set } = useMember();
  const { en } = useGuestCopy();
  const [verified, verify] = useState(false);
  const [linked, link] = useState(false);
  const [recover, mode] = useState(false);
  const [sent, send] = useState(false);
  const [code, enter] = useState('');
  const [notice, note] = useState('');
  const [joined, date] = useState('');
  useEffect(() => {
    if (!member) return;
    const controller = new AbortController();
    void request<{createdAt: string; emailVerified: boolean; phoneVerified: boolean}>('/v1/member/profile', {method:'POST', body:{ticket: member.ticket}, signal:controller.signal})
      .then(result => { if (!controller.signal.aborted) { date(result.createdAt); verify(result.emailVerified); link(result.phoneVerified); } })
      .catch(error => { if (!controller.signal.aborted && error instanceof ApiError && error.code === 'UNAUTHENTICATED') set(undefined); });
    return () => controller.abort();
  }, [member, set]);
  const [signup, toggle] = useState(false);
  const [email, address] = useState('');
  const [password, change] = useState('');
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const title = signup ? (en ? 'Create account' : 'إنشاء حساب') : (en ? 'Sign in' : 'تسجيل الدخول');
  async function submit() {
    if (busy) return;
    lock(true);
    fail('');
    try {
      if (recover) {
        const target = member?.email ?? email.trim();
        if (!sent) {
          await request('/v1/member/code', {method:'POST', body:{email:target}});
          send(true);
          change('');
          note(en ? 'If registered, check your inbox. Code expires in 10 minutes.' : 'لو البريد مسجل، راجع رسائلك. الكود صالح ١٠ دقايق.');
        } else {
          await request('/v1/member/verify-code', {method:'POST', body:{email:target,code:digits(code),password}});
          set(undefined); mode(false); send(false); toggle(false); change(''); enter(''); address(target);
          note(en ? 'Email verified. Sign in again.' : 'تم تأكيد البريد. سجّل دخول من جديد.');
        }
        return;
      }
      if (member) {
        await request('/v1/member/logout', {method:'POST', body:{ticket: member.ticket}});
        set(undefined);
        signOutPhone?.();
        return;
      }
      const result = await request<Member>('/v1/member/' + (signup ? 'signup' : 'signin'),
        {method:'POST', body:{email:email.trim(),password}});
      change(''); note(''); verify(false); link(false); date('');
      set(result);
      done?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SERVICE_UNAVAILABLE') {
        fail(en ? 'Email service unavailable.' : 'خدمة الإيميل مش متاحة حاليًا.'); return;
      }
      fail(err instanceof ApiError && err.code === 'UNAUTHENTICATED'
        ? (en ? 'Check your details or try signing in.' : 'راجع بياناتك أو جرّب تسجيل الدخول.')
        : (en ? 'Check your connection and try again.' : 'راجع الاتصال وحاول تاني.'));
    } finally { lock(false); }
  }
  return <Card>
    <Copy tone="heading">{member ? member.email : title}</Copy>
    {notice ? <Copy>{notice}</Copy> : null}
    {recover ? <>
      {!member && <Input label={en ? 'Email' : 'البريد الإلكتروني'} value={email} onChangeText={address} editable={!sent && !busy} autoCapitalize="none" />}
      {sent && <>
        <Input label={en ? '8-digit code' : 'كود من ٨ أرقام'} keyboardType="number-pad" value={code} onChangeText={enter} maxLength={8} />
        <Input label={en ? 'New password (12–128 characters)' : 'كلمة مرور جديدة (١٢–١٢٨ حرف)'} secureTextEntry value={password} onChangeText={change} />
      </>}
      <Button label={sent ? (en ? 'Verify and set password' : 'تأكيد وتعيين كلمة المرور') : (en ? 'Send code' : 'ابعت الكود')}
        disabled={busy || (sent && (code.length !== 8 || password.length < 12 || password.length > 128))} onPress={submit} />
      <Button secondary disabled={busy} label={en ? 'Back' : 'رجوع'} onPress={() => { mode(false); send(false); note(''); enter(''); change(''); fail(''); }} />
    </> : member ? <>
      {joined ? <Copy>{(en ? 'Member since ' : 'عضو من ') + new Date(joined).toLocaleDateString(en ? 'en-GB' : 'ar-EG')}</Copy> : null}
      {!verified ? <Button label={en ? 'Verify email' : 'تأكيد البريد الإلكتروني'} onPress={() => { mode(true); fail(''); }} /> :
        linked ? <Copy>{en ? 'Phone linked. Verify your phone to access bookings and favorites.' : 'الموبايل مربوط. أكّد رقمك للوصول للحجوزات والمفضلة.'}</Copy> :
        phoneToken ? <Button disabled={busy} label={en ? 'Link verified phone' : 'ربط الموبايل المؤكد بالحساب'} onPress={async () => {
          lock(true); fail('');
          try { await request('/v1/member/link', {method:'POST',token:phoneToken,body:{ticket:member.ticket}}); link(true); }
          catch { fail(en ? 'Cannot link. Check phone verification and account.' : 'تعذر الربط. راجع تأكيد الموبايل والحساب.'); }
          finally { lock(false); }
        }} /> : <Copy>{en ? 'Verify your phone before linking.' : 'أكّد رقم الموبايل قبل الربط.'}</Copy>}
      <Button secondary disabled={busy} label={en ? 'Sign out' : 'تسجيل الخروج'} onPress={submit} />
    </> : <>
      <Input label={en ? 'Email' : 'البريد الإلكتروني'} value={email} onChangeText={address}
        keyboardType="email-address" autoCapitalize="none" autoComplete="email" editable={!busy} />
      <Input label={en ? 'Password (12–128 characters)' : 'كلمة المرور (١٢ إلى ١٢٨ حرف)'} value={password}
        onChangeText={change} secureTextEntry autoComplete={signup ? 'new-password' : 'current-password'} editable={!busy} />
      <Button label={busy ? '…' : title} onPress={submit}
        disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) || password.length < 12 || password.length > 128 || !password.trim()} />
      <Button secondary disabled={busy} label={en ? 'Forgot password?' : 'نسيت كلمة المرور؟'} onPress={() => { mode(true); note(''); fail(''); }} />
      <Button secondary disabled={busy} label={signup ? (en ? 'Already registered? Sign in' : 'عندك حساب؟ سجّل دخول') : (en ? 'Create account' : 'إنشاء حساب جديد')}
        onPress={() => { toggle(!signup); fail(''); change(''); }} />
    </>}
    {error ? <Copy tone="error">{error}</Copy> : null}
  </Card>;
}

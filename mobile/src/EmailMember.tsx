import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { request, ApiError } from './api';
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

export function EmailMember({ done }: {done?: () => void}) {
  const { member, set } = useMember();
  const { en } = useGuestCopy();
  const [joined, date] = useState('');
  useEffect(() => {
    if (!member) return;
    const controller = new AbortController();
    void request<{createdAt: string}>('/v1/member/profile', {method:'POST', body:{ticket: member.ticket}, signal:controller.signal})
      .then(result => { if (!controller.signal.aborted) date(result.createdAt); })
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
      if (member) {
        await request('/v1/member/logout', {method:'POST', body:{ticket: member.ticket}});
        set(undefined);
        return;
      }
      const result = await request<Member>('/v1/member/' + (signup ? 'signup' : 'signin'),
        {method:'POST', body:{email:email.trim(),password}});
      change('');
      set(result);
      done?.();
    } catch (err) {
      fail(err instanceof ApiError && err.code === 'UNAUTHENTICATED'
        ? (en ? 'Check your details or try signing in.' : 'راجع بياناتك أو جرّب تسجيل الدخول.')
        : (en ? 'Check your connection and try again.' : 'راجع الاتصال وحاول تاني.'));
    } finally { lock(false); }
  }
  return <Card>
    <Copy tone="heading">{member ? member.email : title}</Copy>
    {member ? <>
      {joined ? <Copy>{(en ? 'Member since ' : 'عضو من ') + new Date(joined).toLocaleDateString(en ? 'en-GB' : 'ar-EG')}</Copy> : null}
      <Copy>{en ? 'Email account. Booking requires phone verification.' : 'حساب بالبريد الإلكتروني. الحجز محتاج تأكيد الموبايل.'}</Copy>
      <Button secondary disabled={busy} label={en ? 'Sign out' : 'تسجيل الخروج'} onPress={submit} />
    </> : <>
      <Input label={en ? 'Email' : 'البريد الإلكتروني'} value={email} onChangeText={address}
        keyboardType="email-address" autoCapitalize="none" autoComplete="email" editable={!busy} />
      <Input label={en ? 'Password (12–128 characters)' : 'كلمة المرور (١٢ إلى ١٢٨ حرف)'} value={password}
        onChangeText={change} secureTextEntry autoComplete={signup ? 'new-password' : 'current-password'} editable={!busy} />
      <Button label={busy ? '…' : title} onPress={submit}
        disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) || password.length < 12 || password.length > 128 || !password.trim()} />
      <Button secondary disabled={busy} label={signup ? (en ? 'Already registered? Sign in' : 'عندك حساب؟ سجّل دخول') : (en ? 'Create account' : 'إنشاء حساب جديد')}
        onPress={() => { toggle(!signup); fail(''); change(''); }} />
    </>}
    {error ? <Copy tone="error">{error}</Copy> : null}
  </Card>;
}

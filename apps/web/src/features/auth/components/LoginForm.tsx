'use client';
import { LockKeyhole, Mail } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api/client';
import { safeNextPath } from '@/lib/safeNextPath';
import { login } from '../authApi';
import {
  AuthHeading,
  Field,
  FormAlert,
  ShowPasswordToggle,
  SubmitButton,
  errorsByField,
  usePasswordVisibility,
} from './formParts';

const NOTICES: Record<string, string> = {
  registered: 'Your account has been created. Please sign in.',
  reset: 'Your password has been changed. Please sign in with your new password.',
};

/**
 * UC-02. The gateway's messages are shown as-is: they are the UC-02 wording ("Invalid email or
 * password", the deactivated-account and inactive-workspace messages, "try again later").
 */
export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const visibility = usePasswordVisibility();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const notice =
    params.get('registered') === '1'
      ? NOTICES.registered
      : params.get('reset') === '1'
        ? NOTICES.reset
        : null;
  const fieldErrors = error?.code === 'VALIDATION_ERROR' ? errorsByField(error.details) : {};

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login({ email, password });
      // SRS §3.7: every new login shows the disclaimer before the dashboard.
      const next = safeNextPath(params.get('next'));
      router.replace(`/disclaimer?next=${encodeURIComponent(next)}`);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(0, 'INTERNAL_ERROR', 'Try again later.'),
      );
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-md">
      <AuthHeading
        eyebrow="Secure workspace"
        title="Welcome back"
        subtitle="Sign in to continue reviewing matters and legal documents."
      />
      <form onSubmit={submit} className="mt-8 space-y-4" noValidate>
        {notice && <FormAlert tone="success">{notice}</FormAlert>}
        <Field
          label="Email address"
          icon={<Mail size={16} />}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@firm.com"
          errors={fieldErrors.email}
        />
        <Field
          label="Password"
          icon={<LockKeyhole size={16} />}
          type={visibility.type}
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          errors={fieldErrors.password}
          trailing={<ShowPasswordToggle shown={visibility.shown} onToggle={visibility.toggle} />}
        />
        {error && error.code !== 'VALIDATION_ERROR' && (
          <FormAlert tone="error">{error.message}</FormAlert>
        )}
        <div className="flex justify-end text-xs">
          <Link href="/forgot-password" className="font-semibold text-[#123a5a]">
            Forgot password?
          </Link>
        </div>
        <SubmitButton busy={busy} busyLabel="Signing in…" label="Sign in" />
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">
        New to CounselFlow?{' '}
        <Link className="font-semibold text-[#123a5a]" href="/register">
          Create account
        </Link>
      </p>
    </div>
  );
}

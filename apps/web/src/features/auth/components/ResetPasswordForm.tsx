'use client';
import { LockKeyhole } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api/client';
import { resetPassword } from '../authApi';
import {
  AuthHeading,
  Field,
  FormAlert,
  PasswordStrength,
  ShowPasswordToggle,
  SubmitButton,
  errorsByField,
  usePasswordVisibility,
} from './formParts';

const INVALID_LINK = 'This reset link is invalid or has expired.';
const MISMATCH = 'The two passwords do not match.';

/** Reads `#token=…` and removes it from the address bar so it does not stay in history. */
export function takeTokenFromFragment(): string | null {
  if (typeof window === 'undefined') return null;
  const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
  if (window.location.hash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
  return token;
}

/** UC-04 steps 6–10: the token travels in the link's #fragment (ADR-007 decision 13). */
export function ResetPasswordForm() {
  const router = useRouter();
  const visibility = usePasswordVisibility();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [mismatch, setMismatch] = useState(false);

  useEffect(() => {
    setToken(takeTokenFromFragment());
  }, []);

  const fieldErrors = error?.code === 'VALIDATION_ERROR' ? errorsByField(error.details) : {};
  const serverPasswordRules =
    error?.details.filter((d) => d.field === 'password').map((d) => d.rule) ?? [];
  const linkInvalid = token === null || error?.code === 'TOKEN_INVALID';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (password !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setBusy(true);
    setError(null);
    try {
      await resetPassword({ token, password });
      router.push('/login?reset=1');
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
        eyebrow="Account recovery"
        title="Choose a new password"
        subtitle="After saving, you will be signed out everywhere and can sign in with the new password."
      />
      {linkInvalid ? (
        <div className="mt-8 space-y-4">
          <FormAlert tone="error">{INVALID_LINK}</FormAlert>
          <Link href="/forgot-password" className="cf-btn-primary w-full !py-3">
            Request a new link
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-8 space-y-4" noValidate>
          <Field
            label="New password"
            icon={<LockKeyhole size={16} />}
            type={visibility.type}
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            errors={fieldErrors.password}
            trailing={<ShowPasswordToggle shown={visibility.shown} onToggle={visibility.toggle} />}
          />
          <PasswordStrength password={password} email="" serverRules={serverPasswordRules} />
          <Field
            label="Confirm new password"
            icon={<LockKeyhole size={16} />}
            type={visibility.type}
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            errors={mismatch ? [MISMATCH] : []}
          />
          {error && error.code !== 'VALIDATION_ERROR' && (
            <FormAlert tone="error">{error.message}</FormAlert>
          )}
          <SubmitButton busy={busy} busyLabel="Saving…" label="Save new password" />
        </form>
      )}
    </div>
  );
}

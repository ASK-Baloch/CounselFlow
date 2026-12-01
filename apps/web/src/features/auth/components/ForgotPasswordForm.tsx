'use client';
import { FORGOT_PASSWORD_MESSAGE } from '@counselflow/shared';
import { Mail } from 'lucide-react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api/client';
import { requestPasswordReset } from '../authApi';
import { AuthHeading, Field, FormAlert, SubmitButton, errorsByField } from './formParts';

/** UC-04 steps 1–4: always the same reply, so the form never reveals whether an email exists. */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const fieldErrors = error?.code === 'VALIDATION_ERROR' ? errorsByField(error.details) : {};

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestPasswordReset({ email });
      setSent(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(0, 'INTERNAL_ERROR', 'Try again later.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-md">
      <AuthHeading
        eyebrow="Account recovery"
        title="Reset your password"
        subtitle="Enter your registered email address and we will send you a reset link."
      />
      <form onSubmit={submit} className="mt-8 space-y-4" noValidate>
        {sent && <FormAlert tone="success">{FORGOT_PASSWORD_MESSAGE}</FormAlert>}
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
        {error && error.code !== 'VALIDATION_ERROR' && (
          <FormAlert tone="error">{error.message}</FormAlert>
        )}
        <SubmitButton busy={busy} busyLabel="Sending…" label="Send reset link" />
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">
        <Link className="font-semibold text-[#123a5a]" href="/login">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}

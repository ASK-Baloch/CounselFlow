'use client';
import { Building2, LockKeyhole, Mail, User } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api/client';
import { register } from '../authApi';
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

/** UC-01 / SRS-03..05: full name, email, password, organization name. */
export function RegisterForm() {
  const router = useRouter();
  const visibility = usePasswordVisibility();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', firmName: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const fieldErrors = error?.code === 'VALIDATION_ERROR' ? errorsByField(error.details) : {};
  const serverPasswordRules =
    error?.details.filter((d) => d.field === 'password').map((d) => d.rule) ?? [];
  const update = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await register(form);
      // UC-01 step 7: no automatic login (C3); the login page shows the success message.
      router.push('/login?registered=1');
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
        title="Create your workspace"
        subtitle="Set up your account and your organization's isolated workspace."
      />
      <form onSubmit={submit} className="mt-8 space-y-4" noValidate>
        <Field
          label="Full name"
          icon={<User size={16} />}
          autoComplete="name"
          required
          value={form.fullName}
          onChange={update('fullName')}
          errors={fieldErrors.fullName}
        />
        <Field
          label="Email address"
          icon={<Mail size={16} />}
          type="email"
          autoComplete="email"
          required
          value={form.email}
          onChange={update('email')}
          placeholder="you@firm.com"
          errors={fieldErrors.email}
        />
        <Field
          label="Organization or law firm name"
          icon={<Building2 size={16} />}
          autoComplete="organization"
          required
          value={form.firmName}
          onChange={update('firmName')}
          errors={fieldErrors.firmName}
        />
        <Field
          label="Password"
          icon={<LockKeyhole size={16} />}
          type={visibility.type}
          autoComplete="new-password"
          required
          value={form.password}
          onChange={update('password')}
          errors={fieldErrors.password}
          trailing={<ShowPasswordToggle shown={visibility.shown} onToggle={visibility.toggle} />}
        />
        <PasswordStrength
          password={form.password}
          email={form.email}
          serverRules={serverPasswordRules}
        />
        {error?.code === 'EMAIL_TAKEN' && (
          <FormAlert tone="error">
            {error.message}{' '}
            <Link href="/login" className="font-semibold underline">
              Sign in instead
            </Link>
          </FormAlert>
        )}
        {error && error.code !== 'VALIDATION_ERROR' && error.code !== 'EMAIL_TAKEN' && (
          <FormAlert tone="error">{error.message}</FormAlert>
        )}
        <SubmitButton busy={busy} busyLabel="Creating workspace…" label="Create account" />
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">
        Already have an account?{' '}
        <Link className="font-semibold text-[#123a5a]" href="/login">
          Sign in
        </Link>
      </p>
    </div>
  );
}

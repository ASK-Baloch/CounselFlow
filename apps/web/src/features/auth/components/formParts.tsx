'use client';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPassword,
  type ErrorDetail,
  type PasswordRule,
} from '@counselflow/shared';
import { ArrowRight, Check, Eye, EyeOff, X } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';

export function AuthHeading({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
}) {
  return (
    <>
      <div className="mb-10 flex items-center gap-2 lg:hidden">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#0b1f33] text-xs font-bold text-white">
          CF
        </div>
        <div className="font-semibold text-xl text-[#0b1f33]">CounselFlow</div>
      </div>
      <div className="text-xs font-semibold uppercase tracking-[.18em] text-teal-700">
        {eyebrow}
      </div>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-slate-500">{subtitle}</p>
    </>
  );
}

export function FormAlert({ tone, children }: { tone: 'error' | 'success'; children: ReactNode }) {
  const styles = tone === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700';
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-xl px-3 py-2 text-xs font-medium ${styles}`}
    >
      {children}
    </div>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  icon: ReactNode;
  errors?: string[];
  trailing?: ReactNode;
}

/** A labelled input with inline field errors (SRS §4.1 inline validation). */
export function Field({ label, icon, errors = [], trailing, ...input }: FieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-slate-600">
        {label}
      </label>
      <div
        className={`mt-2 flex items-center gap-2 rounded-xl border px-3 ${errors.length ? 'border-rose-300' : ''}`}
      >
        <span className="text-slate-400">{icon}</span>
        <input
          id={id}
          aria-invalid={errors.length > 0}
          aria-describedby={errors.length ? errorId : undefined}
          className="w-full py-3 text-sm outline-none"
          {...input}
        />
        {trailing}
      </div>
      {errors.length > 0 && (
        <ul id={errorId} className="mt-1 space-y-0.5 text-xs text-rose-600">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ShowPasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="text-slate-400"
      aria-label={shown ? 'Hide password' : 'Show password'}
    >
      {shown ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  );
}

export function usePasswordVisibility() {
  const [shown, setShown] = useState(false);
  return { shown, type: shown ? 'text' : 'password', toggle: () => setShown((s) => !s) };
}

export function SubmitButton({
  busy,
  busyLabel,
  label,
}: {
  busy: boolean;
  busyLabel: string;
  label: string;
}) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="cf-btn-primary w-full !py-3 disabled:opacity-70"
    >
      {busy ? busyLabel : label}
      {!busy && <ArrowRight size={16} />}
    </button>
  );
}

/** Groups API error details by field name for inline display. */
export function errorsByField(details: ErrorDetail[]): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const d of details) (grouped[d.field] ??= []).push(d.message);
  return grouped;
}

const STRENGTH_LABELS = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'] as const;
// Length bands above the 15-character minimum (C11: length is what NIST rewards).
const FAIR_LENGTH = 15;
const GOOD_LENGTH = 20;
const STRONG_LENGTH = 28;

function strengthScore(password: string, failed: Set<PasswordRule>): number {
  if (password.length === 0) return 0;
  if (failed.size > 0) return 1;
  const length = Array.from(password).length;
  if (length >= STRONG_LENGTH) return 4;
  if (length >= GOOD_LENGTH) return 3;
  return length >= FAIR_LENGTH ? 2 : 1;
}

/**
 * SRS §4.1 password strength indicator and UC-01/UC-04 "specific unmet requirement": the
 * same rules the gateway enforces (C11), checked live. "Common password" can only be checked by
 * the server; when it reports it, `serverRules` shows it here too.
 */
export function PasswordStrength({
  password,
  email,
  serverRules = [],
}: {
  password: string;
  email: string;
  serverRules?: string[];
}) {
  const failed = new Set<PasswordRule>(checkPassword(password, email).map((v) => v.rule));
  for (const r of serverRules) failed.add(r as PasswordRule);
  const score = strengthScore(password, failed);
  const items: { rule: PasswordRule[]; text: string; show: boolean }[] = [
    { rule: ['too_short'], text: `At least ${PASSWORD_MIN_LENGTH} characters`, show: true },
    {
      rule: ['too_long', 'too_many_bytes'],
      text: `No more than ${PASSWORD_MAX_LENGTH} characters`,
      show: true,
    },
    { rule: ['contains_email'], text: 'Does not contain your email address', show: true },
    { rule: ['common'], text: 'Not a commonly used password', show: failed.has('common') },
  ];
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden="true">
          {[1, 2, 3, 4].map((step) => (
            <div
              key={step}
              className={`h-1.5 flex-1 rounded-full ${score >= step ? (score <= 1 ? 'bg-rose-400' : score === 2 ? 'bg-amber-400' : 'bg-emerald-500') : 'bg-slate-200'}`}
            />
          ))}
        </div>
        <span className="w-16 text-right text-[11px] font-semibold text-slate-500">
          Strength: {STRENGTH_LABELS[score]}
        </span>
      </div>
      <ul className="space-y-1 text-xs">
        {items
          .filter((i) => i.show)
          .map((i) => {
            const met = password.length > 0 && !i.rule.some((r) => failed.has(r));
            return (
              <li
                key={i.text}
                className={`flex items-center gap-1.5 ${met ? 'text-emerald-700' : 'text-slate-500'}`}
              >
                {met ? <Check size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />}
                <span>
                  {i.text}
                  <span className="sr-only">{met ? ' (met)' : ' (not met)'}</span>
                </span>
              </li>
            );
          })}
      </ul>
    </div>
  );
}

'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, User } from 'lucide-react';

// Seeded demo account. Authentication is simulated in this frontend build.
export const DEMO_CREDENTIALS = { email: 'demo@counselflow.app', password: 'CounselFlow@2026' };

export function AuthCard({ mode }: { mode: 'login' | 'register' }) {
  const r = useRouter();
  const [loading, setLoading] = useState(false);
  const [show, setShow] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const login = mode === 'login';
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (
      login &&
      (email.trim().toLowerCase() !== DEMO_CREDENTIALS.email ||
        password !== DEMO_CREDENTIALS.password)
    ) {
      setError('Invalid email or password. Use the demo account below.');
      return;
    }
    setLoading(true);
    setTimeout(() => r.push('/dashboard'), 500);
  };
  const fillDemo = () => {
    setEmail(DEMO_CREDENTIALS.email);
    setPassword(DEMO_CREDENTIALS.password);
    setError('');
  };
  return (
    <div className="w-full max-w-md">
      <div className="mb-10 flex items-center gap-2 lg:hidden">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#0b1f33] text-xs font-bold text-white">
          CF
        </div>
        <div className="font-semibold text-xl text-[#0b1f33]">CounselFlow</div>
      </div>
      <div className="text-xs font-semibold uppercase tracking-[.18em] text-teal-700">
        Secure workspace
      </div>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
        {login ? 'Welcome back' : 'Create your workspace'}
      </h2>
      <p className="mt-2 text-sm leading-6 text-slate-500">
        {login
          ? 'Sign in to continue reviewing matters and legal documents.'
          : 'Set up your account and start a grounded contract review.'}
      </p>
      <form onSubmit={submit} className="mt-8 space-y-4">
        {!login && (
          <label className="block text-xs font-semibold text-slate-600">
            Full name
            <div className="mt-2 flex items-center gap-2 rounded-xl border px-3">
              <User size={16} className="text-slate-400" />
              <input
                required
                className="w-full py-3 text-sm outline-none"
                placeholder="Zainab Khan"
              />
            </div>
          </label>
        )}
        <label className="block text-xs font-semibold text-slate-600">
          Email address
          <div className="mt-2 flex items-center gap-2 rounded-xl border px-3">
            <Mail size={16} className="text-slate-400" />
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full py-3 text-sm outline-none"
              placeholder="you@firm.com"
            />
          </div>
        </label>
        <label className="block text-xs font-semibold text-slate-600">
          Password
          <div className="mt-2 flex items-center gap-2 rounded-xl border px-3">
            <LockKeyhole size={16} className="text-slate-400" />
            <input
              required
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full py-3 text-sm outline-none"
              placeholder="••••••••"
            />
            <button type="button" onClick={() => setShow(!show)} className="text-slate-400">
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </label>
        {error && (
          <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </p>
        )}
        {login && (
          <div className="flex items-center justify-between text-xs">
            <label className="flex items-center gap-2 text-slate-500">
              <input type="checkbox" />
              Remember me
            </label>
            <button type="button" className="font-semibold text-[#123a5a]">
              Forgot password?
            </button>
          </div>
        )}
        <button className="cf-btn-primary w-full !py-3">
          {loading ? 'Opening workspace…' : login ? 'Sign in' : 'Create account'}
          {!loading && <ArrowRight size={16} />}
        </button>
      </form>
      <div className="my-6 flex items-center gap-3">
        <div className="h-px flex-1 bg-slate-200" />
        <span className="text-[10px] uppercase tracking-widest text-slate-400">Demo access</span>
        <div className="h-px flex-1 bg-slate-200" />
      </div>
      {login && (
        <div className="mb-6 rounded-xl border border-teal-100 bg-teal-50/60 px-4 py-3 text-xs text-slate-600">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1">
              <div>
                <span className="font-semibold text-slate-700">Email:</span>{' '}
                {DEMO_CREDENTIALS.email}
              </div>
              <div>
                <span className="font-semibold text-slate-700">Password:</span>{' '}
                {DEMO_CREDENTIALS.password}
              </div>
            </div>
            <button
              type="button"
              onClick={fillDemo}
              className="shrink-0 rounded-lg bg-white px-3 py-2 font-semibold text-teal-700 shadow-sm ring-1 ring-teal-100"
            >
              Use demo
            </button>
          </div>
        </div>
      )}
      <p className="text-center text-sm text-slate-500">
        {login ? 'New to CounselFlow? ' : 'Already have an account? '}
        <Link className="font-semibold text-[#123a5a]" href={login ? '/register' : '/login'}>
          {login ? 'Create account' : 'Sign in'}
        </Link>
      </p>
      <p className="mt-6 rounded-xl bg-slate-50 px-4 py-3 text-center text-[11px] leading-5 text-slate-400">
        Authentication is simulated in this frontend build. Sign in with the seeded demo account
        above.
      </p>
    </div>
  );
}

'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Scale } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api/client';
import { safeNextPath } from '@/lib/safeNextPath';
import { acceptDisclaimer } from '../authApi';
import { SESSION_QUERY_KEY, useSession } from '../useSession';
import { FormAlert } from './formParts';

// SRS §3.7: "CounselFlow is an analytical tool and does not constitute legal advice."
export const DISCLAIMER_TEXT =
  'CounselFlow is an analytical tool and does not constitute legal advice. Its summaries, risk findings and answers are generated from your documents to support, not replace, the judgement of a qualified legal professional.';

/** Shown once per login, before the dashboard (ADR-007 decision 22). */
export function DisclaimerPanel() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = safeNextPath(params.get('next'));

  // Already accepted in another tab of this login: go straight on.
  useEffect(() => {
    if (session.data?.session.disclaimerAccepted) router.replace(next);
  }, [session.data, next, router]);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await acceptDisclaimer();
      await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      router.replace(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Try again later.');
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-4">
      <section
        aria-labelledby="disclaimer-title"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm"
      >
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#0b1f33] text-white">
          <Scale size={20} />
        </div>
        <h1 id="disclaimer-title" className="mt-5 text-2xl font-semibold text-slate-950">
          Before you continue
        </h1>
        {session.data && (
          <p className="mt-1 text-sm text-slate-500">
            Signed in as {session.data.user.fullName} · {session.data.workspace.firmName}
          </p>
        )}
        <p className="mt-5 text-sm leading-6 text-slate-700">{DISCLAIMER_TEXT}</p>
        {error && (
          <div className="mt-4">
            <FormAlert tone="error">{error}</FormAlert>
          </div>
        )}
        <button
          type="button"
          onClick={() => void accept()}
          disabled={busy || !session.data}
          className="cf-btn-primary mt-6 w-full !py-3 disabled:opacity-70"
        >
          {busy ? 'Continuing…' : 'I understand, continue'}
        </button>
      </section>
    </main>
  );
}

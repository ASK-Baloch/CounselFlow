'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { onSessionEnded } from '@/lib/api/client';
import { clearLocalSession, onLogoutInAnotherTab } from '../endSession';
import { useSession } from '../useSession';

/**
 * Wraps every signed-in page. It loads /auth/me (restoring the access token from the refresh
 * cookie on a fresh page load), sends the user to /login when the login has ended (here or in
 * another tab), and to /disclaimer until the notice is accepted for this login (SRS §3.7).
 * It is a UX guard only: the gateway authorises every API call on its own.
 */
export function SessionGate({
  children,
  requireDisclaimer = true,
}: {
  children: ReactNode;
  /** False only on the disclaimer page itself. */
  requireDisclaimer?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const session = useSession();

  useEffect(() => {
    const toLogin = () => {
      void clearLocalSession().then(() => router.replace('/login'));
    };
    const stopEnded = onSessionEnded(toLogin);
    const stopOtherTab = onLogoutInAnotherTab(toLogin);
    return () => {
      stopEnded();
      stopOtherTab();
    };
  }, [router]);

  const accepted = session.data?.session.disclaimerAccepted;
  useEffect(() => {
    if (requireDisclaimer && accepted === false) {
      router.replace(`/disclaimer?next=${encodeURIComponent(pathname)}`);
    }
  }, [requireDisclaimer, accepted, pathname, router]);

  if (session.isError) {
    return (
      <div role="alert" className="p-8 text-sm text-slate-600">
        {session.error instanceof Error ? session.error.message : 'Try again later.'}
      </div>
    );
  }
  if (!session.data || (requireDisclaimer && !accepted)) {
    return (
      <div className="grid min-h-screen place-items-center text-sm text-slate-500" aria-busy="true">
        Loading your workspace…
      </div>
    );
  }
  return <>{children}</>;
}

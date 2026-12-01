import { Suspense } from 'react';
import { DisclaimerPanel } from '@/features/auth/components/DisclaimerPanel';
import { SessionGate } from '@/features/auth/components/SessionGate';

// SRS §3.7: shown after each login, before the dashboard (ADR-007 decision 22).
export default function Page() {
  return (
    <SessionGate requireDisclaimer={false}>
      <Suspense>
        <DisclaimerPanel />
      </Suspense>
    </SessionGate>
  );
}

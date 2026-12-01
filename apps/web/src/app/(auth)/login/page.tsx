import { Suspense } from 'react';
import { LoginForm } from '@/features/auth/components/LoginForm';

// useSearchParams (registered/reset notices, next=) needs a Suspense boundary in Next 15.
export default function Page() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

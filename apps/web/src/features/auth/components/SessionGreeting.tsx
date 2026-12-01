'use client';
import { useSession } from '../useSession';

/** UC-02 step 8: the dashboard greets the signed-in user by name. */
export function SessionGreeting() {
  const { data } = useSession();
  return <>{data ? `Welcome, ${data.user.fullName}` : 'Welcome'}</>;
}

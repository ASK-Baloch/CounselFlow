import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DisclaimerPanel } from '@/features/auth/components/DisclaimerPanel';
import { ForgotPasswordForm } from '@/features/auth/components/ForgotPasswordForm';
import { LOGOUT_CONFIRMATION, LogoutButton } from '@/features/auth/components/LogoutButton';
import { LoginForm } from '@/features/auth/components/LoginForm';
import { RegisterForm } from '@/features/auth/components/RegisterForm';
import { ResetPasswordForm } from '@/features/auth/components/ResetPasswordForm';
import { SessionGate } from '@/features/auth/components/SessionGate';
import { getAccessToken, setAccessToken } from '@/lib/api/session';
import { queryClient } from '@/lib/queryClient';

const router = { push: vi.fn(), replace: vi.fn() };
let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => searchParams,
  usePathname: () => '/dashboard',
}));

const clearLocalDocuments = vi.fn(() => Promise.resolve());
vi.mock('@/lib/localDocuments', () => ({ clearLocalDocuments: () => clearLocalDocuments() }));

// Fake test-only password; never a real credential.
const STRONG = 'violet-anchor-meadow-1987'; // gitleaks:allow

let fetchMock: ReturnType<typeof vi.fn>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function apiError(status: number, code: string, message: string, details?: unknown[]) {
  return json(status, { error: { code, message, ...(details ? { details } : {}) } });
}

const ME = {
  user: {
    id: 'u1',
    workspaceId: 'w1',
    fullName: 'Ahmed Khan',
    email: 'ahmed@khanco.example',
    role: 'admin',
    status: 'active',
    lastLoginAt: null,
    createdAt: '2026-12-01T09:00:00.000Z',
  },
  workspace: { id: 'w1', firmName: 'Khan & Co', subscriptionTier: 'free' },
};

function withQuery(ui: ReactNode) {
  return <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>;
}

function lastCall(): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls.at(-1) ?? [];
  return { url: String(call[0]), init: (call[1] ?? {}) as RequestInit };
}

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  searchParams = new URLSearchParams();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  queryClient.clear();
  setAccessToken(null);
  clearLocalDocuments.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RegisterForm (UC-01)', () => {
  async function fill(password = STRONG) {
    const user = userEvent.setup();
    render(<RegisterForm />);
    await user.type(screen.getByLabelText('Full name'), 'Ahmed Khan');
    await user.type(screen.getByLabelText('Email address'), 'ahmed@khanco.example');
    await user.type(screen.getByLabelText('Organization or law firm name'), 'Khan & Co');
    await user.type(screen.getByLabelText('Password'), password);
    return user;
  }

  it('has the four UC-01 fields and a live password checklist with strength', async () => {
    await fill('short');
    expect(screen.getByText(/At least 15 characters/)).toHaveTextContent('(not met)');
    expect(screen.getByText(/Strength:/)).toHaveTextContent('Weak');
  });

  it('marks the rules met for a strong password', async () => {
    await fill();
    expect(screen.getByText(/At least 15 characters/)).toHaveTextContent('(met)');
    expect(screen.getByText(/Does not contain your email address/)).toHaveTextContent('(met)');
  });

  it('flags a password that contains the email', async () => {
    await fill('my-ahmed@khanco.example-pw');
    expect(screen.getByText(/Does not contain your email address/)).toHaveTextContent('(not met)');
  });

  it('goes to the login page with a success flag, without signing in (C3)', async () => {
    fetchMock.mockResolvedValueOnce(json(201, { user: ME.user, workspace: ME.workspace }));
    const user = await fill();
    await user.click(screen.getByRole('button', { name: /create account/i }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/login?registered=1'));
    expect(lastCall().url).toBe('/api/v1/auth/register');
    expect(getAccessToken()).toBeNull();
  });

  it('shows the duplicate-email message with a link to sign in', async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(409, 'EMAIL_TAKEN', 'An account with this email already exists.'),
    );
    const user = await fill();
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('An account with this email already exists.')).toBeVisible();
    expect(screen.getByRole('link', { name: /sign in instead/i })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('shows every failed rule the server reports, including "common password"', async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(400, 'VALIDATION_ERROR', 'The password does not meet the requirements.', [
        {
          field: 'password',
          rule: 'common',
          message: 'This password is too common. Choose a different one.',
        },
      ]),
    );
    const user = await fill();
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(
      await screen.findByText('This password is too common. Choose a different one.'),
    ).toBeVisible();
    expect(screen.getByText(/Not a commonly used password/)).toHaveTextContent('(not met)');
  });
});

describe('LoginForm (UC-02)', () => {
  async function submit(status = 200, body: unknown = undefined) {
    fetchMock.mockResolvedValueOnce(
      body === undefined
        ? json(200, { accessToken: 'tok', tokenType: 'Bearer', expiresIn: 900, ...ME })
        : json(status, body),
    );
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText('Email address'), 'ahmed@khanco.example');
    await user.type(screen.getByLabelText('Password'), STRONG);
    await user.click(screen.getByRole('button', { name: /sign in/i }));
  }

  it('stores the token in memory and goes to the disclaimer, then the requested page', async () => {
    searchParams = new URLSearchParams({ next: '/matters' });
    await submit();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/disclaimer?next=%2Fmatters'));
    expect(getAccessToken()).toBe('tok');
  });

  it('ignores an unsafe next and falls back to the dashboard (open-redirect guard)', async () => {
    searchParams = new URLSearchParams({ next: '//evil.example' });
    await submit();
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/disclaimer?next=%2Fdashboard'),
    );
  });

  it.each([
    [
      401,
      'INVALID_CREDENTIALS',
      'Invalid email or password. After repeated failed attempts, sign-in is paused for 15 minutes.',
    ],
    [
      403,
      'ACCOUNT_BLOCKED',
      'Your account has been deactivated. Please contact your administrator.',
    ],
    [
      403,
      'WORKSPACE_INACTIVE',
      "Your organization's workspace has been deactivated. Please contact your administrator.",
    ],
    [429, 'RATE_LIMITED', 'Too many attempts. Please try again later.'],
    [503, 'SERVICE_UNAVAILABLE', 'The service is unavailable. Please try again later.'],
  ])('shows the gateway message for %s %s', async (status, code, message) => {
    await submit(status, { error: { code, message } });
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('shows the registration success notice', () => {
    searchParams = new URLSearchParams({ registered: '1' });
    render(<LoginForm />);
    expect(screen.getByRole('status')).toHaveTextContent('Your account has been created');
  });

  it('links to the password reset flow (UC-02 → UC-04)', () => {
    render(<LoginForm />);
    expect(screen.getByRole('link', { name: /forgot password/i })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });
});

describe('ForgotPasswordForm (UC-04)', () => {
  it('always shows the generic message after sending', async () => {
    fetchMock.mockResolvedValueOnce(
      json(202, { message: 'If this email is registered, a reset link will be sent.' }),
    );
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);
    await user.type(screen.getByLabelText('Email address'), 'anyone@example.com');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If this email is registered, a reset link will be sent.',
    );
  });

  it('asks the user to try again later when email is unavailable', async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(
        503,
        'SERVICE_UNAVAILABLE',
        'We could not complete this request. Please try again later.',
      ),
    );
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);
    await user.type(screen.getByLabelText('Email address'), 'anyone@example.com');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/try again later/i);
  });
});

describe('ResetPasswordForm (UC-04)', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/reset-password#token=abc123');
  });

  it('reads the token from the #fragment and removes it from the address bar', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const user = userEvent.setup();
    render(<ResetPasswordForm />);
    await waitFor(() => expect(window.location.hash).toBe(''));
    await user.type(screen.getByLabelText('New password'), STRONG);
    await user.type(screen.getByLabelText('Confirm new password'), STRONG);
    await user.click(screen.getByRole('button', { name: /save new password/i }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/login?reset=1'));
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ token: 'abc123', password: STRONG });
  });

  it('refuses mismatched passwords without calling the API', async () => {
    const user = userEvent.setup();
    render(<ResetPasswordForm />);
    await user.type(screen.getByLabelText('New password'), STRONG);
    await user.type(screen.getByLabelText('Confirm new password'), `${STRONG}x`);
    await user.click(screen.getByRole('button', { name: /save new password/i }));
    expect(screen.getByText('The two passwords do not match.')).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the UC-04 message for an invalid or expired link', async () => {
    fetchMock.mockResolvedValueOnce(
      apiError(400, 'TOKEN_INVALID', 'This reset link is invalid or has expired.'),
    );
    const user = userEvent.setup();
    render(<ResetPasswordForm />);
    await user.type(screen.getByLabelText('New password'), STRONG);
    await user.type(screen.getByLabelText('Confirm new password'), STRONG);
    await user.click(screen.getByRole('button', { name: /save new password/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This reset link is invalid or has expired.',
    );
    expect(screen.getByRole('link', { name: /request a new link/i })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('shows the invalid-link message when the link has no token', async () => {
    window.history.replaceState(null, '', '/reset-password');
    render(<ResetPasswordForm />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This reset link is invalid or has expired.',
    );
  });
});

describe('LogoutButton (UC-03)', () => {
  it('asks "Are you sure you want to log out?" and does nothing on Cancel', async () => {
    const user = userEvent.setup();
    render(withQuery(<LogoutButton />));
    await user.click(screen.getByRole('button', { name: /log out/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent(LOGOUT_CONFIRMATION);
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('on confirm, logs out on the server and clears every local cache', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    setAccessToken('tok');
    queryClient.setQueryData(['auth', 'me'], ME);
    const user = userEvent.setup();
    render(withQuery(<LogoutButton />));
    await user.click(screen.getByRole('button', { name: /log out/i }));
    await user.click(screen.getAllByRole('button', { name: /^log out$/i }).at(-1) as HTMLElement);

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
    expect(lastCall().url).toBe('/api/v1/auth/logout');
    expect(getAccessToken()).toBeNull();
    expect(queryClient.getQueryData(['auth', 'me'])).toBeUndefined();
    expect(clearLocalDocuments).toHaveBeenCalledTimes(1);
  });
});

describe('Disclaimer and SessionGate (SRS §3.7)', () => {
  it('the gate sends a login without acceptance to the disclaimer page', async () => {
    setAccessToken('tok');
    fetchMock.mockResolvedValueOnce(json(200, { ...ME, session: { disclaimerAccepted: false } }));
    render(withQuery(<SessionGate>secret dashboard</SessionGate>));
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/disclaimer?next=%2Fdashboard'),
    );
    expect(screen.queryByText('secret dashboard')).toBeNull();
  });

  it('the gate shows the page once the disclaimer is accepted', async () => {
    setAccessToken('tok');
    fetchMock.mockResolvedValueOnce(json(200, { ...ME, session: { disclaimerAccepted: true } }));
    render(withQuery(<SessionGate>secret dashboard</SessionGate>));
    expect(await screen.findByText('secret dashboard')).toBeVisible();
  });

  it('the gate goes to /login when the login cannot be restored', async () => {
    fetchMock
      .mockResolvedValueOnce(apiError(401, 'UNAUTHORIZED', 'You are not signed in.'))
      .mockResolvedValueOnce(apiError(401, 'TOKEN_INVALID', 'expired'))
      .mockResolvedValue(new Response(null, { status: 204 }));
    render(withQuery(<SessionGate>secret dashboard</SessionGate>));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText('secret dashboard')).toBeNull();
  });

  it('accepting records it on the server and continues to the requested page', async () => {
    setAccessToken('tok');
    searchParams = new URLSearchParams({ next: '/documents' });
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/auth/disclaimer')
          ? new Response(null, { status: 204 })
          : json(200, { ...ME, session: { disclaimerAccepted: false } }),
      ),
    );
    const user = userEvent.setup();
    render(withQuery(<DisclaimerPanel />));
    expect(screen.getByText(/does not constitute legal advice/)).toBeVisible();
    const button = await screen.findByRole('button', { name: /i understand/i });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/documents'));
    expect(fetchMock.mock.calls.some((c) => String(c[0]) === '/api/v1/auth/disclaimer')).toBe(true);
  });
});

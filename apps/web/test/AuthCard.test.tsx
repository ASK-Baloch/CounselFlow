import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthCard, DEMO_CREDENTIALS } from '@/features/auth/components/AuthCard';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

describe('AuthCard (login)', () => {
  beforeEach(() => {
    push.mockReset();
  });

  it('rejects credentials that are not the demo account', async () => {
    const user = userEvent.setup();
    render(<AuthCard mode="login" />);
    await user.type(screen.getByPlaceholderText('you@firm.com'), 'someone@firm.com');
    await user.type(screen.getByPlaceholderText('••••••••'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(screen.getByText(/invalid email or password/i)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('fills the demo credentials when "Use demo" is clicked', async () => {
    const user = userEvent.setup();
    render(<AuthCard mode="login" />);
    await user.click(screen.getByRole('button', { name: /use demo/i }));

    expect(screen.getByPlaceholderText('you@firm.com')).toHaveValue(DEMO_CREDENTIALS.email);
    expect(screen.getByPlaceholderText('••••••••')).toHaveValue(DEMO_CREDENTIALS.password);
  });

  it('opens the dashboard with the demo credentials', async () => {
    const user = userEvent.setup();
    render(<AuthCard mode="login" />);
    await user.click(screen.getByRole('button', { name: /use demo/i }));
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'));
  });
});

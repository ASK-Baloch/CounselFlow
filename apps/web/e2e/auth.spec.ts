import { expect, test } from '@playwright/test';

// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const FULL_NAME = 'Ahmed Khan';
const FIRM = 'Khan & Co';

test('register → login → disclaimer → dashboard → logout (UC-01..03, SRS §3.7)', async ({
  page,
  context,
}) => {
  const email = `e2e-${Date.now()}@test.counselflow.local`;

  // Without a login, a protected page redirects to /login with a safe `next`.
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);

  // UC-01: register, then land on the login page with a success message (no auto-login).
  await page.goto('/register');
  await page.getByLabel('Full name').fill(FULL_NAME);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Organization or law firm name').fill(FIRM);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await expect(page.getByText('At least 15 characters')).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/login\?registered=1$/);
  await expect(page.locator('form').getByRole('status')).toContainText(
    'Your account has been created',
  );

  // UC-02: a wrong password shows the generic message.
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('wrong-password-wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText('Invalid email or password');

  // UC-02: the right password signs in; the cookies are first-party and httpOnly.
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/disclaimer\?next=%2Fdashboard$/);
  const cookies = await context.cookies();
  const presence = cookies.find((c) => c.name === 'cf_auth');
  const refresh = cookies.find((c) => c.name === 'cf_refresh');
  expect(presence?.httpOnly).toBe(true);
  expect(presence?.path).toBe('/');
  expect(refresh?.httpOnly).toBe(true);
  expect(refresh?.path).toBe('/api/v1/auth');
  expect(presence?.domain).toBe('localhost');

  // SRS §3.7: the disclaimer comes before the dashboard.
  await expect(page.getByText('does not constitute legal advice')).toBeVisible();
  await page.getByRole('button', { name: /I understand/ }).click();

  // UC-02 step 8: the dashboard shows the user's name and workspace.
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId('session-user-name')).toHaveText(FULL_NAME);
  await expect(page.getByRole('heading', { name: `Welcome, ${FULL_NAME}` })).toBeVisible();
  await expect(page.getByText(FIRM).first()).toBeVisible();

  // A reload restores the session from the refresh cookie, without the disclaimer again: one
  // refresh, then one shared /auth/me request, and no 401 anywhere on the page.
  const apiCalls: string[] = [];
  const unauthorized: string[] = [];
  const consoleErrors: string[] = [];
  page.on('request', (req) => {
    const { pathname } = new URL(req.url());
    if (pathname.startsWith('/api/')) apiCalls.push(`${req.method()} ${pathname}`);
  });
  page.on('response', (res) => {
    if (res.status() === 401) unauthorized.push(new URL(res.url()).pathname);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  await page.reload();
  await expect(page.getByTestId('session-user-name')).toHaveText(FULL_NAME);
  await page.waitForLoadState('networkidle');
  expect(apiCalls.filter((c) => c === 'POST /api/v1/auth/refresh')).toHaveLength(1);
  expect(apiCalls.filter((c) => c === 'GET /api/v1/auth/me')).toHaveLength(1);
  expect(unauthorized).toEqual([]);
  expect(consoleErrors.filter((e) => e.includes('401'))).toEqual([]);

  // UC-03: logout asks for confirmation, then returns to /login.
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('dialog')).toContainText('Are you sure you want to log out?');
  await page.getByRole('dialog').getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await context.cookies()).some((c) => c.name === 'cf_auth')).toBe(false);

  // After logout the dashboard is unreachable again.
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
});

test('an unsafe next parameter cannot redirect away from the site', async ({ page }) => {
  const email = `e2e-next-${Date.now()}@test.counselflow.local`;
  await page.goto('/register');
  await page.getByLabel('Full name').fill(FULL_NAME);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Organization or law firm name').fill(FIRM);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/registered=1/);

  await page.goto('/login?next=%2F%2Fevil.example');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/disclaimer\?next=%2Fdashboard$/);
});

import path from 'node:path';
import { expect, test } from '@playwright/test';

// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
// Page 2 of this PDF ends with the cited sentence, near the bottom edge (make_bottom_quote_pdf.py).
const FIXTURE = path.join(__dirname, 'fixtures', 'bottom-quote.pdf');
const READY_TIMEOUT_MS = 20_000;

// Regression test for 2aac4fb: the page jump to the top of page 2 must not leave a quote that sits
// lower on the page out of view.
test('a citation click brings a quote near the bottom of its page into view (ADR-011)', async ({
  page,
}) => {
  const email = `e2e-scroll-${Date.now()}@test.counselflow.local`;
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Scroll Tester');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Organization or law firm name').fill('Scroll Firm');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/login\?registered=1$/);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: /I understand/ }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/documents');
  await page.getByTestId('document-file-input').setInputFiles(FIXTURE);
  const row = page.getByRole('row', { name: /bottom-quote/ });
  await expect(row.getByText('Ready', { exact: true })).toBeVisible({ timeout: READY_TIMEOUT_MS });
  await row.getByRole('link', { name: 'View bottom-quote' }).click();
  await expect(page.locator('[data-page-number] canvas')).toHaveCount(3, {
    timeout: READY_TIMEOUT_MS,
  });

  const chat = page.getByRole('region', { name: 'Ask about this document' });
  await chat.getByLabel('Your question').fill('What is the notice period?');
  await chat.getByRole('button', { name: 'Send question' }).click();
  const answer = chat.getByTestId('assistant-message').last();
  await expect(answer).toContainText('notice period for termination for convenience', {
    timeout: READY_TIMEOUT_MS,
  });

  await answer.getByRole('button', { name: /\[1\] Page 2/ }).click();
  await expect(page.locator('[data-quote-highlight]')).toHaveAttribute(
    'data-quote-highlight',
    'found',
  );
  const mark = page.locator('[data-page-number="2"] mark.cf-quote-highlight').first();
  await expect(mark).toContainText('ninety (90) days');
  // The quote itself, not just the top of its page, must end up on screen.
  await expect(mark).toBeInViewport({ ratio: 1 });
});

import path from 'node:path';
import { expect, test } from '@playwright/test';

// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const SAMPLE_PDF = path.join(__dirname, '..', 'public', 'demo-contract.pdf');
// The fake AI service walks four stages of 300 ms; polling runs every 3 s.
const READY_TIMEOUT_MS = 20_000;

test('upload → processing → Ready → view → delete (UC-05, UC-06, SRS-15..17)', async ({ page }) => {
  const email = `e2e-docs-${Date.now()}@test.counselflow.local`;
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Docs Tester');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Organization or law firm name').fill('Docs Firm');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/login\?registered=1$/);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: /I understand/ }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/documents');
  await expect(page.getByText('No documents yet. Upload a PDF to get started.')).toBeVisible();

  // A non-PDF is refused in the browser with the UC-05 message.
  await page.getByTestId('document-file-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not a pdf'),
  });
  await expect(
    page.getByRole('region', { name: 'Upload a document' }).getByRole('alert'),
  ).toHaveText('Invalid file type. Please upload a PDF document.');

  // UC-05: the PDF goes to (fake) storage through the presigned URL, then processing starts.
  await page.getByTestId('document-file-input').setInputFiles(SAMPLE_PDF);
  await expect(page.getByRole('status')).toHaveText(
    'demo-contract.pdf uploaded. Processing has started.',
  );
  const row = page.getByRole('row', { name: /demo-contract/ });
  // SRS-16: the badge updates by polling until the document is Ready.
  await expect(row.getByText('Ready', { exact: true })).toBeVisible({ timeout: READY_TIMEOUT_MS });
  await expect(row.getByRole('cell').nth(2)).toHaveText('1');

  // C16: the viewer opens the file through a short-lived download URL.
  await row.getByRole('link', { name: 'View demo-contract' }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f]{24}$/);
  await expect(page.getByText('READY', { exact: true })).toBeVisible();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: READY_TIMEOUT_MS });

  // SRS-17: delete asks for confirmation, then the document leaves the library.
  await page.goto('/documents');
  await page.getByRole('button', { name: 'Delete demo-contract' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete permanently' }).click();
  await expect(page.getByText('No documents yet. Upload a PDF to get started.')).toBeVisible({
    timeout: READY_TIMEOUT_MS,
  });
});

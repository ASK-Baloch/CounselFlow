import {
  DELETE_FAILED_MESSAGE,
  FILE_TOO_LARGE_MESSAGE,
  INVALID_FILE_TYPE_MESSAGE,
  type PublicDocument,
} from '@counselflow/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentLibrary } from '@/features/documents/components/DocumentLibrary';
import { POLL_DELAYS_MS } from '@/features/documents/pollBackoff';
import { UploadPanel } from '@/features/documents/components/UploadPanel';
import { UPLOAD_REJECTED_MESSAGE, validateFile } from '@/features/documents/uploadDocument';
import { setAccessToken } from '@/lib/api/session';

let fetchMock: ReturnType<typeof vi.fn>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function doc(overrides: Partial<PublicDocument> = {}): PublicDocument {
  return {
    id: 'd1',
    title: 'Lease',
    originalFilename: 'Lease.pdf',
    sizeBytes: 2048,
    pageCount: 4,
    chunkCount: 1,
    status: 'ready',
    failureReason: null,
    uploadedAt: '2026-12-05T09:00:00.000Z',
    updatedAt: '2026-12-05T09:00:00.000Z',
    ...overrides,
  };
}

function listBody(documents: PublicDocument[], page = 1, total = documents.length) {
  return { documents, page, pageSize: 20, total };
}

function withQuery(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

const calls = () =>
  fetchMock.mock.calls.map(
    ([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${String(url)}`,
  );

/** A stand-in for the browser's XMLHttpRequest, controlled by `nextPut`. */
interface PutOutcome {
  status: number;
  body?: string;
  progress?: number[];
}
let nextPut: PutOutcome = { status: 200 };
const puts: { url: string; headers: Record<string, string> }[] = [];

class FakeXhr {
  status = 0;
  responseText = '';
  upload: {
    onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
  } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private url = '';
  private headers: Record<string, string> = {};
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    puts.push({ url: this.url, headers: this.headers });
    const outcome = nextPut;
    setTimeout(() => {
      for (const p of outcome.progress ?? []) {
        this.upload.onprogress?.({ lengthComputable: true, loaded: p, total: 100 });
      }
      this.status = outcome.status;
      this.responseText = outcome.body ?? '';
      this.onload?.();
    }, 0);
  }
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  setAccessToken('token');
  nextPut = { status: 200 };
  puts.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function pdf(name = 'Lease.pdf', size = 1000, type = 'application/pdf'): File {
  const file = new File(['%PDF-1.7'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

const UPLOAD = {
  document: doc({ status: 'uploading', pageCount: null, chunkCount: null }),
  upload: {
    url: 'https://r2.example/upload',
    headers: { 'Content-Type': 'application/pdf', 'Content-Length': '1000' },
    expiresAt: '2026-12-05T09:10:00.000Z',
  },
};

describe('upload (UC-05)', () => {
  it('checks type and size in the browser with the UC-05 messages', () => {
    expect(validateFile(pdf('notes.txt', 10, 'text/plain'))).toBe(INVALID_FILE_TYPE_MESSAGE);
    expect(validateFile(pdf('Lease.pdf', 0))).toBe(INVALID_FILE_TYPE_MESSAGE);
    expect(validateFile(pdf('Lease.pdf', 50 * 1024 * 1024 + 1))).toBe(FILE_TOO_LARGE_MESSAGE);
    expect(validateFile(pdf())).toBeNull();
  });

  it('rejects a non-PDF without calling the API', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(withQuery(<UploadPanel />));
    await user.upload(
      screen.getByTestId('document-file-input'),
      pdf('notes.txt', 10, 'text/plain'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID_FILE_TYPE_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the file to the signed URL with its headers, shows progress, then completes', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(json(201, UPLOAD))
      .mockResolvedValueOnce(json(202, { document: doc({ status: 'uploaded' }) }));
    nextPut = { status: 200, progress: [40] };
    render(withQuery(<UploadPanel />));
    await user.upload(screen.getByTestId('document-file-input'), pdf());

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Lease.pdf uploaded. Processing has started.',
    );
    expect(puts).toEqual([{ url: UPLOAD.upload.url, headers: UPLOAD.upload.headers }]);
    expect(calls()).toEqual([
      'POST /api/v1/documents/uploads',
      'POST /api/v1/documents/d1/complete',
    ]);
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(body).toEqual({
      filename: 'Lease.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
    });
  });

  it('shows the progress bar while the file is sent', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(json(201, UPLOAD));
    // Never completes: the panel stays in its uploading state.
    vi.stubGlobal(
      'XMLHttpRequest',
      class extends FakeXhr {
        override send() {
          setTimeout(
            () => this.upload.onprogress?.({ lengthComputable: true, loaded: 40, total: 100 }),
            0,
          );
        }
      },
    );
    render(withQuery(<UploadPanel />));
    await user.upload(screen.getByTestId('document-file-input'), pdf());
    await waitFor(() =>
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40'),
    );
  });

  it('explains a 403 SignatureDoesNotMatch from storage instead of a generic failure', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(json(201, UPLOAD));
    nextPut = {
      status: 403,
      body: '<?xml version="1.0"?><Error><Code>SignatureDoesNotMatch</Code></Error>',
    };
    render(withQuery(<UploadPanel />));
    await user.upload(screen.getByTestId('document-file-input'), pdf());
    expect(await screen.findByRole('alert')).toHaveTextContent(UPLOAD_REJECTED_MESSAGE);
    expect(calls()).toEqual(['POST /api/v1/documents/uploads']);
  });

  it('shows the gateway message when the stored file is rejected', async () => {
    const user = userEvent.setup();
    fetchMock
      .mockResolvedValueOnce(json(201, UPLOAD))
      .mockResolvedValueOnce(
        json(413, { error: { code: 'FILE_TOO_LARGE', message: FILE_TOO_LARGE_MESSAGE } }),
      );
    render(withQuery(<UploadPanel />));
    await user.upload(screen.getByTestId('document-file-input'), pdf());
    expect(await screen.findByRole('alert')).toHaveTextContent(FILE_TOO_LARGE_MESSAGE);
  });
});

describe('library (SRS-15, SRS-16, SRS-17)', () => {
  it('lists documents with status, failure reasons and the right actions', async () => {
    fetchMock.mockResolvedValue(
      json(
        200,
        listBody([
          doc({ id: 'a', title: 'Ready one' }),
          doc({ id: 'b', title: 'Scan', status: 'failed', failureReason: 'No text found.' }),
          doc({
            id: 'c',
            title: 'Stuck',
            status: 'delete_failed',
            failureReason: DELETE_FAILED_MESSAGE,
          }),
        ]),
      ),
    );
    render(withQuery(<DocumentLibrary />));
    await screen.findByText('Ready one');
    const rows = screen.getAllByRole('row');
    const [ready, failed, stuck] = rows.slice(1);
    expect(within(ready!).getByText('Ready')).toBeInTheDocument();
    expect(within(ready!).getByRole('link', { name: 'View Ready one' })).toHaveAttribute(
      'href',
      '/documents/a',
    );
    expect(within(failed!).getByText('No text found.')).toBeInTheDocument();
    expect(within(failed!).getByRole('button', { name: 'Retry Scan' })).toBeInTheDocument();
    expect(within(stuck!).getByText('Delete failed')).toBeInTheDocument();
    expect(within(stuck!).getByText(DELETE_FAILED_MESSAGE)).toBeInTheDocument();
    expect(within(stuck!).queryByRole('link')).toBeNull();
    expect(within(stuck!).getByRole('button', { name: 'Delete Stuck' })).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1 • 3 documents')).toBeInTheDocument();
  });

  it('sorts by a column and pages through results', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(() => Promise.resolve(json(200, listBody([doc()], 1, 45))));
    render(withQuery(<DocumentLibrary />));
    await screen.findByText('Lease');
    expect(calls()[0]).toBe('GET /api/v1/documents?page=1&pageSize=20&sort=uploadedAt&order=desc');

    await user.click(screen.getByRole('button', { name: 'Name' }));
    await waitFor(() =>
      expect(calls().at(-1)).toBe('GET /api/v1/documents?page=1&pageSize=20&sort=name&order=asc'),
    );
    await user.click(screen.getByRole('button', { name: /Name/ }));
    await waitFor(() =>
      expect(calls().at(-1)).toBe('GET /api/v1/documents?page=1&pageSize=20&sort=name&order=desc'),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(calls().at(-1)).toBe('GET /api/v1/documents?page=2&pageSize=20&sort=name&order=desc'),
    );
  });

  it('polls every 3 s while a document is processing, and stops when all are final', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock
      .mockResolvedValueOnce(json(200, listBody([doc({ status: 'embedding' })])))
      .mockResolvedValue(json(200, listBody([doc({ status: 'ready' })])));
    render(withQuery(<DocumentLibrary />));
    expect(await screen.findByText('Embedding')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(POLL_DELAYS_MS[0]));
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    const after = fetchMock.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(POLL_DELAYS_MS[0] * 3));
    expect(fetchMock.mock.calls.length).toBe(after);
  });

  it('backs off 3 s → 5 s → 10 s → 30 s while nothing changes, and resets on a change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    let status: 'embedding' | 'chunking' = 'embedding';
    fetchMock.mockImplementation(() => Promise.resolve(json(200, listBody([doc({ status })]))));
    render(withQuery(<DocumentLibrary />));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Each poll happens only once its delay has fully passed.
    const expectPollAfter = async (delay: number, total: number) => {
      await act(() => vi.advanceTimersByTimeAsync(delay - 1));
      expect(fetchMock).toHaveBeenCalledTimes(total - 1);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(fetchMock).toHaveBeenCalledTimes(total);
    };
    await expectPollAfter(3_000, 2);
    await expectPollAfter(5_000, 3);
    await expectPollAfter(10_000, 4);
    await expectPollAfter(30_000, 5);
    await expectPollAfter(30_000, 6);

    // A status change starts again at 3 s.
    status = 'chunking';
    await expectPollAfter(30_000, 7);
    await expectPollAfter(3_000, 8);
  });

  it('asks for confirmation before deleting, and shows a refusal', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'DELETE'
          ? json(403, {
              error: {
                code: 'FORBIDDEN',
                message: 'Only the uploader or an administrator can delete it.',
              },
            })
          : json(200, listBody([doc()])),
      ),
    );
    render(withQuery(<DocumentLibrary />));
    await user.click(await screen.findByRole('button', { name: 'Delete Lease' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete “Lease”?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(calls().some((c) => c.startsWith('DELETE'))).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Delete Lease' }));
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(calls()).toContain('DELETE /api/v1/documents/d1'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only the uploader or an administrator can delete it.',
    );
  });

  it('retries a failed document', async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'POST'
          ? json(202, { document: doc({ status: 'uploaded' }) })
          : json(200, listBody([doc({ status: 'failed', failureReason: 'x' })])),
      ),
    );
    render(withQuery(<DocumentLibrary />));
    await user.click(await screen.findByRole('button', { name: 'Retry Lease' }));
    await waitFor(() => expect(calls()).toContain('POST /api/v1/documents/d1/reprocess'));
  });
});

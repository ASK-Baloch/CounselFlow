import type { DocumentStatus } from '@counselflow/shared';
import { Loader2 } from 'lucide-react';
import { IN_PROGRESS_STATUSES } from '../documentsApi';

// SRS-16 status names as the user sees them.
export const STATUS_LABELS: Record<DocumentStatus, string> = {
  uploading: 'Uploading',
  uploaded: 'Uploaded',
  extracting: 'Extracting',
  chunking: 'Chunking',
  embedding: 'Embedding',
  indexing: 'Indexing',
  ready: 'Ready',
  failed: 'Failed',
  deleting: 'Deleting',
  delete_failed: 'Delete failed',
};

const TONE: Partial<Record<DocumentStatus, string>> = {
  ready: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  failed: 'bg-rose-50 text-rose-700 ring-rose-100',
  delete_failed: 'bg-rose-50 text-rose-700 ring-rose-100',
};

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  const busy = IN_PROGRESS_STATUSES.has(status);
  const tone = TONE[status] ?? 'bg-sky-50 text-sky-700 ring-sky-100';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${tone}`}
    >
      {busy && <Loader2 size={11} className="animate-spin" aria-hidden />}
      {STATUS_LABELS[status]}
    </span>
  );
}

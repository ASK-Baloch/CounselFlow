'use client';

import {
  DEFAULT_DOCUMENT_PAGE_SIZE,
  type ListDocumentsQuery,
  type PublicDocument,
} from '@counselflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Eye, FileText, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { ApiError } from '@/lib/api/client';
import {
  IN_PROGRESS_STATUSES,
  deleteDocument,
  documentKeys,
  listDocuments,
  reprocessDocument,
} from '../documentsApi';
import {
  INITIAL_POLL_STATE,
  nextPollState,
  pollDelayMs,
  statusSignature,
  type PollState,
} from '../pollBackoff';
import { DocumentStatusBadge } from './DocumentStatusBadge';

type SortField = ListDocumentsQuery['sort'];
const COLUMNS: { field: SortField; label: string }[] = [
  { field: 'name', label: 'Name' },
  { field: 'status', label: 'Status' },
  { field: 'pageCount', label: 'Pages' },
  { field: 'uploadedAt', label: 'Uploaded' },
];

const LEAVING = new Set(['deleting', 'delete_failed']);

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong. Please try again later.';
}

/** SRS-15: the workspace library, sortable and paginated, with live status (SRS-16). */
export function DocumentLibrary() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState<ListDocumentsQuery>({
    page: 1,
    pageSize: DEFAULT_DOCUMENT_PAGE_SIZE,
    sort: 'uploadedAt',
    order: 'desc',
  });
  const [confirming, setConfirming] = useState<PublicDocument | null>(null);
  const [actionError, setActionError] = useState('');

  // The backoff lives in a ref: refetchInterval runs on every query update, not only new data.
  const poll = useRef<PollState>(INITIAL_POLL_STATE);
  const list = useQuery({
    queryKey: documentKeys.list(query),
    queryFn: () => listDocuments(query),
    refetchInterval: (q) => {
      const documents = q.state.data?.documents ?? [];
      if (!documents.some((d) => IN_PROGRESS_STATUSES.has(d.status))) {
        poll.current = INITIAL_POLL_STATE;
        return false;
      }
      poll.current = nextPollState(poll.current, statusSignature(documents), q.state.dataUpdatedAt);
      return pollDelayMs(poll.current);
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: documentKeys.all });
  const onError = (err: unknown) => setActionError(errorMessage(err));
  const remove = useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSuccess: refresh,
    onError,
  });
  const retry = useMutation({
    mutationFn: (id: string) => reprocessDocument(id),
    onSuccess: refresh,
    onError,
  });

  const sortBy = (field: SortField) => {
    setQuery((q) => ({
      ...q,
      page: 1,
      sort: field,
      order: q.sort === field && q.order === 'asc' ? 'desc' : 'asc',
    }));
  };

  const data = list.data;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <section aria-label="Document library" className="cf-card mt-6 overflow-hidden">
      {actionError && (
        <p
          role="alert"
          className="border-b border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-700"
        >
          {actionError}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-400">
            <tr>
              {COLUMNS.map(({ field, label }) => {
                const active = query.sort === field;
                return (
                  <th
                    key={field}
                    className="px-5 py-3"
                    aria-sort={
                      active ? (query.order === 'asc' ? 'ascending' : 'descending') : 'none'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => sortBy(field)}
                      className="inline-flex items-center gap-1 uppercase"
                    >
                      {label}
                      {active &&
                        (query.order === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </button>
                  </th>
                );
              })}
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.isPending && (
              <tr>
                <td colSpan={5} className="px-5 py-7 text-center text-slate-500">
                  <Loader2 size={16} className="mr-2 inline animate-spin" />
                  Loading documents…
                </td>
              </tr>
            )}
            {list.isError && (
              <tr>
                <td colSpan={5} role="alert" className="px-5 py-7 text-center text-rose-700">
                  {errorMessage(list.error)}
                </td>
              </tr>
            )}
            {data?.documents.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-7 text-center text-slate-500">
                  No documents yet. Upload a PDF to get started.
                </td>
              </tr>
            )}
            {data?.documents.map((d) => (
              <tr key={d.id} className="hover:bg-slate-50/60">
                <td className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <div className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 text-[#123a5a]">
                      <FileText size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900">{d.title}</div>
                      <div className="mt-1 text-xs text-slate-400">{formatBytes(d.sizeBytes)}</div>
                    </div>
                  </div>
                </td>
                <td className="px-5 py-4">
                  <DocumentStatusBadge status={d.status} />
                  {d.failureReason && (
                    <div className="mt-1 max-w-xs text-xs text-rose-700">{d.failureReason}</div>
                  )}
                </td>
                <td className="px-5 py-4 text-slate-600">{d.pageCount ?? '—'}</td>
                <td className="px-5 py-4 text-xs text-slate-500">
                  {new Date(d.uploadedAt).toLocaleString()}
                </td>
                <td className="px-5 py-4">
                  <div className="flex justify-end gap-3">
                    {!LEAVING.has(d.status) && (
                      <Link
                        href={`/documents/${d.id}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#123a5a]"
                        aria-label={`View ${d.title}`}
                      >
                        <Eye size={14} />
                        View
                      </Link>
                    )}
                    {d.status === 'failed' && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError('');
                          retry.mutate(d.id);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#123a5a]"
                        aria-label={`Retry ${d.title}`}
                      >
                        <RotateCcw size={14} />
                        Retry
                      </button>
                    )}
                    {d.status !== 'deleting' && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError('');
                          setConfirming(d);
                        }}
                        className="text-slate-400 hover:text-rose-600"
                        aria-label={`Delete ${d.title}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && data.total > 0 && (
        <nav
          aria-label="Pages"
          className="flex items-center justify-between border-t bg-slate-50 px-5 py-3 text-xs text-slate-500"
        >
          <span>
            Page {data.page} of {pageCount} • {data.total} document{data.total === 1 ? '' : 's'}
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              className="cf-btn-secondary !px-3 !py-1.5"
              disabled={data.page <= 1}
              onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}
            >
              Previous
            </button>
            <button
              type="button"
              className="cf-btn-secondary !px-3 !py-1.5"
              disabled={data.page >= pageCount}
              onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}
            >
              Next
            </button>
          </span>
        </nav>
      )}

      {confirming && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 id="confirm-delete-title" className="text-lg font-semibold text-slate-900">
              Delete “{confirming.title}”?
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              The file and its search index are removed permanently. This cannot be undone.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                className="cf-btn-secondary"
                onClick={() => setConfirming(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cf-btn-primary !bg-rose-600"
                onClick={() => {
                  remove.mutate(confirming.id);
                  setConfirming(null);
                }}
              >
                Delete permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

'use client';

import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Eye,
  FileText,
  HardDrive,
  LayoutGrid,
  List,
  Loader2,
  Search,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusPill } from '@/components/ui/StatusPill';
import {
  deleteLocalDocument,
  listLocalDocuments,
  LocalDocumentMetadata,
  saveLocalDocument,
} from '@/lib/localDocuments';

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const workspaceDocs = [
  {
    id: 'demo-contract',
    name: 'Master Services Agreement.pdf',
    matter: 'MAT-1042 • Northstar Systems',
    pages: '4 pages',
    size: '1.8 MB',
    status: 'READY',
    risk: 'High',
    updated: 'Today, 6:42 PM',
  },
  {
    id: 'demo-contract',
    name: 'Vendor NDA — Atlas Health.pdf',
    matter: 'MAT-1038 • Atlas Health',
    pages: '12 pages',
    size: '2.4 MB',
    status: 'READY',
    risk: 'Medium',
    updated: 'Today, 3:18 PM',
  },
  {
    id: 'demo-contract',
    name: 'Employment Agreement v4.pdf',
    matter: 'MAT-1031 • Beacon Labs',
    pages: '18 pages',
    size: '3.1 MB',
    status: 'READY',
    risk: 'Low',
    updated: 'Yesterday',
  },
];
function formatBytes(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DocumentsPage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState<LocalDocumentMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const refresh = async () => {
    setLoading(true);
    try {
      setDocuments(await listLocalDocuments());
    } catch {
      setError('Could not read documents stored in this browser.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  const uploadFile = async (file?: File) => {
    if (!file) return;
    setError('');
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Only PDF files are supported in the Review Studio.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('Please choose a PDF smaller than 50 MB.');
      return;
    }
    setUploading(true);
    try {
      const saved = await saveLocalDocument(file);
      router.push(`/documents/${saved.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };
  const filtered = useMemo(
    () => documents.filter((d) => d.name.toLowerCase().includes(query.toLowerCase())),
    [documents, query],
  );
  const removeDocument = async (id: string) => {
    await deleteLocalDocument(id);
    await refresh();
  };
  return (
    <div className="mx-auto max-w-[1450px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Document management"
        title="Documents"
        description="Upload, organize and review contracts with synchronized PDF navigation, citations and legal intelligence."
        actions={
          <button
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="cf-btn-primary"
          >
            {uploading ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />}{' '}
            {uploading ? 'Adding PDF…' : 'Add document'}
          </button>
        }
      />
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => void uploadFile(e.target.files?.[0])}
      />
      <div
        onDragOver={(e: DragEvent<HTMLDivElement>) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e: DragEvent<HTMLDivElement>) => {
          e.preventDefault();
          setDragActive(false);
          void uploadFile(e.dataTransfer.files?.[0]);
        }}
        onClick={() => !uploading && inputRef.current?.click()}
        className={`mt-7 cursor-pointer rounded-2xl border border-dashed p-5 transition ${dragActive ? 'border-teal-500 bg-teal-50' : 'border-slate-300 bg-white hover:border-slate-400'}`}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#0b1f33] text-white">
            <UploadCloud size={21} />
          </div>
          <div className="flex-1">
            <div className="font-semibold text-slate-900">
              Drop a contract here to start a review
            </div>
            <div className="mt-1 text-xs text-slate-500">
              PDF only • up to 50 MB • stored locally in this frontend build
            </div>
          </div>
          <span className="text-xs font-semibold text-[#123a5a]">Browse files</span>
        </div>
      </div>
      {error && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="cf-card mt-6 overflow-hidden">
        <div className="flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center">
          <div className="flex flex-1 items-center gap-2 rounded-xl border bg-slate-50 px-3 py-2.5">
            <Search size={16} className="text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-transparent text-sm outline-none"
              placeholder="Search document library…"
            />
          </div>
          <button className="cf-btn-secondary">
            <SlidersHorizontal size={15} />
            Filters
          </button>
          <div className="flex rounded-xl border bg-white p-1">
            <button
              onClick={() => setView('list')}
              className={`rounded-lg p-2 ${view === 'list' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'}`}
            >
              <List size={16} />
            </button>
            <button
              onClick={() => setView('grid')}
              className={`rounded-lg p-2 ${view === 'grid' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'}`}
            >
              <LayoutGrid size={16} />
            </button>
          </div>
        </div>
        {view === 'list' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-400">
                <tr>
                  <th className="px-5 py-3">Document</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Risk</th>
                  <th className="px-5 py-3">Updated</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {workspaceDocs.map((d, i) => (
                  <tr key={i} className="hover:bg-slate-50/60">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <div className="grid h-10 w-10 place-items-center rounded-xl bg-slate-100 text-[#123a5a]">
                          <FileText size={18} />
                        </div>
                        <div>
                          <div className="font-semibold text-slate-900">{d.name}</div>
                          <div className="mt-1 text-xs text-slate-400">
                            {d.matter} • {d.pages} • {d.size}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <StatusPill value={d.status} />
                    </td>
                    <td className="px-5 py-4">
                      <StatusPill value={d.risk} />
                    </td>
                    <td className="px-5 py-4 text-xs text-slate-500">{d.updated}</td>
                    <td className="px-5 py-4 text-right">
                      <Link
                        href={`/documents/${d.id}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#123a5a]"
                      >
                        <Eye size={14} />
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-7 text-center text-sm text-slate-500">
                      <Loader2 size={16} className="mr-2 inline animate-spin" />
                      Loading local documents…
                    </td>
                  </tr>
                ) : (
                  filtered.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-700">
                            <FileText size={18} />
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900">{d.name}</div>
                            <div className="mt-1 text-xs text-slate-400">
                              Local upload • {formatBytes(d.size)} • Added{' '}
                              {new Date(d.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <StatusPill value="READY" />
                      </td>
                      <td className="px-5 py-4">
                        <span className="text-xs text-slate-400">Not analyzed</span>
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500">
                        {new Date(d.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex justify-end gap-2">
                          <Link
                            href={`/documents/${d.id}`}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#123a5a]"
                          >
                            <Eye size={14} />
                            Review
                          </Link>
                          <button
                            onClick={() => void removeDocument(d.id)}
                            className="text-slate-400 hover:text-rose-600"
                            aria-label={`Delete ${d.name}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3">
            {workspaceDocs.map((d, i) => (
              <Link
                key={i}
                href={`/documents/${d.id}`}
                className="rounded-2xl border p-5 transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-start justify-between">
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100">
                    <FileText size={19} />
                  </div>
                  <StatusPill value={d.risk} />
                </div>
                <div className="mt-5 font-semibold">{d.name}</div>
                <div className="mt-1 text-xs text-slate-400">{d.matter}</div>
              </Link>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 border-t bg-slate-50 px-5 py-3 text-[11px] text-slate-400">
          <HardDrive size={13} />
          Local uploads stay in this browser. Production storage can connect through the API
          gateway.
        </div>
      </div>
    </div>
  );
}

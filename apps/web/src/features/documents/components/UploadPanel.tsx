'use client';

import { useQueryClient } from '@tanstack/react-query';
import { UploadCloud } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { documentKeys } from '../documentsApi';
import { UploadError, uploadDocument } from '../uploadDocument';

type UploadState =
  | { kind: 'idle' }
  | { kind: 'uploading'; name: string; percent: number }
  | { kind: 'done'; name: string }
  | { kind: 'error'; message: string };

/** UC-05: choose or drop one PDF; it goes straight to storage with real progress. */
export function UploadPanel() {
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const [dragActive, setDragActive] = useState(false);
  const [state, setState] = useState<UploadState>({ kind: 'idle' });
  const busy = state.kind === 'uploading';

  const upload = async (file?: File) => {
    if (!file || busy) return;
    setState({ kind: 'uploading', name: file.name, percent: 0 });
    try {
      await uploadDocument(file, (fraction) =>
        setState({ kind: 'uploading', name: file.name, percent: Math.round(fraction * 100) }),
      );
      setState({ kind: 'done', name: file.name });
    } catch (err) {
      setState({
        kind: 'error',
        message: err instanceof UploadError ? err.message : 'Upload failed.',
      });
    } finally {
      if (inputRef.current) inputRef.current.value = '';
      // The new document appears in the library (and is polled while it is processed).
      void queryClient.invalidateQueries({ queryKey: documentKeys.all });
    }
  };

  return (
    <section aria-label="Upload a document" className="mt-7">
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        data-testid="document-file-input"
        onChange={(e: ChangeEvent<HTMLInputElement>) => void upload(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e: DragEvent<HTMLButtonElement>) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e: DragEvent<HTMLButtonElement>) => {
          e.preventDefault();
          setDragActive(false);
          void upload(e.dataTransfer.files?.[0]);
        }}
        className={`flex w-full flex-col gap-4 rounded-2xl border border-dashed p-5 text-left transition sm:flex-row sm:items-center ${dragActive ? 'border-teal-500 bg-teal-50' : 'border-slate-300 bg-white hover:border-slate-400'}`}
      >
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#0b1f33] text-white">
          <UploadCloud size={21} />
        </span>
        <span className="flex-1">
          <span className="block font-semibold text-slate-900">
            Drop a PDF here or browse to upload
          </span>
          <span className="mt-1 block text-xs text-slate-500">
            PDF only • up to 50 MB • stored privately in your workspace
          </span>
        </span>
      </button>

      {state.kind === 'uploading' && (
        <div className="mt-4 rounded-xl border bg-white px-4 py-3 text-sm">
          <div className="flex justify-between text-slate-600">
            <span className="truncate">Uploading {state.name}</span>
            <span>{state.percent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label={`Uploading ${state.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={state.percent}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
          >
            <div className="h-full bg-teal-600" style={{ width: `${state.percent}%` }} />
          </div>
        </div>
      )}
      {state.kind === 'done' && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          {state.name} uploaded. Processing has started.
        </p>
      )}
      {state.kind === 'error' && (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {state.message}
        </p>
      )}
    </section>
  );
}

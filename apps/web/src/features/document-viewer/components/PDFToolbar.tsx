'use client';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCw, Search } from 'lucide-react';
import { useDocumentViewerStore } from '../stores/useDocumentViewerStore';
export function PDFToolbar() {
  const s = useDocumentViewerStore();
  return (
    <div className="flex h-14 items-center gap-2 border-b bg-white px-3">
      <button
        title="Previous page"
        onClick={() => s.setCurrentPage(Math.max(1, s.currentPage - 1))}
        className="rounded-lg border p-2 text-slate-600 hover:bg-slate-50"
      >
        <ChevronLeft size={16} />
      </button>
      <div className="min-w-20 text-center text-xs font-semibold text-slate-600">
        {s.currentPage} / {s.totalPages}
      </div>
      <button
        title="Next page"
        onClick={() => s.setCurrentPage(Math.min(s.totalPages, s.currentPage + 1))}
        className="rounded-lg border p-2 text-slate-600 hover:bg-slate-50"
      >
        <ChevronRight size={16} />
      </button>
      <div className="mx-1 h-6 w-px bg-slate-200" />
      <button
        title="Zoom out"
        onClick={s.zoomOut}
        className="rounded-lg border p-2 text-slate-600 hover:bg-slate-50"
      >
        <Minus size={16} />
      </button>
      <span className="w-12 text-center text-[11px] font-semibold text-slate-500">
        {Math.round(s.scale * 100)}%
      </span>
      <button
        title="Zoom in"
        onClick={s.zoomIn}
        className="rounded-lg border p-2 text-slate-600 hover:bg-slate-50"
      >
        <Plus size={16} />
      </button>
      <button
        title="Rotate preview"
        className="hidden rounded-lg border p-2 text-slate-400 hover:bg-slate-50 sm:block"
      >
        <RotateCw size={16} />
      </button>
      <div className="relative ml-auto hidden lg:block">
        <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
        <input
          value={s.searchQuery}
          onChange={(e) => s.setSearchQuery(e.target.value)}
          placeholder="Search document"
          className="w-48 rounded-lg border bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-teal-500"
        />
      </div>
    </div>
  );
}

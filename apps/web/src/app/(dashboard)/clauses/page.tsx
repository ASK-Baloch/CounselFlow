'use client';
import { useMemo, useState } from 'react';
import { BookOpenText, Copy, Search, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusPill } from '@/components/ui/StatusPill';
import { clauses } from '@/lib/mockData';

export default function ClausesPage() {
  const [query, setQuery] = useState('');
  const filtered = useMemo(
    () =>
      clauses.filter((c) =>
        `${c.category} ${c.title} ${c.text}`.toLowerCase().includes(query.toLowerCase()),
      ),
    [query],
  );
  return (
    <div className="mx-auto max-w-[1400px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Knowledge base"
        title="Clause Library"
        description="Centralize approved fallback language, preferred positions and reusable drafting standards."
        actions={
          <button className="cf-btn-primary">
            <BookOpenText size={16} />
            New clause
          </button>
        }
      />
      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <div className="flex max-w-2xl flex-1 items-center gap-2 rounded-xl border bg-white px-3 py-2.5">
          <Search size={16} className="text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full bg-transparent text-sm outline-none"
            placeholder="Search clause titles, categories or language…"
          />
        </div>
        <button className="cf-btn-secondary">
          <SlidersHorizontal size={15} />
          Category
        </button>
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {filtered.map((c) => (
          <article key={c.title} className="cf-card p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-teal-700">
                  {c.category}
                </div>
                <h2 className="mt-1 font-semibold text-slate-950">{c.title}</h2>
              </div>
              <StatusPill value={c.status} />
            </div>
            <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-600">
              {c.text}
            </p>
            <div className="mt-4 flex items-center justify-between">
              <span className="text-xs text-slate-400">Updated {c.updated}</span>
              <button
                onClick={() => navigator.clipboard?.writeText(c.text)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#123a5a]"
              >
                <Copy size={14} />
                Copy language
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

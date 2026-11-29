import Link from 'next/link';
import { Plus, Search, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusPill } from '@/components/ui/StatusPill';
import { matters } from '@/lib/mockData';

export default function MattersPage() {
  return (
    <div className="mx-auto max-w-[1400px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Matter management"
        title="Matters"
        description="Track contract work, owners, deadlines, document volume and legal risk from one workspace."
        actions={
          <button className="cf-btn-primary">
            <Plus size={16} />
            New matter
          </button>
        }
      />
      <div className="cf-card mt-7 overflow-hidden">
        <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 rounded-xl border bg-slate-50 px-3 py-2.5">
            <Search size={16} className="text-slate-400" />
            <input
              className="w-full bg-transparent text-sm outline-none"
              placeholder="Search matters…"
            />
          </div>
          <button className="cf-btn-secondary">
            <SlidersHorizontal size={15} />
            Filters
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-5 py-3">Matter</th>
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3">Owner</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Risk</th>
                <th className="px-5 py-3">Deadline</th>
                <th className="px-5 py-3">Docs</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {matters.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-4">
                    <Link
                      href="/documents/demo-contract"
                      className="font-semibold text-slate-900 hover:text-teal-700"
                    >
                      {m.name}
                    </Link>
                    <div className="mt-1 text-xs text-slate-400">
                      {m.id} • {m.value}
                    </div>
                  </td>
                  <td className="px-5 py-4 text-slate-600">{m.client}</td>
                  <td className="px-5 py-4 text-slate-600">{m.owner}</td>
                  <td className="px-5 py-4">
                    <StatusPill value={m.status} />
                  </td>
                  <td className="px-5 py-4">
                    <StatusPill value={m.risk} />
                  </td>
                  <td className="px-5 py-4 text-slate-600">{m.deadline}</td>
                  <td className="px-5 py-4 text-slate-600">{m.docs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

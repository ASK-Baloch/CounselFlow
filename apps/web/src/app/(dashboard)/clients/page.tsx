import { Building2, Mail, Plus, Search } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { clients } from '@/lib/mockData';

export default function ClientsPage() {
  return (
    <div className="mx-auto max-w-[1400px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Relationship management"
        title="Clients"
        description="A consolidated view of client portfolios, open matters and contract risk."
        actions={
          <button className="cf-btn-primary">
            <Plus size={16} />
            Add client
          </button>
        }
      />
      <div className="mt-7 flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 max-w-xl">
        <Search size={16} className="text-slate-400" />
        <input
          className="w-full bg-transparent text-sm outline-none"
          placeholder="Search clients…"
        />
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {clients.map((c) => (
          <article key={c.name} className="cf-card p-5">
            <div className="flex items-center justify-between">
              <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#0b1f33] text-white">
                <Building2 size={19} />
              </div>
              <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">
                ACTIVE
              </span>
            </div>
            <h2 className="mt-5 font-semibold text-slate-950">{c.name}</h2>
            <p className="mt-1 text-xs text-slate-500">{c.industry}</p>
            <div className="mt-5 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="font-semibold">{c.matters}</div>
                <div className="text-[10px] text-slate-400">Matters</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="font-semibold">{c.documents}</div>
                <div className="text-[10px] text-slate-400">Docs</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2">
                <div className="font-semibold text-rose-600">{c.openRisk}</div>
                <div className="text-[10px] text-slate-400">Risks</div>
              </div>
            </div>
            <div className="mt-5 border-t pt-4">
              <div className="text-xs font-medium text-slate-700">{c.contact}</div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
                <Mail size={12} />
                {c.email}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

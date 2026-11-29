'use client';
import { AlertTriangle, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import { useDocumentViewerStore } from '@/features/document-viewer/stores/useDocumentViewerStore';
import type { Citation } from '@/types/chat.types';
const risks = [
  {
    sev: 'HIGH',
    title: 'Broad indemnity obligation',
    category: 'Indemnity',
    page: 3,
    desc: 'Indemnity language may create uncapped exposure outside the general liability cap.',
    mitigation: 'Limit indemnity to third-party claims and align it with the liability framework.',
  },
  {
    sev: 'MEDIUM',
    title: 'Termination for convenience',
    category: 'Termination',
    page: 2,
    desc: 'Counterparty may terminate with 60 days notice, which can affect revenue predictability.',
    mitigation: 'Add minimum commitment or termination fee for early convenience termination.',
  },
  {
    sev: 'LOW',
    title: 'Late payment interest',
    category: 'Payment',
    page: 1,
    desc: 'Late undisputed amounts may accrue interest, subject to applicable law.',
    mitigation: 'Confirm the rate and grace period match internal billing policy.',
  },
];
export function RiskAuditDrawer() {
  const jump = useDocumentViewerStore((s) => s.jumpToCitation);
  const go = (page: number) =>
    jump({ pageNumber: page, rawSnippet: 'Risk-related clause', similarityScore: 0.9 } as Citation);
  return (
    <div className="h-full overflow-auto bg-slate-50 p-4">
      <div className="rounded-2xl bg-[#0b1f33] p-5 text-white shadow-lg">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-xs uppercase tracking-[.16em] text-slate-400">
              Overall risk score
            </div>
            <div className="mt-2 flex items-end gap-3">
              <div className="text-5xl font-semibold">68</div>
              <div className="pb-1 text-sm font-medium text-amber-300">Moderate–High</div>
            </div>
          </div>
          <ShieldCheck className="text-teal-300" size={24} />
        </div>
        <div className="mt-5 h-2 rounded-full bg-white/10">
          <div className="h-full w-[68%] rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-400" />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-white/5 p-2">
            <div className="font-semibold">1</div>
            <div className="text-[10px] text-slate-400">High</div>
          </div>
          <div className="rounded-lg bg-white/5 p-2">
            <div className="font-semibold">1</div>
            <div className="text-[10px] text-slate-400">Medium</div>
          </div>
          <div className="rounded-lg bg-white/5 p-2">
            <div className="font-semibold">1</div>
            <div className="text-[10px] text-slate-400">Low</div>
          </div>
        </div>
      </div>
      <div className="mt-4 space-y-3">
        {risks.map((r) => (
          <button
            key={r.title}
            onClick={() => go(r.page)}
            className="w-full rounded-2xl border bg-white p-4 text-left transition hover:border-teal-300 hover:shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {r.category}
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <AlertTriangle size={16} />
                  <span className="text-sm font-semibold">{r.title}</span>
                </div>
              </div>
              <span
                className={`rounded-full px-2 py-1 text-[10px] font-semibold ${r.sev === 'HIGH' ? 'bg-rose-50 text-rose-700' : r.sev === 'MEDIUM' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}
              >
                {r.sev}
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-500">{r.desc}</p>
            <div className="mt-3 rounded-xl bg-slate-50 p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                <CheckCircle2 size={12} />
                Suggested mitigation
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-600">{r.mitigation}</p>
            </div>
            <div className="mt-3 flex items-center gap-1 text-xs font-semibold text-[#123a5a]">
              View source • Page {r.page}
              <ArrowRight size={12} />
            </div>
          </button>
        ))}
      </div>
      <div className="mt-4 text-center text-[10px] text-slate-400">
        Illustrative risk findings for the built-in demo contract.
      </div>
    </div>
  );
}

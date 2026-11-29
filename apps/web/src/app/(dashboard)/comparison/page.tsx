'use client';
import { useState } from 'react';
import { Check, Minus, Sparkles } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';

const rows = [
  ['Payment terms', 'Net 30', 'Net 45', 'changed'],
  ['Termination for convenience', '60 days', '30 days', 'changed'],
  ['Liability cap', '12 months fees', '2× annual fees', 'changed'],
  ['Confidentiality term', '3 years', '3 years', 'same'],
  ['Governing law', 'New York', 'Delaware', 'changed'],
  ['Auto-renewal', 'No', 'Yes — 12 months', 'added'],
];
export default function ComparisonPage() {
  const [ran, setRan] = useState(true);
  return (
    <div className="mx-auto max-w-[1400px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Contract intelligence"
        title="Semantic comparison"
        description="Compare two agreements clause-by-clause and surface material changes before approval."
        actions={
          <button onClick={() => setRan(true)} className="cf-btn-primary">
            <Sparkles size={16} />
            Run comparison
          </button>
        }
      />
      <div className="mt-7 grid gap-4 md:grid-cols-2">
        <div className="cf-card p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Base document
          </div>
          <select className="cf-input mt-3">
            <option>Master Services Agreement v3</option>
            <option>Vendor NDA</option>
          </select>
          <div className="mt-3 text-xs text-slate-500">
            Northstar Systems • 18 pages • Reviewed Sep 12
          </div>
        </div>
        <div className="cf-card p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Compare against
          </div>
          <select className="cf-input mt-3">
            <option>Master Services Agreement v4</option>
            <option>Customer Paper - Draft</option>
          </select>
          <div className="mt-3 text-xs text-slate-500">
            Northstar Systems • 20 pages • Uploaded today
          </div>
        </div>
      </div>
      {ran && (
        <>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="cf-card p-4">
              <div className="text-xs text-slate-500">Material changes</div>
              <div className="mt-1 text-2xl font-semibold">5</div>
            </div>
            <div className="cf-card p-4">
              <div className="text-xs text-slate-500">New obligations</div>
              <div className="mt-1 text-2xl font-semibold">1</div>
            </div>
            <div className="cf-card p-4">
              <div className="text-xs text-slate-500">Unchanged clauses</div>
              <div className="mt-1 text-2xl font-semibold">14</div>
            </div>
          </div>
          <div className="cf-card mt-5 overflow-hidden">
            <div className="border-b px-5 py-4">
              <h2 className="font-semibold">Clause-by-clause differences</h2>
              <p className="mt-1 text-xs text-slate-500">
                Illustrative frontend comparison for the demo workspace.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[800px] text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Clause</th>
                    <th className="px-5 py-3">Version 3</th>
                    <th className="px-5 py-3">Version 4</th>
                    <th className="px-5 py-3">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r[0]}>
                      <td className="px-5 py-4 font-medium">{r[0]}</td>
                      <td className="px-5 py-4 text-slate-600">{r[1]}</td>
                      <td className="px-5 py-4 text-slate-600">{r[2]}</td>
                      <td className="px-5 py-4">
                        {r[3] === 'same' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <Check size={14} />
                            Same
                          </span>
                        ) : r[3] === 'added' ? (
                          <span className="inline-flex items-center gap-1 text-teal-700">
                            <PlusIcon />
                            Added
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <Minus size={14} />
                            Modified
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
function PlusIcon() {
  return (
    <span className="grid h-4 w-4 place-items-center rounded-full bg-teal-100 text-xs">+</span>
  );
}

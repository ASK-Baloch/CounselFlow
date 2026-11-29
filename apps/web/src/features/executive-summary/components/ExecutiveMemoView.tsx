'use client';
import { Download, FileCheck2 } from 'lucide-react';
const memo = `COUNSELFLOW EXECUTIVE MEMO\n\nContract: Master Services Agreement\nParties: Acme Corp / Northstar Systems\nGoverning Law: New York\nEffective Date: January 1, 2026\n\nSUMMARY\nThis agreement establishes a commercial services relationship. Key review points include payment timing, termination rights, confidentiality, indemnity and liability limits.\n\nKEY OBLIGATIONS\n- Pay undisputed invoices within 30 days\n- Maintain confidentiality\n- Provide written notice before termination for breach\n- Comply with agreed data-security obligations\n`;
function exportMemo() {
  const url = URL.createObjectURL(new Blob([memo], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'counselflow-executive-memo.txt';
  a.click();
  URL.revokeObjectURL(url);
}
export function ExecutiveMemoView() {
  return (
    <div className="h-full overflow-auto bg-slate-50 p-5">
      <div className="rounded-2xl border bg-white p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-700">
              <FileCheck2 size={18} />
            </div>
            <div>
              <h3 className="font-semibold">Executive memo</h3>
              <p className="text-xs text-slate-500">Generated review snapshot</p>
            </div>
          </div>
          <button onClick={exportMemo} className="cf-btn-secondary !px-3 !py-2">
            <Download size={14} />
            Export
          </button>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-xl border p-3">
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Contract type</div>
            <div className="mt-1 text-sm font-semibold">Master Services Agreement</div>
          </div>
          <div className="rounded-xl border p-3">
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Governing law</div>
            <div className="mt-1 text-sm font-semibold">New York</div>
          </div>
          <div className="rounded-xl border p-3">
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Effective date</div>
            <div className="mt-1 text-sm font-semibold">Jan 1, 2026</div>
          </div>
          <div className="rounded-xl border p-3">
            <div className="text-[10px] uppercase tracking-wide text-slate-400">Parties</div>
            <div className="mt-1 text-sm font-semibold">Acme / Northstar</div>
          </div>
        </div>
        <section className="mt-5">
          <h4 className="text-sm font-semibold">Business summary</h4>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            This Master Services Agreement establishes a commercial services relationship between
            Acme Corp and Northstar Systems. Key review points include payment timing, termination
            rights, confidentiality, indemnity, liability limits and New York governing law.
          </p>
        </section>
        <section className="mt-5">
          <h4 className="text-sm font-semibold">Key obligations</h4>
          <div className="mt-2 divide-y rounded-xl border">
            {[
              'Pay undisputed invoices within 30 days',
              'Maintain confidentiality of protected information',
              'Provide written notice before termination for breach',
              'Comply with agreed data-security obligations',
            ].map((x) => (
              <div key={x} className="p-3 text-xs leading-5 text-slate-600">
                {x}
              </div>
            ))}
          </div>
        </section>
        <section className="mt-5">
          <h4 className="text-sm font-semibold">Recommended next steps</h4>
          <ol className="mt-2 space-y-2 text-xs leading-5 text-slate-600">
            <li>1. Narrow the indemnity obligation and confirm carve-outs.</li>
            <li>2. Confirm the commercial impact of termination for convenience.</li>
            <li>3. Route high-risk deviations for legal approval.</li>
          </ol>
        </section>
      </div>
    </div>
  );
}

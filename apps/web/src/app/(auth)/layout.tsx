import { CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen grid bg-white lg:grid-cols-[1.05fr_.95fr]">
      <section className="relative hidden overflow-hidden bg-[#071a2b] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-28 -top-28 h-96 w-96 rounded-full bg-teal-400/10 blur-3xl" />
        <div className="absolute -bottom-24 left-20 h-72 w-72 rounded-full bg-blue-400/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-white text-[#0b1f33] font-bold">
            CF
          </div>
          <div>
            <div className="text-xl font-semibold">CounselFlow</div>
            <div className="text-[10px] uppercase tracking-[.2em] text-slate-400">
              Legal Intelligence
            </div>
          </div>
        </div>
        <div className="relative max-w-xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-teal-200">
            <Sparkles size={14} />
            AI-powered legal review workspace
          </div>
          <h1 className="mt-6 text-5xl font-semibold leading-[1.08] tracking-tight">
            Review faster. Verify every answer. Control contract risk.
          </h1>
          <p className="mt-5 max-w-lg text-base leading-7 text-slate-300">
            A professional split-screen workspace for documents, grounded citations, risk auditing,
            semantic comparison and legal operations.
          </p>
          <div className="mt-8 grid gap-3 text-sm text-slate-300 sm:grid-cols-2">
            {[
              'Source-linked AI answers',
              'Contract risk scorecards',
              'Clause comparison',
              'Executive reporting',
            ].map((x) => (
              <div key={x} className="flex items-center gap-2">
                <CheckCircle2 size={15} className="text-teal-300" />
                {x}
              </div>
            ))}
          </div>
        </div>
        <div className="relative flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck size={15} />
          Frontend demo • Local document storage • Next.js 15
        </div>
      </section>
      <section className="flex items-center justify-center p-6 md:p-10">{children}</section>
    </main>
  );
}

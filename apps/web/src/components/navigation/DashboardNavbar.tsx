'use client';

import Link from 'next/link';
import { Bell, Search, ShieldCheck } from 'lucide-react';
import { LogoutButton } from '@/features/auth/components/LogoutButton';
import { useSession } from '@/features/auth/useSession';

const ROLE_LABELS = { admin: 'Administrator', standard: 'Standard user' } as const;

export function DashboardNavbar() {
  const { data } = useSession();
  const initial = data?.user.fullName.trim().charAt(0).toUpperCase() ?? '';
  return (
    <header className="z-30 flex h-16 items-center border-b border-slate-200 bg-white/95 px-4 backdrop-blur md:px-6">
      <Link
        href="/dashboard"
        className="flex min-w-[220px] items-center gap-2.5 font-semibold tracking-tight text-[#0b1f33]"
      >
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#0b1f33] text-white">
          <span className="text-sm font-bold">CF</span>
        </div>
        <div>
          <div className="text-lg leading-5">CounselFlow</div>
          <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-slate-400">
            {data?.workspace.firmName ?? 'Legal Intelligence'}
          </div>
        </div>
      </Link>
      <div className="mx-auto hidden w-full max-w-xl lg:block">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-400">
          <Search size={16} />
          <input
            className="w-full bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400"
            placeholder="Search documents, matters, clients or clauses…"
          />
          <span className="rounded-md border bg-white px-1.5 py-0.5 text-[10px]">⌘K</span>
        </div>
      </div>
      <div className="ml-auto flex items-center gap-2 md:gap-3">
        <div className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 xl:flex">
          <ShieldCheck size={14} />
          Workspace secure
        </div>
        <button
          type="button"
          aria-label="Notifications"
          className="relative grid h-9 w-9 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"
        >
          <Bell size={17} />
        </button>
        {data && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1.5">
            <div className="grid h-7 w-7 place-items-center rounded-lg bg-[#123a5a] text-xs font-semibold text-white">
              {initial}
            </div>
            <div className="hidden text-left sm:block">
              <div className="text-xs font-semibold text-slate-800" data-testid="session-user-name">
                {data.user.fullName}
              </div>
              <div className="text-[10px] text-slate-400">{ROLE_LABELS[data.user.role]}</div>
            </div>
          </div>
        )}
        <LogoutButton />
      </div>
    </header>
  );
}

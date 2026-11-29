'use client';
import { useState } from 'react';
import { CheckCircle2, Circle, Plus, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusPill } from '@/components/ui/StatusPill';
import { tasks as seed } from '@/lib/mockData';

export default function TasksPage() {
  const [items, setItems] = useState(seed);
  const toggle = (id: number) =>
    setItems(items.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t)));
  return (
    <div className="mx-auto max-w-[1200px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Workflow"
        title="Tasks & approvals"
        description="Coordinate legal review work, approvals and due dates without losing context."
        actions={
          <>
            <button className="cf-btn-secondary">
              <SlidersHorizontal size={15} />
              Filter
            </button>
            <button className="cf-btn-primary">
              <Plus size={16} />
              New task
            </button>
          </>
        }
      />
      <div className="mt-7 grid gap-4 sm:grid-cols-3">
        <div className="cf-card p-4">
          <div className="text-xs text-slate-500">Open tasks</div>
          <div className="mt-1 text-2xl font-semibold">
            {items.filter((x) => !x.completed).length}
          </div>
        </div>
        <div className="cf-card p-4">
          <div className="text-xs text-slate-500">Due today</div>
          <div className="mt-1 text-2xl font-semibold text-rose-600">1</div>
        </div>
        <div className="cf-card p-4">
          <div className="text-xs text-slate-500">Completed this week</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-700">9</div>
        </div>
      </div>
      <div className="cf-card mt-5 overflow-hidden">
        <div className="border-b px-5 py-4">
          <h2 className="font-semibold">My queue</h2>
        </div>
        <div className="divide-y">
          {items.map((t) => (
            <div
              key={t.id}
              className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center ${t.completed ? 'bg-slate-50/70' : ''}`}
            >
              <button
                onClick={() => toggle(t.id)}
                className={t.completed ? 'text-emerald-600' : 'text-slate-300'}
              >
                {t.completed ? <CheckCircle2 size={21} /> : <Circle size={21} />}
              </button>
              <div className="flex-1">
                <div
                  className={`font-medium ${t.completed ? 'text-slate-400 line-through' : 'text-slate-900'}`}
                >
                  {t.title}
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  {t.matter} • {t.assignee}
                </div>
              </div>
              <StatusPill value={t.priority} />
              <div className="text-xs font-medium text-slate-500">{t.due}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

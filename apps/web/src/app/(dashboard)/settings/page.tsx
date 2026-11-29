'use client';
import { useState } from 'react';
import { Bell, Building2, KeyRound, Save, ShieldCheck, Users } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
const tabs = [
  ['Workspace', Building2],
  ['Members', Users],
  ['Security', ShieldCheck],
  ['Integrations', KeyRound],
  ['Notifications', Bell],
] as const;
export default function SettingsPage() {
  const [tab, setTab] = useState('Workspace');
  const [saved, setSaved] = useState(false);
  return (
    <div className="mx-auto max-w-[1200px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Administration"
        title="Workspace settings"
        description="Configure your firm profile, review defaults, permissions and integrations."
      />
      <div className="mt-7 grid gap-5 lg:grid-cols-[240px_1fr]">
        <aside className="cf-card h-fit p-2">
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              onClick={() => setTab(name)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm ${tab === name ? 'bg-[#0b1f33] text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
              <Icon size={16} />
              {name}
            </button>
          ))}
        </aside>
        <section className="cf-card p-6">
          <div className="border-b pb-4">
            <h2 className="text-lg font-semibold">{tab}</h2>
            <p className="mt-1 text-xs text-slate-500">
              Demo configuration for the frontend workspace.
            </p>
          </div>
          {tab === 'Workspace' ? (
            <div className="mt-5 grid gap-5 md:grid-cols-2">
              <label className="text-sm font-medium">
                Workspace name
                <input defaultValue="Acme Legal Workspace" className="cf-input mt-2" />
              </label>
              <label className="text-sm font-medium">
                Primary region
                <select className="cf-input mt-2">
                  <option>United States</option>
                  <option>United Kingdom</option>
                  <option>Pakistan</option>
                </select>
              </label>
              <label className="text-sm font-medium">
                Default review mode
                <select className="cf-input mt-2">
                  <option>Grounded contract review</option>
                  <option>Risk audit</option>
                  <option>Executive summary</option>
                </select>
              </label>
              <label className="text-sm font-medium">
                Default governing law
                <select className="cf-input mt-2">
                  <option>New York</option>
                  <option>Delaware</option>
                  <option>England & Wales</option>
                </select>
              </label>
            </div>
          ) : (
            <div className="mt-6 rounded-2xl border border-dashed bg-slate-50 p-8 text-center">
              <div className="text-sm font-semibold">{tab} settings</div>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                This module is represented in the frontend and ready to connect to workspace APIs.
              </p>
            </div>
          )}
          <div className="mt-6 flex items-center gap-3">
            <button
              onClick={() => {
                setSaved(true);
                setTimeout(() => setSaved(false), 1800);
              }}
              className="cf-btn-primary"
            >
              <Save size={15} />
              {saved ? 'Saved' : 'Save changes'}
            </button>
            {saved && (
              <span className="text-xs font-medium text-emerald-700">Settings updated</span>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

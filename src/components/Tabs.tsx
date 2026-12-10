import { useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { pauseAllMedia } from '../lib/format';

export interface TabDef {
  id: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

/**
 * Horizontal tabs. Inactive panels stay mounted (hidden) so a running job,
 * its progress and the chosen files survive switching tabs.
 */
export default function Tabs({ tabs, active: controlled, onChange }: {
  tabs: TabDef[];
  /** Controlled mode: the parent owns the active tab (e.g. to jump to another tab from code) */
  active?: string;
  onChange?: (id: string) => void;
}) {
  const [own, setOwn] = useState(tabs[0]?.id);
  const active = controlled ?? own;
  const setActive = (id: string) => (onChange ? onChange(id) : setOwn(id));

  return (
    <div>
      <div role="tablist" className="mb-5 flex flex-wrap gap-1 border-b border-slate-800">
        {tabs.map(({ id, label, icon: Icon }) => {
          const selected = id === active;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                pauseAllMedia();
                setActive(id);
              }}
              className={[
                '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                selected
                  ? 'border-orange-500 text-orange-400'
                  : 'border-transparent text-slate-400 hover:border-slate-600 hover:text-slate-200',
              ].join(' ')}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          );
        })}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" hidden={t.id !== active}>
          {t.content}
        </div>
      ))}
    </div>
  );
}

import { Download, FileType, Music, Scissors, Subtitles, Wand2, type LucideIcon } from 'lucide-react';

export type PageId = 'download' | 'trim' | 'audio' | 'subtitles' | 'convert' | 'effects';

const NAV_ITEMS: { id: PageId; label: string; icon: LucideIcon }[] = [
  { id: 'download', label: 'הורדת סרטונים', icon: Download },
  { id: 'trim', label: 'חיתוך', icon: Scissors },
  { id: 'audio', label: 'אודיו', icon: Music },
  { id: 'subtitles', label: 'כתוביות', icon: Subtitles },
  { id: 'convert', label: 'המרה', icon: FileType },
  { id: 'effects', label: 'אפקטים', icon: Wand2 },
];

interface SidebarProps {
  active: PageId;
  onNavigate: (page: PageId) => void;
}

export default function Sidebar({ active, onNavigate }: SidebarProps) {
  return (
    <aside className="w-60 shrink-0 border-e border-slate-800 bg-slate-950/40 p-3">
      <nav className="flex flex-col gap-1">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = id === active;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={isActive ? 'page' : undefined}
              className={[
                'relative flex items-center gap-3 rounded-lg border-s-4 border-transparent px-3 py-2.5 text-start text-sm font-medium transition-colors',
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                isActive
                  ? 'bg-orange-500/10 text-orange-400'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white',
              ].join(' ')}
            >
              {/* Green active marker on the start (right, in RTL) edge */}
              {isActive && (
                <span aria-hidden="true" className="absolute inset-y-0 start-0 w-[3px] rounded-full bg-accent" />
              )}
              <Icon className="h-5 w-5 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
}

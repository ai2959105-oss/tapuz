import { Settings } from 'lucide-react';
import logo from '../assets/logo.png';

export default function Header() {
  return (
    <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-950/60 px-6">
      <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight">
        <img src={logo} alt="Tapuz" className="h-10 w-10 object-contain" draggable={false} />
        <span>
          <span className="text-brand">Tapuz</span>
          <span className="text-slate-300"> — עורך וידאו</span>
        </span>
      </h1>

      {/* justify-between in RTL puts this on the left */}
      <button
        type="button"
        title="הגדרות"
        aria-label="הגדרות"
        className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-orange-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      >
        <Settings className="h-5 w-5" />
      </button>
    </header>
  );
}

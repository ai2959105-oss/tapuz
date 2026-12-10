import { useState } from 'react';
import Header from './components/Header';
import Sidebar, { type PageId } from './components/Sidebar';
import Download from './pages/Download';
import Trim from './pages/Trim';
import Audio from './pages/Audio';
import Subtitles from './pages/Subtitles';
import Convert from './pages/Convert';
import Effects from './pages/Effects';
import { pauseAllMedia } from './lib/format';

const PAGES: Record<PageId, () => JSX.Element> = {
  download: Download,
  trim: Trim,
  audio: Audio,
  subtitles: Subtitles,
  convert: Convert,
  effects: Effects,
};

export default function App() {
  const [page, setPage] = useState<PageId>('download');

  const navigate = (next: PageId) => {
    pauseAllMedia();
    setPage(next);
  };

  return (
    <div dir="rtl" className="flex h-full flex-col bg-slate-900">
      <Header />

      <div className="flex min-h-0 flex-1">
        {/* In RTL the first flex child sits on the right */}
        <Sidebar active={page} onNavigate={navigate} />
        <main className="flex-1 overflow-y-auto p-8">
          {/* All pages stay mounted so running jobs, chosen files and progress survive navigation */}
          {(Object.keys(PAGES) as PageId[]).map((id) => {
            const Page = PAGES[id];
            return (
              <div key={id} hidden={id !== page} className="h-full">
                <Page />
              </div>
            );
          })}
        </main>
      </div>

      <footer className="border-t border-slate-800 bg-slate-950/60 px-6 py-2 text-center text-xs text-slate-400">
        © 2026 <bdi lang="ar">محمد خليل</bdi> — כל הזכויות שמורות
      </footer>
    </div>
  );
}

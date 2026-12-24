import { Search, Settings } from 'lucide-react';
import { formatShortClock } from '../utils/deskLogic';
import { NovaLogo } from './NovaLogo';

interface TopHeaderProps {
  now: Date;
  onOpenSettings: () => void;
  onOpenQuickAdd: () => void;
}

export function TopHeader({ now, onOpenSettings, onOpenQuickAdd }: TopHeaderProps) {
  const shortClock = formatShortClock(now);

  return (
    <header className="header-fade animate-card-in sticky top-0 z-30 px-3 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] sm:px-6 md:hidden">
      <div className="liquid-glass mx-auto flex h-[54px] max-w-[1380px] items-center justify-between gap-2 rounded-2xl px-3.5 sm:h-[58px] sm:px-5">
        <a
          href="#top"
          className="inline-flex min-h-[44px] items-center gap-2 text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700"
        >
          <NovaLogo className="h-[18px] w-auto text-slate-900" />
          <span>Nova Hub</span>
        </a>

        <div className="flex items-center gap-1.5 shrink-0">
          <time
            dateTime={now.toISOString()}
            className="mr-1 font-mono text-xs font-medium text-slate-800 tabular-nums whitespace-nowrap"
          >
            {shortClock}
          </time>
          <button
            type="button"
            onClick={onOpenQuickAdd}
            aria-label="Search and quick add"
            className="inline-flex items-center justify-center rounded-xl bg-white/80 text-slate-700 transition-all hover:bg-white hover:text-slate-900 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-haspopup="dialog"
            aria-label="Settings"
            className="inline-flex items-center justify-center rounded-xl bg-white/80 text-slate-700 transition-all hover:bg-white hover:text-slate-900 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}

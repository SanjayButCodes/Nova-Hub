import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}

/** The dashed "nothing here yet" box used by the cards. */
export function EmptyState({ icon, title, hint, action, className = 'mt-4' }: EmptyStateProps) {
  return (
    <div className={`animate-card-in rounded-2xl border border-dashed border-slate-300/80 bg-white/45 p-5 text-center ${className}`}>
      <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-white/80 text-slate-600">
        {icon}
      </div>
      <p className="mt-2.5 text-sm font-medium text-slate-800">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-xs text-xs leading-snug text-slate-600">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

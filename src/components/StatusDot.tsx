interface StatusDotProps {
  online: boolean;
  className?: string;
}

/** A small status light; when online a soft ring pulses around it (stopped when motion is off). */
export function StatusDot({ online, className = '' }: StatusDotProps) {
  return (
    <span aria-hidden="true" className={`relative inline-flex h-2 w-2 shrink-0 ${className}`}>
      {online && (
        <span className="status-dot-ping absolute inset-0 rounded-full bg-emerald-500" />
      )}
      <span
        className={`relative inline-block h-2 w-2 rounded-full ${
          online ? 'bg-emerald-600' : 'bg-slate-400'
        }`}
      />
    </span>
  );
}

import { useState } from 'react';
import { LogOut } from 'lucide-react';
import type { AuthUser } from '../../types/hub';
import { DANGER_BUTTON, Panel, Row, SMALL_BUTTON } from './primitives';

interface AccountSectionProps {
  user: AuthUser;
  isDemo: boolean;
  googleLinked: boolean;
  googleConfigured: boolean;
  onReconnectGoogle: () => void;
  onSignOut: () => void;
}

export function AccountSection({
  user,
  isDemo,
  googleLinked,
  googleConfigured,
  onReconnectGoogle,
  onSignOut,
}: AccountSectionProps) {
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  const googleText = isDemo
    ? 'Demo mode, sample calendar and tasks'
    : googleLinked
      ? 'Calendar and Tasks are connected'
      : googleConfigured
        ? 'Not connected. Calendar and Tasks need permission'
        : 'Google keys are missing on the server';

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <p className="truncate text-sm font-semibold text-slate-900">{user.name || 'Signed in'}</p>
        <p className="truncate text-xs text-slate-600">{user.email}</p>
      </Panel>
      <Panel>
        <Row label="Google" hint={googleText}>
          {!isDemo && (
            <button type="button" onClick={onReconnectGoogle} className={SMALL_BUTTON}>
              {googleLinked ? 'Re-link' : 'Connect'}
            </button>
          )}
        </Row>
      </Panel>
      {confirmSignOut ? (
        <div role="alertdialog" aria-label="Confirm sign out" className="ns-pop flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">
          <p className="text-xs font-medium text-red-900">
            Sign out of Nova Hub on this device? Your Nova keeps its saved alarms and keeps working.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onSignOut} className={DANGER_BUTTON}>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
            <button type="button" onClick={() => setConfirmSignOut(false)} className={SMALL_BUTTON}>
              Stay signed in
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmSignOut(true)}
          className="inline-flex min-h-[44px] w-fit items-center gap-1.5 rounded-xl px-1 text-xs font-semibold text-red-700 hover:text-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </button>
      )}
    </div>
  );
}

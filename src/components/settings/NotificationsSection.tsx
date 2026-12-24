import { Bell, BellRing, Check } from 'lucide-react';
import type { PushNotificationConfig } from '../../types/hub';
import { Panel, PRIMARY_BUTTON, Row, SMALL_BUTTON, Switch } from './primitives';

interface NotificationsSectionProps {
  pushConfig: PushNotificationConfig;
  statusNotice: string | null;
  onEnable: () => void;
  onUpdate: (next: PushNotificationConfig) => void;
  onTest: () => void;
}

export function NotificationsSection({
  pushConfig,
  statusNotice,
  onEnable,
  onUpdate,
  onTest,
}: NotificationsSectionProps) {
  const permission = pushConfig.permissionState;
  const hint =
    permission === 'granted'
      ? 'On while Nova Hub is open'
      : permission === 'denied'
        ? 'Blocked. Allow notifications for this site in your browser settings, then reload.'
        : permission === 'unsupported'
          ? 'Not supported in this browser'
          : 'Off';

  return (
    <div className="flex flex-col gap-3">
      <Panel className="flex flex-col gap-3">
        <Row label="Browser alerts" hint={hint}>
          {permission === 'default' && (
            <button type="button" onClick={onEnable} className={PRIMARY_BUTTON}>
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              Turn on
            </button>
          )}
          {permission === 'granted' && <Check className="h-4 w-4 text-emerald-700" aria-label="Allowed" />}
        </Row>
        {permission === 'granted' && (
          <button type="button" onClick={onTest} className={`${SMALL_BUTTON} w-fit`}>
            <BellRing className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
            Send a test alert
          </button>
        )}
      </Panel>
      <Panel>
        <Row label="Event and alarm reminders" hint="A heads-up 5 minutes before events, and when an alarm rings">
          <Switch
            checked={pushConfig.remindersEnabled}
            label="Event and alarm reminders"
            onChange={(next) => onUpdate({ ...pushConfig, remindersEnabled: next })}
          />
        </Row>
      </Panel>
      <p aria-live="polite" className="min-h-[1rem] px-1 text-xs text-slate-600">
        {statusNotice ?? 'Alerts show while Nova Hub is open in this browser.'}
      </p>
    </div>
  );
}

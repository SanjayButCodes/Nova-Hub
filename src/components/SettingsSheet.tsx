import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Bell, ChevronDown, ChevronLeft, HardDriveUpload, Info, Palette, Sparkles, UserRound, Wifi, X } from 'lucide-react';
import type { AuthUser, NovaDeviceStatus, PushNotificationConfig } from '../types/hub';
import { SETTINGS_SECTIONS, type SettingsSectionId } from '../utils/settingsNav';
import { THEME_LABELS, type ThemePref } from '../utils/theme';
import { DevicePairingCard } from './DevicePairingCard';
import { AboutSection } from './settings/AboutSection';
import { AccountSection } from './settings/AccountSection';
import { AiSuggestionsSection } from './settings/AiSuggestionsSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { FirmwareSection } from './settings/FirmwareSection';
import { NotificationsSection } from './settings/NotificationsSection';
import { useDialogFocus } from './useDialogFocus';
import { version as APP_VERSION } from '../../package.json';

interface SettingsSheetProps {
  open: boolean;
  section: SettingsSectionId;
  onSectionChange: (id: SettingsSectionId) => void;
  onClose: () => void;
  user: AuthUser;
  isDemo: boolean;
  googleLinked: boolean;
  googleConfigured: boolean;
  aiEnabled: boolean;
  themePref: ThemePref;
  onThemePref: (pref: ThemePref) => void;
  animationsEnabled: boolean;
  onToggleAnimations: (enabled: boolean) => void;
  pushConfig: PushNotificationConfig;
  pushStatusNotice: string | null;
  onEnablePushAlerts: () => void;
  onUpdatePushConfig: (next: PushNotificationConfig) => void;
  onTestPushAlert: () => void;
  novaStatus: NovaDeviceStatus;
  onReconnectGoogle: () => void;
  onSignOut: () => void;
  briefingPreferences: string;
  onBriefingPreferences: (next: string) => void;
  onRefreshBriefing: () => void;
  isRefreshingBriefing: boolean;
  lastBriefingTapMs: number | null;
  onRequestFirmwareUpdate: (targetVersion: string | null, force: boolean) => Promise<string | null>;
}

const SECTION_META: Record<SettingsSectionId, { icon: typeof Bell; description: string }> = {
  account: { icon: UserRound, description: 'Who is signed in and how Google is connected.' },
  nova: { icon: Wifi, description: 'Server address and device token for your Nova, plus setup steps.' },
  notifications: { icon: Bell, description: 'Alerts in this browser for events and alarms.' },
  appearance: { icon: Palette, description: 'Light or dark theme and motion.' },
  ai: { icon: Sparkles, description: 'Tell the AI what to focus on in your daily briefing.' },
  firmware: { icon: HardDriveUpload, description: 'Update the software running on your Nova over Wi-Fi.' },
  about: { icon: Info, description: 'Version, connection summary and privacy.' },
};

function useIsWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

export function SettingsSheet(props: SettingsSheetProps) {
  const { open, section, onSectionChange, onClose, novaStatus } = props;
  const panelRef = useRef<HTMLDivElement>(null);
  const wide = useIsWide();
  const [openIds, setOpenIds] = useState<ReadonlySet<SettingsSectionId>>(() => new Set([section]));

  useDialogFocus(open, panelRef, onClose);

  useEffect(() => {
    if (!open) {
      setOpenIds(new Set());
      return;
    }
    setOpenIds((prev) => new Set(prev).add(section));
  }, [open, section]);

  // A deep link or a newly opened accordion section scrolls into view on narrow screens.
  useEffect(() => {
    if (!open || wide || section === 'account') return;
    const id = window.requestAnimationFrame(() => {
      document.getElementById(`settings-section-${section}`)?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, wide, section]);

  if (!open) return null;

  const closeAndSignOut = () => {
    onClose();
    props.onSignOut();
  };

  const renderBody = (id: SettingsSectionId): ReactNode => {
    switch (id) {
      case 'account':
        return (
          <AccountSection
            user={props.user}
            isDemo={props.isDemo}
            googleLinked={props.googleLinked}
            googleConfigured={props.googleConfigured}
            onReconnectGoogle={props.onReconnectGoogle}
            onSignOut={closeAndSignOut}
          />
        );
      case 'nova':
        return (
          <DevicePairingCard
            novaStatus={novaStatus}
            googleLinked={props.googleLinked}
            isDemo={props.isDemo}
            onReconnectGoogle={props.onReconnectGoogle}
          />
        );
      case 'notifications':
        return (
          <NotificationsSection
            pushConfig={props.pushConfig}
            statusNotice={props.pushStatusNotice}
            onEnable={props.onEnablePushAlerts}
            onUpdate={props.onUpdatePushConfig}
            onTest={props.onTestPushAlert}
          />
        );
      case 'appearance':
        return (
          <AppearanceSection
            themePref={props.themePref}
            onThemePref={props.onThemePref}
            animationsEnabled={props.animationsEnabled}
            onToggleAnimations={props.onToggleAnimations}
          />
        );
      case 'ai':
        return (
          <AiSuggestionsSection
            value={props.briefingPreferences}
            onChange={props.onBriefingPreferences}
            aiEnabled={props.aiEnabled}
            isRefreshing={props.isRefreshingBriefing}
            lastRefreshTapMs={props.lastBriefingTapMs}
            onRefresh={props.onRefreshBriefing}
          />
        );
      case 'firmware':
        return <FirmwareSection novaStatus={novaStatus} onRequestUpdate={props.onRequestFirmwareUpdate} />;
      case 'about':
        return (
          <AboutSection
            isDemo={props.isDemo}
            aiEnabled={props.aiEnabled}
            novaStatus={novaStatus}
            onGoToSection={onSectionChange}
          />
        );
    }
  };

  const summaries: Record<SettingsSectionId, string> = {
    account: props.user.email,
    nova: novaStatus.isOnline ? 'Online' : novaStatus.lastSeenAt ? 'Offline' : 'Not set up',
    notifications: props.pushConfig.permissionState === 'granted' ? 'On' : 'Off',
    appearance: THEME_LABELS[props.themePref],
    ai: props.briefingPreferences ? `${props.briefingPreferences.length}/400` : 'Default',
    firmware: novaStatus.firmwareVersion ?? 'Unknown version',
    about: APP_VERSION,
  };

  const toggleAccordion = (id: SettingsSectionId) => {
    if (openIds.has(id)) {
      setOpenIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } else {
      onSectionChange(id);
    }
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = SETTINGS_SECTIONS.findIndex((s) => s.id === section);
    let next = index;
    if (e.key === 'ArrowDown') next = (index + 1) % SETTINGS_SECTIONS.length;
    else if (e.key === 'ArrowUp') next = (index - 1 + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = SETTINGS_SECTIONS.length - 1;
    else return;
    e.preventDefault();
    const target = SETTINGS_SECTIONS[next].id;
    onSectionChange(target);
    window.requestAnimationFrame(() => document.getElementById(`settings-tab-${target}`)?.focus());
  };

  const active = SETTINGS_SECTIONS.find((s) => s.id === section) ?? SETTINGS_SECTIONS[0];
  const ActiveIcon = SECTION_META[active.id].icon;

  return (
    <div
      className={`fixed inset-0 z-[55] ${wide ? 'flex items-center justify-center bg-slate-900/35 p-6 backdrop-blur-xs' : ''}`}
      role="presentation"
      onMouseDown={wide ? onClose : undefined}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(e) => e.stopPropagation()}
        className={`liquid-popover flex min-h-0 flex-col overflow-hidden ${
          wide
            ? 'animate-origin-menu h-[min(800px,calc(100dvh-3rem))] w-[min(1040px,100%)] origin-center rounded-3xl'
            : 'h-full w-full'
        }`}
      >
        <header
          className={`flex shrink-0 items-center gap-2 border-b border-slate-200/60 ${
            wide ? 'px-6 py-4' : 'px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]'
          }`}
        >
          {!wide && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-800 hover:bg-white/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <h2 id="settings-title" className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-slate-900">
            Settings
          </h2>
          {wide && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-white/70 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </header>

        {wide ? (
          <div className="flex min-h-0 flex-1">
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="Settings sections"
              onKeyDown={onTabKeyDown}
              className="flex w-[240px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-slate-200/60 p-3"
            >
              {SETTINGS_SECTIONS.map((s) => {
                const Icon = SECTION_META[s.id].icon;
                const selected = s.id === section;
                return (
                  <button
                    key={s.id}
                    id={`settings-tab-${s.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls="settings-panel"
                    tabIndex={selected ? 0 : -1}
                    onClick={() => onSectionChange(s.id)}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-3.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                      selected ? 'liquid-pill font-semibold text-blue-700' : 'font-medium text-slate-700 hover:bg-white/55 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{s.label}</span>
                  </button>
                );
              })}
            </div>
            <div
              id="settings-panel"
              role="tabpanel"
              aria-labelledby={`settings-tab-${active.id}`}
              className="min-w-0 flex-1 overflow-y-auto overscroll-contain"
            >
              <div className="mx-auto w-full max-w-[720px] px-8 py-6">
                <div className="mb-5 flex items-start gap-3">
                  <ActiveIcon className="mt-1 h-5 w-5 shrink-0 text-slate-700" aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="text-xl font-semibold tracking-tight text-slate-900">{active.label}</h3>
                    <p className="mt-0.5 text-sm text-slate-600">{SECTION_META[active.id].description}</p>
                  </div>
                </div>
                {renderBody(active.id)}
              </div>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2.5 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3">
              {SETTINGS_SECTIONS.map((s) => {
                const Icon = SECTION_META[s.id].icon;
                const expanded = openIds.has(s.id);
                return (
                  <section
                    key={s.id}
                    id={`settings-section-${s.id}`}
                    aria-labelledby={`settings-head-${s.id}`}
                    className="min-w-0 rounded-2xl border border-slate-200/60 bg-slate-100/60"
                  >
                    <h3>
                      <button
                        id={`settings-head-${s.id}`}
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`settings-body-${s.id}`}
                        onClick={() => toggleAccordion(s.id)}
                        className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                      >
                        <Icon className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-slate-900">{s.label}</span>
                          {!expanded && (
                            <span className="block truncate text-xs text-slate-600">{summaries[s.id]}</span>
                          )}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-slate-600 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </h3>
                    {expanded && (
                      <div id={`settings-body-${s.id}`} className="px-3.5 pb-4 pt-1">
                        <p className="mb-3 text-xs text-slate-600">{SECTION_META[s.id].description}</p>
                        {renderBody(s.id)}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

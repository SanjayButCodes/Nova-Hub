import { useEffect, useState } from 'react';
import { ExternalLink, Info, Share, ShieldCheck, Smartphone } from 'lucide-react';
import { version as APP_VERSION } from '../../../package.json';
import { fetchDeviceInfo } from '../../services/esp32CommandBridge';
import { API_BASE, isNativeApp } from '../../services/api';
import type { NovaDeviceStatus } from '../../types/hub';
import { describeAge } from '../../utils/friendlyError';
import type { SettingsSectionId } from '../../utils/settingsNav';
import { NovaLogo } from '../NovaLogo';
import { StatusDot } from '../StatusDot';
import { Panel, SMALL_BUTTON } from './primitives';

interface AboutSectionProps {
  isDemo: boolean;
  aiEnabled: boolean;
  novaStatus: NovaDeviceStatus;
  onGoToSection: (id: SettingsSectionId) => void;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="shrink-0 text-xs text-slate-600">{label}</dt>
      <dd className="min-w-0 break-all text-xs font-medium text-slate-900 sm:text-right">{children}</dd>
    </div>
  );
}

function installHint(): { standalone: boolean; text: string } {
  if (typeof window === 'undefined') return { standalone: false, text: '' };
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const ua = navigator.userAgent;
  const text = /iphone|ipad|ipod/i.test(ua)
    ? 'In Safari tap Share, then "Add to Home Screen".'
    : /android/i.test(ua)
      ? 'In Chrome open the menu, then tap "Install app" or "Add to Home screen".'
      : 'In Chrome or Edge, use the install icon in the address bar, or the browser menu > "Install Nova Hub".';
  return { standalone, text };
}

export function AboutSection({ isDemo, aiEnabled, novaStatus, onGoToSection }: AboutSectionProps) {
  const native = isNativeApp();
  const [serverUrl, setServerUrl] = useState<string>(() => (native ? API_BASE : window.location.origin));

  useEffect(() => {
    // The app always talks to its configured server, not to the address the server reports for itself.
    if (native) return;
    let cancelled = false;
    void fetchDeviceInfo().then((info) => {
      if (!cancelled && info) setServerUrl(info.lanUrls[0] ?? info.serverUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [native]);

  const install = installHint();
  const lastSeen = novaStatus.lastSeenAt
    ? describeAge((Date.now() - new Date(novaStatus.lastSeenAt).getTime()) / 1000)
    : 'Never';
  const buildLabel = `${import.meta.env.PROD ? 'Production' : 'Development'} build${isDemo ? ', demo mode' : ''}`;

  return (
    <div className="flex flex-col gap-3">
      <Panel className="flex items-center gap-3.5">
        <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-100">
          <NovaLogo className="h-6 w-auto text-slate-900" />
        </span>
        <div className="min-w-0">
          <p className="text-base font-semibold tracking-tight text-slate-900">Nova Hub</p>
          <p className="text-xs text-slate-600">
            Version <span className="font-mono font-medium text-slate-900">{APP_VERSION}</span>
          </p>
          <p className="text-xs text-slate-600">{buildLabel}</p>
        </div>
      </Panel>

      <Panel>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Connection</h4>
        <dl className="mt-2.5 flex flex-col gap-2">
          <Fact label="Server">
            <span className="font-mono">{serverUrl}</span>
          </Fact>
          <Fact label="Nova firmware">
            <span className="font-mono">{novaStatus.firmwareVersion ?? 'Unknown'}</span>
          </Fact>
          <Fact label="Nova status">
            <span className="inline-flex items-center gap-1.5">
              <StatusDot online={novaStatus.isOnline} />
              {novaStatus.isOnline ? 'Online' : 'Offline'}
            </span>
          </Fact>
          <Fact label="Last seen">{lastSeen}</Fact>
        </dl>
      </Panel>

      {!native && (
        <Panel className="flex items-start gap-3">
          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900">Install as an app</p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
              {install.standalone ? 'Nova Hub is installed on this device.' : install.text}
              {!install.standalone && /iphone|ipad|ipod/i.test(navigator.userAgent) && (
                <Share className="ml-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
              )}
            </p>
          </div>
        </Panel>
      )}

      <Panel className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">Your data</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
            Nova Hub runs on your own computer. Your settings, alarms and habits are saved there, and Wi-Fi passwords are
            not part of the saved settings.{' '}
            {aiEnabled
              ? 'Smart briefings send event, task and habit titles plus the weather to Google Gemini.'
              : 'Smart briefings are off, so nothing is sent to an AI service.'}
          </p>
        </div>
      </Panel>

      <Panel>
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Links</h4>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button type="button" onClick={() => onGoToSection('nova')} className={SMALL_BUTTON}>
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            Nova setup help
          </button>
          <button type="button" onClick={() => onGoToSection('firmware')} className={SMALL_BUTTON}>
            Nova firmware
          </button>
          {!isDemo && (
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noopener noreferrer"
              className={SMALL_BUTTON}
            >
              Google permissions
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
        <p className="mt-2.5 text-xs text-slate-600">
          Quick add: <span className="font-mono text-slate-900">Ctrl/Cmd + K</span>
        </p>
      </Panel>
    </div>
  );
}

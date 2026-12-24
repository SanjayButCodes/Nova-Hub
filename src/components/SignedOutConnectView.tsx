import { NovaLogo } from './NovaLogo';

interface SignedOutConnectViewProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  isCheckingAuth?: boolean;
  animationsEnabled?: boolean;
  notice: string | null;
  demo?: boolean;
  googleConfigured?: boolean;
}

export function SignedOutConnectView({
  onSignIn,
  isSigningIn,
  isCheckingAuth = false,
  animationsEnabled = true,
  notice,
  demo = false,
  googleConfigured = true,
}: SignedOutConnectViewProps) {
  const canSignIn = demo || googleConfigured;

  return (
    <div className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden px-4 py-6">
      {/* Soft Neutral Drifting Mist Backdrop */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="animate-orb-slow absolute -left-24 -top-24 h-80 w-80 rounded-full bg-slate-300/25 blur-3xl sm:h-[420px] sm:w-[420px]" />
        <div className="animate-orb-slow-alt absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-slate-200/35 blur-3xl sm:h-[420px] sm:w-[420px]" />
        <div className="animate-orb-slow absolute left-1/2 top-1/3 h-64 w-64 -translate-x-1/2 rounded-full bg-sky-200/10 blur-3xl" />
      </div>

      {/* Center Single-Screen Liquid Prism Sign-In */}
      <main className="relative z-10 w-full max-w-md">
        <div className="liquid-glass-prism animate-startup-stage relative w-full overflow-hidden rounded-[32px] px-6 py-9 text-center sm:px-9 sm:py-11">
          {/* Specular Light Sheen */}
          <div
            aria-hidden="true"
            className="animate-sheen-once pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent"
          />

          {/* Unboxed Nova Mark with Animated Googly Eyes on Login Screen */}
          <div className="relative mx-auto mb-5 inline-flex items-center justify-center p-2">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full bg-radial from-white/80 via-white/25 to-transparent blur-md"
            />
            <NovaLogo
              showEyes
              animatedEyes={animationsEnabled}
              label="Nova Hub"
              className="relative h-12 w-auto text-slate-900/90 drop-shadow-[0_2px_6px_rgba(15,23,42,0.08)]"
            />
          </div>

          <h1 className="animate-card-in animate-delay-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
            Welcome to Nova Hub
          </h1>

          {demo && (
            <p className="animate-card-in animate-delay-2 mt-3 text-sm text-slate-600">
              Demo mode: sample calendar and tasks, no Google account needed.
            </p>
          )}

          {!canSignIn && (
            <div
              role="status"
              className="animate-card-in mt-5 rounded-2xl border border-slate-200/90 bg-white/70 px-4 py-3 text-left text-xs text-slate-700"
            >
              <p className="font-semibold text-slate-900">Google sign-in is not set up yet</p>
              <p className="mt-1">
                Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the .env file and restart the
                server (README, step 2). To look around first, set DEMO_MODE=true.
              </p>
            </div>
          )}

          {notice && (
            <div
              role="alert"
              className="animate-card-in mt-5 rounded-2xl border border-amber-200/90 bg-amber-50/90 px-4 py-3 text-left text-xs font-medium text-amber-900"
            >
              {notice}
            </div>
          )}

          <div className="animate-card-in animate-delay-3 mt-7">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn || isCheckingAuth || !canSignIn}
              className="gsi-material-button group relative w-full overflow-hidden"
              aria-label={demo ? 'Open the demo' : 'Sign in with Google'}
            >
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon" aria-hidden="true">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {isCheckingAuth
                    ? 'Preparing Nova Hub...'
                    : isSigningIn
                      ? 'Signing in...'
                      : demo
                        ? 'Open the demo'
                        : 'Sign in with Google'}
                </span>
              </div>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}

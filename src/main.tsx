import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import './styles/controls.css';
import { bootstrapNative } from './native/bootstrap.ts';
import { isNativeApp } from './services/api.ts';
import { applyTheme, loadThemePref, resolveTheme } from './utils/theme.ts';

// Before the first render, so a dark page never flashes white.
applyTheme(
  resolveTheme(loadThemePref(), Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)),
);

async function start() {
  if (isNativeApp()) {
    // The saved sign-in must be loaded before App asks the server who you are.
    await bootstrapNative().catch(() => undefined);
  }
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  );
}

void start();

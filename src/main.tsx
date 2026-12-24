import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { applyTheme, loadThemePref, resolveTheme } from './utils/theme.ts';

// Before the first render, so a dark page never flashes white.
applyTheme(
  resolveTheme(loadThemePref(), Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)),
);

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { createApp } from './app';
import { loadConfig, loadEnvFile } from './config';
import { checkDataDir, checkEnv, formatEnvReport } from './env';
import { createShutdown } from './lifecycle';
import { isHostedUrl, lanAddresses } from './util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
loadEnvFile();

const production = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
const report = checkEnv(process.env, production);
if (report.errors.length > 0) {
  console.error(`\n${formatEnvReport(report)}\n`);
  process.exit(1);
}
if (report.warnings.length > 0) console.log(`\n${formatEnvReport(report)}`);

const cfg = loadConfig(process.env, root);
const dataProblem = checkDataDir(cfg.dataDir);
if (dataProblem) {
  console.error(`\nNova Hub cannot start.\n\n  ERROR  ${dataProblem}\n`);
  process.exit(1);
}

const httpServer = http.createServer();

async function mountClient(app: Express): Promise<void> {
  if (!cfg.production) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root,
      appType: 'spa',
      server: { middlewareMode: true, hmr: { server: httpServer } },
    });
    app.use(vite.middlewares);
    return;
  }

  if (!fs.existsSync(path.join(cfg.distDir, 'index.html'))) {
    console.error('The web app is not built yet. Run "npm run build" first, then "npm start".');
    process.exit(1);
  }
  // Built files carry a hash in their name, so they can be kept for a year. The page itself must be checked every time.
  app.use(
    express.static(cfg.distDir, {
      index: false,
      setHeaders(res, file) {
        const hashed = file.includes(`${path.sep}assets${path.sep}`);
        res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );
  app.get('/{*splat}', (req, res) => {
    if (req.path.startsWith('/assets/')) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(cfg.distDir, 'index.html'));
  });
}

const { app, store } = await createApp(cfg, { mountClient, requestLog: (line) => console.log(line) });
httpServer.on('request', app);
// The ESP32 reuses one connection for its regular check-ins, and a reverse proxy keeps its upstream connections for
// up to two minutes. Staying open longer than both stops the "connection reset" race on an idle connection.
httpServer.keepAliveTimeout = 125_000;
httpServer.headersTimeout = 126_000;

httpServer.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${cfg.port} is already in use. Stop the other program, or set PORT to a free number in .env.\n`);
  } else if (err.code === 'EACCES') {
    console.error(`\nNot allowed to use port ${cfg.port}. Choose a number above 1024 with PORT.\n`);
  } else {
    console.error('\nThe server could not start:', err.message, '\n');
  }
  process.exit(1);
});

httpServer.listen(cfg.port, '0.0.0.0', () => {
  console.log(`\nNova Hub is running (${cfg.production ? 'production' : 'development'} mode)`);
  console.log(`  Open it:        ${cfg.appUrl}`);
  if (isHostedUrl(cfg.appUrl)) {
    console.log(`  ESP32 address:  ${cfg.appUrl}   (works from any Wi-Fi)`);
  } else {
    for (const ip of lanAddresses()) {
      console.log(`  ESP32 address:  http://${ip}:${cfg.port}   (same Wi-Fi as this computer)`);
    }
  }
  if (cfg.demoMode) console.log('\n  DEMO_MODE is on: sample calendar and tasks, no Google account needed.');
  console.log('');
});

const shutdown = createShutdown({
  server: httpServer,
  flush: () => store.flush(),
  exit: (code) => process.exit(code),
  log: (message) => console.log(message),
});
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// A bug in one request must not take the server (and the Nova's check-ins) down; the failure is logged.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled error:', reason instanceof Error ? reason.message : reason);
});

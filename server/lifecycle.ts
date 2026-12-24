export interface ShutdownDeps {
  server: {
    close(callback?: (err?: Error) => void): unknown;
    closeIdleConnections?(): void;
    closeAllConnections?(): void;
  };
  /** Writes pending user changes to disk. */
  flush: () => void;
  exit: (code: number) => void;
  log?: (message: string) => void;
  /** How long open connections get to finish before they are cut. */
  graceMs?: number;
}

/**
 * Returns the function to call on SIGTERM/SIGINT: save the data, stop taking new connections,
 * close the idle keep-alive connections of the ESP32 and browsers, save again (requests that were still
 * running may have changed something), then exit. Calling it twice does nothing.
 */
export function createShutdown({ server, flush, exit, log = () => {}, graceMs = 5000 }: ShutdownDeps) {
  let started = false;

  const save = () => {
    try {
      flush();
    } catch (err) {
      log(`Could not save data: ${err instanceof Error ? err.message : err}`);
    }
  };

  return (signal: string): void => {
    if (started) return;
    started = true;
    log(`${signal} received: saving data and shutting down.`);
    save();

    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      save();
      exit(0);
    }, graceMs);
    timer.unref();

    server.close(() => {
      clearTimeout(timer);
      save();
      exit(0);
    });
    server.closeIdleConnections?.();
  };
}

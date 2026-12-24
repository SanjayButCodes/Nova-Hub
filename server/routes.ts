import express, { type Router } from 'express';
import type { Auth } from './auth';
import { currentUser } from './auth';
import { BriefingError, type BriefingService } from './briefing';
import type { Config } from './config';
import { CommandError, type DeviceHub } from './device';
import { FirmwareError, MAX_FIRMWARE_BYTES, type FirmwareStore } from './firmware';
import type { Workspace } from './google';
import { sanitizeBriefing, sanitizeBriefingPreferences, sanitizeHubState } from './sanitize';
import type { Store } from './store';
import { isHostedUrl, isRecord, lanAddresses, sanitizeText } from './util';
import { fetchWeather, WeatherError } from './weather';

const GOOGLE_ID = /^[A-Za-z0-9_.=-]{1,200}$/;
const MAX_CALENDAR_SPAN_MS = 45 * 24 * 60 * 60 * 1000;

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface ApiDeps {
  cfg: Config;
  store: Store;
  workspace: Workspace;
  hub: DeviceHub;
  briefing: BriefingService;
  auth: Auth;
  firmware: FirmwareStore;
}

/** Everything the web app calls. Each route needs a signed-in browser session. */
export function createApiRouter({ cfg, store, workspace, hub, briefing, auth, firmware }: ApiDeps): Router {
  const r = express.Router();
  r.use(auth.requireUser);
  r.use(auth.csrfGuard);
  const jsonBody = express.json({ limit: '256kb' });
  // The firmware upload is a raw body that a JSON parser must not touch.
  r.use((req, res, next) => (req.path === '/firmware' ? next() : jsonBody(req, res, next)));

  const deviceInfo = (deviceToken: string) => ({
    deviceToken,
    serverUrl: cfg.appUrl,
    // On a hosted server the machine's own addresses (Docker's 172.x, a cloud VM's 10.x) are useless to the Nova.
    lanUrls: isHostedUrl(cfg.appUrl) ? [] : lanAddresses().map((ip) => `http://${ip}:${cfg.port}`),
  });

  // ---- Saved settings -------------------------------------------------------

  r.get('/state', (_req, res) => {
    const user = currentUser(res);
    // Files saved before briefingPreferences existed do not have the field.
    const state = user.state ? { ...user.state, briefingPreferences: user.state.briefingPreferences ?? '' } : null;
    res.json({ state, rev: user.stateRev });
  });

  r.put('/state', (req, res) => {
    const user = currentUser(res);
    const state = sanitizeHubState(isRecord(req.body) ? req.body.state : null, user.state);
    if (!state) {
      res.status(400).json({ error: 'Invalid settings.' });
      return;
    }
    const updated = store.update(user.id, (u) => {
      u.state = state;
      u.stateRev += 1;
    });
    res.json({ ok: true, rev: updated.stateRev });
  });

  // ---- Google Calendar and Tasks (server holds the Google login) ----------------

  r.get('/google/calendar/events', async (req, res) => {
    const timeMin = parseDate(req.query.timeMin);
    const timeMax = parseDate(req.query.timeMax);
    if (!timeMin || !timeMax || timeMax <= timeMin || +timeMax - +timeMin > MAX_CALENDAR_SPAN_MS) {
      res.status(400).json({ error: 'Pick a valid date range (45 days at most).' });
      return;
    }
    const items = await workspace.listEvents(
      currentUser(res),
      timeMin.toISOString(),
      timeMax.toISOString(),
    );
    res.json({ items });
  });

  r.get('/google/tasks/lists', async (_req, res) => {
    res.json({ items: await workspace.listTaskLists(currentUser(res)) });
  });

  r.get('/google/tasks/lists/:listId/tasks', async (req, res) => {
    const { listId } = req.params;
    if (!GOOGLE_ID.test(listId)) {
      res.status(400).json({ error: 'Invalid task list.' });
      return;
    }
    res.json({ items: await workspace.listTasks(currentUser(res), listId) });
  });

  r.post('/google/tasks/lists/:listId/tasks', async (req, res) => {
    const user = currentUser(res);
    const { listId } = req.params;
    const body = isRecord(req.body) ? req.body : {};
    const title = sanitizeText(body.title, 1024);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 8192) : '';
    if (!GOOGLE_ID.test(listId) || !title) {
      res.status(400).json({ error: 'A task needs a title.' });
      return;
    }
    const task = await workspace.createTask(user, listId, { title, notes: notes || undefined });
    hub.invalidate(user, 'tasks');
    res.json(task);
  });

  r.patch('/google/tasks/lists/:listId/tasks/:taskId', async (req, res) => {
    const user = currentUser(res);
    const { listId, taskId } = req.params;
    const status = isRecord(req.body) ? req.body.status : undefined;
    if (!GOOGLE_ID.test(listId) || !GOOGLE_ID.test(taskId) || (status !== 'needsAction' && status !== 'completed')) {
      res.status(400).json({ error: 'Invalid task update.' });
      return;
    }
    const task = await workspace.setTaskStatus(user, listId, taskId, status);
    hub.invalidate(user, 'tasks');
    res.json(task);
  });

  r.delete('/google/tasks/lists/:listId/tasks/:taskId', async (req, res) => {
    const user = currentUser(res);
    const { listId, taskId } = req.params;
    if (!GOOGLE_ID.test(listId) || !GOOGLE_ID.test(taskId)) {
      res.status(400).json({ error: 'Invalid task.' });
      return;
    }
    await workspace.deleteTask(user, listId, taskId);
    hub.invalidate(user, 'tasks');
    res.json({ ok: true });
  });

  // ---- Weather and AI briefing --------------------------------------------------

  r.get('/weather', async (req, res) => {
    const lat = req.query.lat === undefined ? undefined : Number(req.query.lat);
    const lon = req.query.lon === undefined ? undefined : Number(req.query.lon);
    try {
      const weather = await fetchWeather({
        lat,
        lon,
        city: typeof req.query.city === 'string' ? req.query.city : undefined,
        tz: typeof req.query.tz === 'string' ? req.query.tz.slice(0, 60) : undefined,
      });
      res.json({ weather });
    } catch (err) {
      if (err instanceof WeatherError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  r.post('/briefing', async (req, res) => {
    const user = currentUser(res);
    try {
      const body = isRecord(req.body) ? { ...req.body } : {};
      // The text box may hold newer words than the last saved settings.
      body.briefingPreferences =
        typeof body.briefingPreferences === 'string'
          ? sanitizeBriefingPreferences(body.briefingPreferences)
          : sanitizeBriefingPreferences(user.state?.briefingPreferences);
      const result = await briefing.generate(user.id, body);
      const stored = sanitizeBriefing(result);
      if (stored) {
        store.update(user.id, (u) => {
          u.briefing = stored;
        });
      }
      res.json({ briefing: result });
    } catch (err) {
      if (err instanceof BriefingError) {
        res.status(err.status).json({ error: err.message, code: err.code, fallback: err.fallback });
        return;
      }
      throw err;
    }
  });

  // ---- Nova firmware (over-the-air update image) ---------------------------------------

  const tooBig = `The image is larger than ${MAX_FIRMWARE_BYTES} bytes. Upload the plain nova.ino.bin from Sketch > Export Compiled Binary (not the merged or bootloader file).`;

  r.get('/firmware', (_req, res) => {
    res.json(firmware.info());
  });

  r.post(
    '/firmware',
    (req, res, next) => {
      if (!req.is('application/octet-stream')) {
        res.status(415).json({ error: 'Send the .bin file with Content-Type: application/octet-stream.' });
        return;
      }
      express.raw({ type: 'application/octet-stream', limit: '2mb' })(req, res, (err?: unknown) => {
        if ((err as { type?: string } | undefined)?.type === 'entity.too.large') {
          res.status(413).json({ error: tooBig });
          return;
        }
        next(err);
      });
    },
    (req, res) => {
      const image = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (image.length > MAX_FIRMWARE_BYTES) {
        res.status(413).json({ error: tooBig });
        return;
      }
      try {
        res.json(firmware.save(image, req.query.version, req.query.notes));
      } catch (err) {
        if (err instanceof FirmwareError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        throw err;
      }
    },
  );

  r.delete('/firmware', (_req, res) => {
    firmware.remove();
    res.json(firmware.info());
  });

  // ---- Talking to the ESP32 ---------------------------------------------------------

  r.post('/nova/commands', (req, res) => {
    try {
      res.json({ ok: true, ...hub.enqueueCommand(currentUser(res), req.body) });
    } catch (err) {
      if (err instanceof CommandError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  r.get('/nova/status', (_req, res) => {
    res.json(hub.getStatus(currentUser(res)));
  });

  r.get('/device', (_req, res) => {
    res.json(deviceInfo(currentUser(res).deviceToken));
  });

  r.post('/device/token', (_req, res) => {
    res.json(deviceInfo(store.rotateDeviceToken(currentUser(res).id)));
  });

  return r;
}

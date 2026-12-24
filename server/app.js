import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { openDatabase, one } from './db.js';
import { createAuth, supabaseClients } from './auth.js';
import { evidenceStore, validatePhoto, previewPhoto } from './evidence.js';
import { createWorkflow } from './workflow.js';
import { createWorker } from './ai.js';
import { demoUsers, seedDemo } from './demo.js';
import { check, HttpError, maxPhotoBytes, minute, severities, textField, uuid } from './rules.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const uploader = multer({ storage: multer.memoryStorage(), limits: {
  fileSize: maxPhotoBytes, files: 1, fields: 9, fieldSize: 2048, parts: 10,
} }).single('photo');
const evidenceType = kind => {
  check(['reports', 'resolution_submissions'].includes(kind), 404, 'Evidence not found.');
  return kind;
};
const resultReport = (row, admin = false) => {
  const { request_id, storage_key, mime_type, road_key, ai_lease, next_ai_at, ai_attempts, user_id, ...visible } = row;
  return { ...visible, ...(admin ? { user_id } : {}), photo_url: storage_key ? `/api/evidence/reports/${row.id}` : null };
};
const resultProof = (row, admin = false) => {
  const { request_id, storage_key, mime_type, ai_lease, next_ai_at, ai_attempts, submitted_by, ...visible } = row;
  return { ...visible, ...(admin ? { submitted_by } : {}), photo_url: `/api/evidence/resolution_submissions/${row.id}` };
};

export async function createApp(config, { clock = () => new Date(), assess, seed = true, startWorker = true } = {}) {
  if (config.demo) await mkdir(config.dataDir, { recursive: true });
  const db = await openDatabase({ databaseUrl: config.databaseUrl,
    localPath: config.demo ? (config.localPath || join(config.dataDir, 'postgres')) : undefined });
  const clients = supabaseClients(config);
  const store = evidenceStore(config, clients.admin);
  const workflow = createWorkflow(db, store, config, clock);
  const auth = createAuth(db, config, clients, clock, demoUsers);
  const worker = createWorker({ db, config, store, workflow, clock, assess });
  try {
    if (config.demo && seed) await seedDemo(db, workflow, clock());
    if (!config.demo) {
      const { data, error } = await clients.admin.storage.getBucket(config.bucket);
      if (error || data?.public !== false) throw new Error('Set up the configured private Supabase evidence bucket.', { cause: error });
    }
  } catch (error) {
    await db.close();
    throw error;
  }
  if (startWorker) worker.start();
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
      'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://tile.openstreetmap.org; connect-src 'self'${config.demo ? '' : ` ${new URL(config.supabaseUrl).origin}`}; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'`,
    });
    next();
  });
  app.use('/api', express.json({ limit: '16kb' }), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const citizen = auth.requireRole('citizen');
  const team = auth.requireRole('response_team');
  const admin = auth.requireRole('admin');
  const person = auth.requireRole();
  const fresh = () => db.transaction(tx => workflow.tick(tx, clock()));
  const kick = () => { if (startWorker) worker.kick(); };
  app.get('/api/config', (_req, res) => res.json({
    demo: config.demo, ai_configured: Boolean(config.geminiKey), gps_accuracy_limit: config.accuracy,
    public_origin: config.publicOrigin,
    ...(config.demo ? {} : { supabase_url: config.supabaseUrl, supabase_key: config.publishableKey }),
  }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.post('/api/auth/demo', async (req, res) => res.json(await auth.demoSignIn(req.body?.account)));
  app.delete('/api/auth/demo', person, async (req, res) => {
    await auth.demoSignOut(req);
    res.status(204).end();
  });
  app.get('/api/auth/me', person, (req, res) => res.json(req.actor));

  app.get('/api/incidents', async (req, res) => {
    await fresh();
    const now = clock();
    const status = req.query.status;
    const severity = req.query.severity;
    const area = textField(req.query.area, 'Area', 100)?.toLowerCase();
    const within = req.query.within === undefined ? null : Number(req.query.within);
    const search = textField(req.query.q, 'Search', 150)?.toLowerCase();
    const layers = { active: ['active','assigned','in_progress','awaiting_verification'],
      older: ['needs_confirmation','stale'], resolved: ['resolved'] };
    check(status === undefined || status === 'all' || Object.hasOwn(layers, status), 400, 'Choose a valid map layer.');
    check(severity === undefined || severities.includes(severity), 400, 'Choose a valid visual severity.');
    check(within === null || (Number.isFinite(within) && within > 0 && within <= 10_080), 400, 'Choose a valid evidence time range.');
    const items = (await workflow.list(db, now)).filter(item => (
      (!status || status === 'all' || layers[status].includes(item.status)) &&
      (!severity || severity === item.visual_severity) &&
      (!area || item.area?.toLowerCase() === area) &&
      (!search || [item.road_name, item.area].some(value => value?.toLowerCase().includes(search))) &&
      (!within || (item.last_evidence_at && now - new Date(item.last_evidence_at) <= within * minute))
    ));
    res.json({ type: 'FeatureCollection', features: items.map(item => ({
      type: 'Feature', id: item.id, geometry: { type: 'Point', coordinates: [item.longitude, item.latitude] }, properties: item,
    })) });
  });

  app.get('/api/incidents/:id', async (req, res) => {
    const id = uuid(req.params.id);
    await fresh();
    const [incident] = await workflow.list(db, clock(), { id });
    check(incident, 404, 'Incident not found.');
    res.json(incident);
  });

  app.get('/api/incidents/:id/photo', async (req, res) => {
    const row = await one(db, `SELECT r.storage_key FROM incidents i JOIN reports r ON r.incident_id=i.id AND r.episode=i.episode
      WHERE i.id=$1 AND i.workflow_status <> 'rejected' AND (i.last_evidence_at IS NOT NULL OR i.workflow_status='resolved')
      AND r.moderation_status='accepted' AND r.gps_accuracy_m <= $2 ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1`,
    [uuid(req.params.id), config.accuracy]);
    check(row?.storage_key, 404, 'Photo not available.');
    res.type('image/jpeg').send(await previewPhoto(await store.get(row.storage_key)));
  });

  app.post('/api/reports', citizen, uploader, async (req, res) => {
    const result = await workflow.report(req.actor, req.body, await validatePhoto(req.file));
    kick();
    res.status(201).json(resultReport(result));
  });
  app.get('/api/reports', person, async (req, res) => {
    const { rows } = await db.query('SELECT * FROM reports WHERE user_id=$1 ORDER BY submitted_at DESC LIMIT 200', [req.actor.id]);
    res.json(rows.map(row => resultReport(row)));
  });
  app.get('/api/reports/:id', person, async (req, res) => {
    const report = await one(db, 'SELECT * FROM reports WHERE id=$1', [uuid(req.params.id)]);
    check(report && (req.actor.role === 'admin' || report.user_id === req.actor.id), 404, 'Report not found.');
    res.json(resultReport(report, req.actor.role === 'admin'));
  });
  app.get('/api/evidence/:kind/:id', person, async (req, res) => {
    const type = evidenceType(req.params.kind);
    const reports = type === 'reports';
    const row = await one(db, `SELECT * FROM ${type} WHERE id=$1`, [uuid(req.params.id)]);
    check(row?.storage_key, 404, 'Evidence not found.');
    if (req.actor.role !== 'admin') {
      const owned = reports ? row.user_id === req.actor.id : row.submitted_by === req.actor.id;
      const incident = row.incident_id && req.actor.team_id ? await workflow.currentIncident(db, row.incident_id) : null;
      const assigned = incident && incident.assigned_team_id === req.actor.team_id;
      check(owned || assigned, 404, 'Evidence not found.');
    }
    res.type(row.mime_type).send(await store.get(row.storage_key));
  });

  async function detail(req, res, elevated) {
    const id = uuid(req.params.id);
    await fresh();
    const [incident] = await workflow.list(db, clock(), elevated ? { id, admin: true } : { id, team: req.actor.team_id });
    check(incident, 404, 'Incident not found in this workspace.');
    const [{ rows: reports }, { rows: proofs }, { rows: history }, { rows: audit }] = await Promise.all([
      db.query('SELECT * FROM reports WHERE incident_id=$1 ORDER BY submitted_at DESC', [id]),
      db.query('SELECT * FROM resolution_submissions WHERE incident_id=$1 ORDER BY submitted_at DESC', [id]),
      db.query('SELECT * FROM incident_status_history WHERE incident_id=$1 ORDER BY changed_at DESC, id', [id]),
      elevated ? db.query('SELECT * FROM audit_logs WHERE incident_id=$1 ORDER BY created_at DESC, id', [id]) : { rows: [] },
    ]);
    const counted = new Set();
    const reference = incident.status === 'resolved' ? history.find(item => item.new_status === 'resolved')?.changed_at || clock() : clock();
    const evidence = reports.map(row => {
      const contributes = row.episode === incident.episode && row.moderation_status === 'accepted' &&
        row.gps_accuracy_m <= config.accuracy && new Date(reference) - new Date(row.submitted_at) <= config.episodeMinutes * minute && !counted.has(row.user_id);
      if (contributes) counted.add(row.user_id);
      return { ...resultReport(row, elevated), ...(elevated ? { contributes } : {}) };
    });
    const statusHistory = elevated ? history : history.map(({ changed_by, ...entry }) => entry);
    res.json({ incident, reports: evidence, resolution_submissions: proofs.map(row => resultProof(row, elevated)), history: statusHistory, audit });
  }

  app.get('/api/team/incidents', team, async (req, res) => {
    await fresh();
    res.json(await workflow.list(db, clock(), { team: req.actor.team_id }));
  });
  app.get('/api/team/incidents/:id', team, (req, res) => detail(req, res, false));
  app.patch('/api/team/incidents/:id/status', team, async (req, res) => res.json(await workflow.progress(req.actor, uuid(req.params.id), req.body?.status)));
  app.post('/api/incidents/:id/resolution-submissions', team, uploader, async (req, res) => {
    const result = await workflow.submitProof(req.actor, uuid(req.params.id), req.body, await validatePhoto(req.file));
    kick();
    res.status(201).json(resultProof(result));
  });
  app.get('/api/admin/overview', admin, async (_req, res) => {
    await fresh();
    const [incidents, { rows: teams }, counts] = await Promise.all([
      workflow.list(db, clock(), { admin: true }), db.query('SELECT * FROM teams ORDER BY name'),
      one(db, `SELECT count(*)::int AS reports, count(*) FILTER (WHERE moderation_status='pending' OR ai_status='pending')::int AS review FROM reports`),
    ]);
    res.json({ incidents, teams, counts });
  });
  app.get('/api/admin/incidents/:id', admin, (req, res) => detail(req, res, true));
  app.get('/api/admin/incidents/:id/history', admin, async (req, res) => {
    const id = uuid(req.params.id);
    await workflow.currentIncident(db, id);
    res.json((await db.query('SELECT * FROM incident_status_history WHERE incident_id=$1 ORDER BY changed_at DESC, id', [id])).rows);
  });
  app.get('/api/admin/reports', admin, async (req, res) => {
    const status = req.query.status || null;
    check(!status || ['pending', 'accepted', 'rejected'].includes(status), 400, 'Choose a valid moderation state.');
    const { rows } = await db.query(`SELECT * FROM reports
      WHERE $1::text IS NULL OR moderation_status=$1 OR ($1='pending' AND ai_status='pending')
      ORDER BY submitted_at DESC LIMIT 250`, [status]);
    res.json(rows.map(row => resultReport(row, true)));
  });
  app.get('/api/admin/users', admin, async (_req, res) => res.json((await db.query('SELECT * FROM users ORDER BY name')).rows));
  app.get('/api/admin/audit', admin, async (_req, res) => res.json((await db.query('SELECT * FROM audit_logs ORDER BY created_at DESC, id LIMIT 250')).rows));
  app.patch('/api/admin/users/:id', admin, async (req, res) => res.json(await workflow.updateUser(req.actor, uuid(req.params.id), req.body || {})));
  app.patch('/api/admin/reports/:id/moderation', admin, async (req, res) => res.json(resultReport(await workflow.reviewReport(req.actor, uuid(req.params.id), req.body || {}), true)));
  app.patch('/api/admin/reports/:id/grouping', admin, async (req, res) => res.json(resultReport(await workflow.moveReport(req.actor, uuid(req.params.id), req.body || {}), true)));
  app.post('/api/admin/incidents/:id/merge', admin, async (req, res) => res.json(await workflow.mergeIncidents(req.actor, uuid(req.params.id), req.body || {})));
  app.post('/api/admin/incidents/:id/assign', admin, async (req, res) => res.json(await workflow.assign(req.actor, uuid(req.params.id), req.body || {})));
  for (const action of ['resolve', 'reopen']) {
    app.patch(`/api/admin/incidents/:id/${action}`, admin, async (req, res) => res.json(await workflow.adminStatus(req.actor, uuid(req.params.id), action, req.body || {})));
  }
  app.patch('/api/admin/resolution-submissions/:id/review', admin, async (req, res) => res.json(resultProof(await workflow.reviewProof(req.actor, uuid(req.params.id), req.body || {}), true)));
  app.post('/api/admin/assessment/:kind/:id/retry', admin, async (req, res) => {
    await worker.requeue(req.actor, evidenceType(req.params.kind), uuid(req.params.id));
    res.status(202).json({ status: 'pending' });
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Page not found.')));
  app.use('/vendor/leaflet', express.static(join(root, 'node_modules/leaflet/dist'), { index: false }));
  app.get('/vendor/lucide.js', (_req, res) => res.sendFile(join(root, 'node_modules/lucide/dist/umd/lucide.min.js')));
  app.get('/vendor/supabase.js', (_req, res) => res.sendFile(join(root, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js')));
  app.use(express.static(join(root, 'web')));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooLarge ? 413 : 400).json({ detail: tooLarge ? 'The photo must be 8 MB or smaller.' : 'Send one photo and its report fields.' });
    }
    const status = error instanceof HttpError || [400, 413].includes(error.status) ? error.status : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ detail: status === 500 ? 'Something went wrong. Please retry.' : error.message });
  });
  return { app, db, workflow, worker, async close() { await worker.stop(); await db.close(); } };
}

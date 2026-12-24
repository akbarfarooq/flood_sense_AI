import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { createApp } from '../server/app.js';
import { getConfig } from '../server/config.js';
import { assessGemini, normalizeAssessment } from '../server/ai.js';
import { minute } from '../server/rules.js';

test('citizens corroborate an incident and an assigned team submits proof for admin resolution', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'floodsense-test-'));
  let now = new Date('2026-12-24T21:00:00Z');
  let failAI = false;
  const config = { ...getConfig({ demo: true }), dataDir, localPath: 'memory://', geminiKey: 'integration-fixture' };
  const service = await createApp(config, {
    clock: () => now,
    startWorker: false,
    async assess(_bytes, _config, afterRepair) {
      if (failAI) throw new Error('Provider unavailable');
      return normalizeAssessment({
        is_road_scene: true, waterlogging_detected: afterRepair ? 'no' : 'yes',
        visual_severity: afterRepair ? 'unknown' : 'moderate', image_quality: 'good',
        confidence: 0.91, reason: 'Integration-test assessment', requires_human_review: false,
      });
    },
  });
  const server = await new Promise(resolve => {
    const listener = service.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const image = await sharp({ create: { width: 80, height: 60, channels: 3, background: 'steelblue' } }).jpeg().toBuffer();

  async function request(path, { method = 'GET', body, token, status = 200 } = {}) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(origin + path, { method, headers, body });
    const result = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.arrayBuffer();
    assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  }

  function photoForm({ id = randomUUID(), road = 'Test road', longitude = 67.1401, gps = 12, file = image } = {}) {
    const form = new FormData();
    for (const [field, value] of Object.entries({
      request_id: id, latitude: 24.95, longitude, gps_accuracy_m: gps, road_name: road,
      client_capture_time: '2010-01-01T00:00:00Z',
    })) form.set(field, value);
    form.set('photo', new Blob([file], { type: 'image/jpeg' }), 'road.jpg');
    return form;
  }

  const signIn = async account => (await request('/api/auth/demo', { method: 'POST', body: { account } })).access_token;
  const [a, b, c, team, otherTeam, admin] = await Promise.all(
    ['citizen-a', 'citizen-b', 'citizen-c', 'team', 'team-east', 'admin'].map(signIn));
  const submit = (token, body, status = 201) => request('/api/reports', { method: 'POST', token, body, status });
  const publicIncident = (id, status = 200) => request(`/api/incidents/${id}`, { status });
  const count = item => item.community_confirmation.independent_report_count;
  const teams = (await request('/api/admin/overview', { token: admin })).teams;
  const central = teams.find(item => item.name.includes('Central'));

  await submit(a, photoForm({ file: Buffer.from('not a jpeg') }), 415);
  const identifier = randomUUID();
  const first = await submit(a, photoForm({ id: identifier }));
  assert.equal(first.ai_status, 'pending');
  assert.equal(first.moderation_status, 'pending');
  assert.equal(first.submitted_at, now.toISOString());
  assert.notEqual(first.client_capture_time, first.submitted_at);
  await publicIncident(first.incident_id, 404);
  await service.worker.run();
  const one = await publicIncident(first.incident_id);
  assert.equal(count(one), 1);
  assert.equal(one.community_confirmation.label, 'unverified');
  assert.equal(one.ai.assessment, 'yes');
  assert.equal(one.user_id, undefined);
  assert.ok((await request(one.latest_photo_url)).byteLength > 0);
  await request(first.photo_url, { status: 401 });
  assert.ok((await request(first.photo_url, { token: a })).byteLength > 0);
  await request(first.photo_url, { token: b, status: 404 });
  assert.equal((await submit(a, photoForm({ id: identifier }))).id, first.id);

  const repeated = await submit(a, photoForm());
  const second = await submit(b, photoForm());
  await service.worker.run();
  assert.equal(repeated.incident_id, first.incident_id);
  assert.equal(second.incident_id, first.incident_id);
  assert.equal(count(await publicIncident(first.incident_id)), 2);
  assert.equal((await publicIncident(first.incident_id)).community_confirmation.label, 'community_confirmed');

  const third = await submit(c, photoForm());
  const parallel = await submit(c, photoForm({ road: 'Parallel road', longitude: 67.1402 }));
  const ambiguous = await submit(b, photoForm({ road: '' }));
  const imprecise = await submit(b, photoForm({ gps: 90 }));
  await service.worker.run();
  await submit(b, photoForm(), 429);
  assert.equal(count(await publicIncident(first.incident_id)), 3);
  await request(`/api/admin/reports/${third.id}/moderation`, {
    method: 'PATCH', token: admin, body: { decision: 'rejected', reason: 'Excluded from corroboration.' },
  });
  assert.equal(count(await publicIncident(first.incident_id)), 2);
  await request(`/api/admin/reports/${third.id}/moderation`, {
    method: 'PATCH', token: admin, body: { decision: 'accepted', reason: 'Restored after evidence review.' },
  });
  assert.notEqual(parallel.incident_id, first.incident_id);
  assert.equal(ambiguous.incident_id, null);
  assert.match(ambiguous.grouping_reason, /different roads/);
  assert.equal(imprecise.incident_id, null);
  assert.match(imprecise.grouping_reason, /accuracy/);
  const incidentAdmin = `/api/admin/incidents/${first.incident_id}`;
  const assignment = { team_id: central.id, reason: 'Assign the incident to Central.' };
  await request(`${incidentAdmin}/assign`, { method: 'POST', body: assignment, token: a, status: 403 });
  await request(`${incidentAdmin}/assign`, { method: 'POST', body: assignment, token: admin });
  await request(`/api/team/incidents/${first.incident_id}`, { token: otherTeam, status: 404 });
  await request(`/api/team/incidents/${first.incident_id}/status`, { method: 'PATCH', body: { status: 'in_progress' }, token: otherTeam, status: 403 });
  await request(`/api/team/incidents/${first.incident_id}/status`, { method: 'PATCH', body: { status: 'in_progress' }, token: team });
  const submitProof = (token, body, status = 201) => request(`/api/incidents/${first.incident_id}/resolution-submissions`, {
    method: 'POST', body, token, status,
  });
  await submitProof(a, photoForm(), 403);
  await submitProof(otherTeam, photoForm(), 403);
  const incorrectProof = await submitProof(team, photoForm({ longitude: 67.15 }));
  assert.equal(incorrectProof.location_ok, false);
  await service.worker.run();
  const review = (proof, decision, status = 200) => request(`/api/admin/resolution-submissions/${proof.id}/review`, {
    method: 'PATCH', token: admin, body: { decision, reason: 'Reviewed original and coordinates.' }, status,
  });
  await review(incorrectProof, 'approved', 409);
  await review(incorrectProof, 'rejected');
  const proofId = randomUUID();
  const proof = await submitProof(team, photoForm({ id: proofId }));
  await review(proof, 'approved', 409);
  await service.worker.run();
  assert.equal((await submitProof(team, photoForm({ id: proofId }))).id, proof.id);
  assert.equal((await publicIncident(first.incident_id)).status, 'awaiting_verification');
  await review(proof, 'approved');
  assert.equal((await publicIncident(first.incident_id)).status, 'resolved');
  const active = await request('/api/incidents?status=active');
  assert.ok(!active.features.some(feature => feature.id === first.incident_id));
  const resolved = await request('/api/incidents?status=resolved');
  assert.ok(resolved.features.some(feature => feature.id === first.incident_id));
  const reviewed = await request(incidentAdmin, { token: admin });
  assert.equal(reviewed.reports.length, 4);
  assert.equal(reviewed.reports.filter(row => row.contributes).length, 3);
  assert.ok(reviewed.audit.some(entry => entry.action === 'proof_approved'));
  assert.ok(reviewed.history.some(entry => entry.new_status === 'resolved'));
  assert.equal(reviewed.resolution_submissions.find(row => row.id === proof.id).ai_result.waterlogging_detected, 'no');

  now = new Date(now.valueOf() + 31 * minute);
  assert.equal((await publicIncident(parallel.incident_id)).status, 'needs_confirmation');
  now = new Date(now.valueOf() + 30 * minute);
  assert.equal((await publicIncident(parallel.incident_id)).status, 'stale');
  assert.equal((await publicIncident(first.incident_id)).status, 'resolved');
  await request(`${incidentAdmin}/reopen`, { method: 'PATCH', token: admin, body: { reason: 'Flooding reported again.' } });
  await publicIncident(first.incident_id, 404);
  const newEpisode = await submit(c, photoForm());
  await service.worker.run();
  assert.equal(newEpisode.incident_id, first.incident_id);
  assert.equal(count(await publicIncident(first.incident_id)), 1);
  const episodeHistory = await request(incidentAdmin, { token: admin });
  assert.equal(episodeHistory.incident.episode, third.episode + 1);
  assert.equal(episodeHistory.resolution_submissions.length, 2);

  failAI = true;
  const unaffected = await submit(a, photoForm({ road: 'Outage road' }));
  await service.worker.run();
  const saved = await request(`/api/reports/${unaffected.id}`, { token: a });
  assert.equal(saved.ai_status, 'failed');
  assert.equal(saved.moderation_status, 'pending');
  await request(`/api/admin/reports/${unaffected.id}/moderation`, {
    method: 'PATCH', token: admin, body: { decision: 'accepted', reason: 'Verified the photo manually.' },
  });
  assert.equal(count(await publicIncident(unaffected.incident_id)), 1);
});

test('Gemini responses preserve uncertainty and exclude thought content', async t => {
  const report = {
    is_road_scene: true, waterlogging_detected: 'yes', visual_severity: 'moderate',
    image_quality: 'poor', confidence: 0.53, reason: 'Blur throughout the frame.', requires_human_review: false,
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    const body = JSON.parse(options.body);
    assert.equal(body.store, false);
    assert.equal(body.response_format.mime_type, 'application/json');
    assert.equal(body.input[1].mime_type, 'image/jpeg');
    return Response.json({
      steps: [
        { type: 'thought', content: [{ type: 'text', text: 'Internal model content' }] },
        { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(report) }] },
      ],
    });
  });
  const image = await sharp({ create: { width: 80, height: 60, channels: 3, background: 'grey' } }).jpeg().toBuffer();
  const response = await assessGemini(image, { geminiKey: 'fixture', geminiModel: 'gemini-3.5-flash-lite' }, false);
  assert.equal(response.waterlogging_detected, 'unclear');
  assert.equal(response.visual_severity, 'unknown');
  assert.equal(response.requires_human_review, true);
});

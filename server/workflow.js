import { randomUUID } from 'node:crypto';
import { one } from './db.js';
import { createIncidentTools } from './incidents.js';
import { chooseIncident, check, distanceMetres, minute, roadKey, roles, submissionFields, textField, uuid } from './rules.js';

export function createWorkflow(db, store, config, clock = () => new Date()) {
  const incidents = createIncidentTools(config);

  async function saveEvidence(work) {
    let uploaded;
    let readyToCommit = false;
    try {
      return await db.transaction(async tx => {
        const put = async (key, photo) => {
          await store.put(key, photo);
          uploaded = key;
        };
        const result = await work(tx, put);
        readyToCommit = true;
        return result;
      });
    } catch (error) {
      if (uploaded && !readyToCommit) await store.remove(uploaded).catch(cleanup => console.error(cleanup.message));
      throw error;
    }
  }

  async function report(actor, fields, photo) {
    const input = submissionFields(fields);
    input.road = textField(fields.road_name, 'Road name', 100);
    input.area = textField(fields.area, 'Area', 70);
    const direction = fields.road_direction || '';
    check(['', 'northbound', 'southbound', 'eastbound', 'westbound'].includes(direction), 400, 'Choose a valid road direction.');
    input.key = roadKey(input.road, direction);
    return saveEvidence(async (tx, put) => {
      const time = clock();
      const existing = await one(tx, 'SELECT * FROM reports WHERE user_id=$1 AND request_id=$2', [actor.id, input.requestId]);
      if (existing) return existing;
      const limit = await one(tx, `SELECT count(*)::int AS recent,
        count(*) FILTER (WHERE submitted_at >= $3)::int AS burst FROM reports WHERE user_id=$1 AND submitted_at >= $2`,
      [actor.id, new Date(time - 60 * minute), new Date(time - minute)]);
      check(limit.recent < 10 && limit.burst < 3, 429, 'Report limit reached. Try again later.');
      const { rows } = await tx.query(`SELECT * FROM incidents
        WHERE workflow_status <> 'rejected' AND COALESCE(resolved_at,last_evidence_at,updated_at) >= $1`,
      [new Date(time - config.episodeMinutes * minute)]);
      const selected = chooseIncident(rows.filter(row => row.workflow_status !== 'resolved'), input, config);
      let incident = selected.incident;
      if (!incident && !selected.reason) {
        const recurring = chooseIncident(rows.filter(row => row.workflow_status === 'resolved'), input, config).incident;
        incident = await incidents.create(tx, input, actor.id, time, recurring?.id);
      }
      const id = randomUUID();
      await put(id, photo);
      const result = await one(tx, `INSERT INTO reports
        (id, request_id, incident_id, episode, user_id, latitude, longitude, gps_accuracy_m,
          road_name, road_key, area, client_capture_time, submitted_at, grouping_reason, storage_key, mime_type, next_ai_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$1::uuid::text,$15,$13) RETURNING *`,
      [id, input.requestId, incident?.id ?? null, incident?.episode ?? null, actor.id,
        input.latitude, input.longitude, input.accuracy, input.road, input.key, input.area, input.captureTime, time, selected.reason ?? null, photo.mime]);
      await incidents.audit(tx, { actor: actor.id, action: 'report_submitted', targetType: 'report', target: id, incident: incident?.id,
        reason: selected.reason || 'Citizen photo and location received.', time });
      return result;
    });
  }

  async function moderate(tx, row, decision, actor, reason, time) {
    check(['accepted', 'rejected'].includes(decision), 400, 'Choose accept or reject.');
    check(decision !== 'accepted' || row.incident_id, 409, 'Place this report in an incident before accepting it.');
    const result = await one(tx, 'UPDATE reports SET moderation_status=$2, moderation_reason=$3 WHERE id=$1 RETURNING *',
      [row.id, decision, reason]);
    await incidents.audit(tx, { actor, action: `report_${decision}`, targetType: 'report', target: row.id,
      incident: row.incident_id, reason, metadata: { previous: row.moderation_status }, time });
    if (row.incident_id) await incidents.refresh(tx, row.incident_id, time, actor);
    return result;
  }

  async function reviewReport(actor, id, fields) {
    const reason = textField(fields.reason, 'Reason', 450, true);
    return db.transaction(async tx => {
      const row = await one(tx, 'SELECT * FROM reports WHERE id=$1', [id]);
      check(row, 404, 'Report not found.');
      return moderate(tx, row, fields.decision, actor.id, reason, clock());
    });
  }

  async function moveReport(actor, id, fields) {
    const reason = textField(fields.reason, 'Reason', 450, true);
    return db.transaction(async tx => {
      const time = clock();
      const row = await one(tx, 'SELECT * FROM reports WHERE id=$1', [id]);
      check(row, 404, 'Report not found.');
      check(fields.incident_id !== row.incident_id || !row.incident_id, 409, 'The report already belongs to that incident.');
      let target;
      if (fields.incident_id) {
        target = await incidents.currentIncident(tx, uuid(fields.incident_id));
        check(target.workflow_status !== 'resolved', 409, 'Reopen the destination incident before adding evidence.');
      } else {
        check(row.gps_accuracy_m <= config.accuracy, 409, 'An incident needs a report with more precise GPS. Link this report as supplemental evidence.');
        target = await incidents.create(tx, { ...row, road: row.road_name, key: row.road_key, area: row.area }, actor.id, time);
      }
      const result = await one(tx, 'UPDATE reports SET incident_id=$2, episode=$3, grouping_reason=NULL WHERE id=$1 RETURNING *',
        [id, target.id, target.episode]);
      await incidents.audit(tx, { actor: actor.id, action: 'report_regrouped', targetType: 'report', target: id, incident: target.id,
        reason, metadata: { previous_incident: row.incident_id }, time });
      if (row.incident_id) {
        await incidents.audit(tx, { actor: actor.id, action: 'report_moved_out', targetType: 'report', target: id, incident: row.incident_id,
          reason, metadata: { destination_incident: target.id }, time });
        await incidents.refresh(tx, row.incident_id, time, actor.id);
      }
      await incidents.refresh(tx, target.id, time, actor.id);
      return result;
    });
  }

  async function mergeIncidents(actor, sourceId, fields) {
    const reason = textField(fields.reason, 'Reason', 450, true);
    const destId = uuid(fields.incident_id, 'destination incident ID');
    check(sourceId !== destId, 400, 'Choose a different destination incident.');
    return db.transaction(async tx => {
      const time = clock();
      const source = await incidents.currentIncident(tx, sourceId);
      const dest = await incidents.currentIncident(tx, destId);
      check(!['resolved', 'awaiting_verification'].includes(source.workflow_status) &&
        !['resolved', 'awaiting_verification'].includes(dest.workflow_status), 409, 'Review pending proof or reopen resolved incidents before merging.');
      await tx.query('UPDATE reports SET incident_id=$2, episode=$3, grouping_reason=NULL WHERE incident_id=$1 AND episode=$4',
        [sourceId, destId, dest.episode, source.episode]);
      await incidents.transition(tx, source, 'rejected', actor.id, reason, time);
      await incidents.refresh(tx, sourceId, time, actor.id);
      await incidents.refresh(tx, destId, time, actor.id);
      for (const [id, other] of [[sourceId, destId], [destId, sourceId]]) {
        await incidents.audit(tx, { actor: actor.id, action: 'incidents_merged', targetType: 'incident', target: id,
          incident: id, reason, metadata: { related_incident: other, destination_incident: destId }, time });
      }
      return { id: destId };
    });
  }

  async function assign(actor, id, fields) {
    const team = uuid(fields.team_id, 'team ID');
    const reason = textField(fields.reason, 'Reason', 450, true);
    return db.transaction(async tx => {
      const time = clock();
      const row = await incidents.currentIncident(tx, id);
      check(row.last_evidence_at && ['active', 'assigned', 'in_progress'].includes(row.workflow_status), 409, 'Choose an open incident with accepted location evidence.');
      check(await one(tx, 'SELECT id FROM teams WHERE id=$1', [team]), 404, 'Team not found.');
      check(row.assigned_team_id !== team, 409, 'This incident is already assigned to that team.');
      await tx.query('UPDATE incidents SET assigned_team_id=$2, accepted_at=NULL WHERE id=$1', [id, team]);
      await incidents.audit(tx, { actor: actor.id, action: 'team_assigned', targetType: 'incident', target: id, incident: id, reason,
        metadata: { team_id: team, previous_team_id: row.assigned_team_id }, time });
      return incidents.transition(tx, row, 'assigned', actor.id, reason, time);
    });
  }

  function teamOwns(actor, row) {
    check(actor.role === 'response_team' && actor.team_id === row.assigned_team_id, 403, 'Your team is not assigned to this incident.');
  }

  async function progress(actor, id, status) {
    check(['accepted', 'in_progress'].includes(status), 400, 'Use accepted or in_progress.');
    return db.transaction(async tx => {
      const time = clock();
      const row = await incidents.currentIncident(tx, id);
      teamOwns(actor, row);
      if (status === 'in_progress' && row.workflow_status === status) return row;
      check(row.workflow_status === 'assigned', 409, 'This assignment is no longer awaiting a start.');
      if (status === 'accepted' && row.accepted_at) return row;
      const reason = status === 'accepted' ? 'Team accepted the assignment.' : 'Team started work.';
      await tx.query('UPDATE incidents SET accepted_at=COALESCE(accepted_at,$2) WHERE id=$1', [id, time]);
      await incidents.audit(tx, { actor: actor.id, action: status === 'accepted' ? 'assignment_accepted' : 'work_started',
        targetType: 'incident', target: id, incident: id, reason, time });
      return incidents.transition(tx, row, status === 'accepted' ? 'assigned' : 'in_progress', actor.id, reason, time);
    });
  }

  async function submitProof(actor, id, fields, photo) {
    const input = submissionFields(fields);
    const note = textField(fields.work_note, 'Work note', 450);
    return saveEvidence(async (tx, put) => {
      const time = clock();
      const row = await incidents.currentIncident(tx, id);
      teamOwns(actor, row);
      const existing = await one(tx, 'SELECT * FROM resolution_submissions WHERE submitted_by=$1 AND request_id=$2',
        [actor.id, input.requestId]);
      if (existing) {
        check(existing.incident_id === id, 409, 'This upload ID already belongs to another incident.');
        return existing;
      }
      check(row.workflow_status === 'in_progress', 409, 'Start work before submitting after-repair evidence.');
      const attempts = await one(tx, 'SELECT count(*)::int AS count FROM resolution_submissions WHERE submitted_by=$1 AND submitted_at >= $2',
        [actor.id, new Date(time - 60 * minute)]);
      check(attempts.count < 10, 429, 'Evidence upload limit reached. Try again later.');
      const distance = distanceMetres(row, input);
      const locationOk = distance <= config.radius && input.accuracy <= config.accuracy;
      const proofId = randomUUID();
      await put(proofId, photo);
      const result = await one(tx, `INSERT INTO resolution_submissions
        (id, request_id, incident_id, episode, submitted_by, submitted_team_id, latitude, longitude, gps_accuracy_m,
          location_distance_m, location_ok, client_capture_time, submitted_at, storage_key, mime_type, work_note, next_ai_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$1::uuid::text,$14,$15,$13) RETURNING *`,
      [proofId, input.requestId, id, row.episode, actor.id, actor.team_id, input.latitude, input.longitude,
        input.accuracy, distance, locationOk, input.captureTime, time, photo.mime, note]);
      const reason = locationOk ? 'After-repair photo submitted for review.' : 'After-repair photo submitted with a location warning.';
      await incidents.audit(tx, { actor: actor.id, action: 'proof_submitted', targetType: 'resolution', target: proofId, incident: id, reason, time });
      await incidents.transition(tx, row, 'awaiting_verification', actor.id, reason, time);
      return result;
    });
  }

  async function resolve(tx, row, actor, reason, time) {
    await tx.query('UPDATE incidents SET resolved_at=$2, resolution_approved_by=$3 WHERE id=$1', [row.id, time, actor.id]);
    await incidents.audit(tx, { actor: actor.id, action: 'incident_resolved', targetType: 'incident', target: row.id, incident: row.id, reason, time });
    return incidents.transition(tx, row, 'resolved', actor.id, reason, time);
  }

  async function reviewProof(actor, id, fields) {
    const reason = textField(fields.reason, 'Reason', 450, true);
    const decision = fields.decision;
    check(['approved', 'rejected'].includes(decision), 400, 'Choose approve or reject.');
    return db.transaction(async tx => {
      const time = clock();
      const proof = await one(tx, 'SELECT * FROM resolution_submissions WHERE id=$1', [id]);
      check(proof, 404, 'Resolution submission not found.');
      check(proof.review_status === 'pending', 409, 'This evidence has already been reviewed.');
      const row = await incidents.currentIncident(tx, proof.incident_id);
      check(row.episode === proof.episode && row.workflow_status === 'awaiting_verification', 409, 'This incident no longer awaits this evidence.');
      if (decision === 'approved') {
        check(!config.geminiKey || proof.ai_status !== 'pending', 409, 'Wait for the image assessment to finish, then review the evidence.');
        check(proof.location_ok, 409, 'Request evidence with a closer, more precise GPS location.');
        check(time - new Date(proof.submitted_at) <= config.proofMinutes * minute, 409, 'This evidence is too old. Request a new photo.');
        check(proof.ai_result?.waterlogging_detected !== 'yes', 409, 'The after-photo indicates visible water. Request a new photo.');
        check(!row.last_evidence_at || new Date(row.last_evidence_at) <= new Date(proof.submitted_at), 409, 'Newer flood evidence is available. Request another after-photo.');
      }
      const result = await one(tx, `UPDATE resolution_submissions SET review_status=$2, reviewed_by=$3, reviewed_at=$4, review_note=$5
        WHERE id=$1 RETURNING *`, [id, decision, actor.id, time, reason]);
      await incidents.audit(tx, { actor: actor.id, action: `proof_${decision}`, targetType: 'resolution', target: id, incident: row.id, reason, time });
      if (decision === 'approved') await resolve(tx, row, actor, reason, time);
      else await incidents.transition(tx, row, 'in_progress', actor.id, reason, time);
      return result;
    });
  }

  async function adminStatus(actor, id, action, fields) {
    const reason = textField(fields.reason, 'Reason', 450, true);
    return db.transaction(async tx => {
      const time = clock();
      const row = await incidents.currentIncident(tx, id);
      if (action === 'resolve') {
        check(row.last_evidence_at && !['rejected','resolved','awaiting_verification'].includes(row.workflow_status),
          409, 'Use proof review for pending evidence, or choose an open incident with accepted evidence.');
        return resolve(tx, row, actor, reason, time);
      }
      check(row.workflow_status === 'resolved', 409, 'Only resolved incidents can be reopened.');
      await tx.query(`UPDATE incidents SET episode=episode+1, resolved_at=NULL, resolution_approved_by=NULL, last_evidence_at=NULL,
        visual_severity='unknown', assigned_team_id=NULL, accepted_at=NULL WHERE id=$1`, [id]);
      await incidents.audit(tx, { actor: actor.id, action: 'incident_reopened', targetType: 'incident', target: id, incident: id,
        reason, metadata: { previous_episode: row.episode }, time });
      return incidents.transition(tx, { ...row, last_evidence_at: null }, 'active', actor.id, reason, time);
    });
  }

  async function updateUser(actor, id, fields) {
    const reason = textField(fields.reason, 'Reason', 450, true);
    const role = fields.role;
    check(roles.includes(role), 400, 'Choose a valid role.');
    check(actor.id !== id, 409, 'Ask another administrator to change your role.');
    const team = role === 'response_team' ? uuid(fields.team_id, 'team ID') : null;
    return db.transaction(async tx => {
      const previous = await one(tx, 'SELECT * FROM users WHERE id=$1', [id]);
      check(previous, 404, 'Account not found. The user must sign in first.');
      if (team) check(await one(tx, 'SELECT id FROM teams WHERE id=$1', [team]), 404, 'Team not found.');
      const result = await one(tx, 'UPDATE users SET role=$2, team_id=$3 WHERE id=$1 RETURNING *', [id, role, team]);
      await incidents.audit(tx, { actor: actor.id, action: 'account_role_changed', targetType: 'account', target: id,
        reason, metadata: { previous_role: previous.role, previous_team_id: previous.team_id, role, team_id: team }, time: clock() });
      return result;
    });
  }

  return { ...incidents, report, moderate, reviewReport, moveReport, mergeIncidents, assign, teamOwns, progress, submitProof, reviewProof, adminStatus, updateUser };
}

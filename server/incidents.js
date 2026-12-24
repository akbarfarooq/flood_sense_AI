import { randomUUID } from 'node:crypto';
import { one } from './db.js';
import { check, effectiveStatus, freshness, minute } from './rules.js';

export function createIncidentTools(config) {
  const currentIncident = async (db, id) => {
    const row = await one(db, 'SELECT * FROM incidents WHERE id = $1', [id]);
    check(row, 404, 'Incident not found.');
    return row;
  };

  async function history(db, incident, previous, next, actor, reason, time) {
    await db.query(`INSERT INTO incident_status_history
      (id, incident_id, previous_status, new_status, changed_by, reason, changed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [randomUUID(), incident, previous, next, actor, reason, time]);
  }

  async function audit(db, { actor = null, action, targetType, target, incident = null, reason, metadata = {}, time }) {
    await db.query(`INSERT INTO audit_logs
      (id, actor_user_id, action, target_type, target_id, incident_id, reason, metadata, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [randomUUID(), actor, action, targetType, target, incident, reason, metadata, time]);
  }

  async function create(db, input, actor, time, recurring = null) {
    const row = await one(db, `INSERT INTO incidents
      (id, latitude, longitude, road_name, road_key, area, status, workflow_status, created_at, updated_at, recurring_from)
      VALUES ($1,$2,$3,$4,$5,$6,'active','active',$7,$7,$8) RETURNING *`,
    [randomUUID(), input.latitude, input.longitude, input.road, input.key, input.area, time, recurring]);
    await history(db, row.id, null, 'active', actor, recurring ? 'New episode near a resolved incident.' : 'Incident created from citizen evidence.', time);
    return row;
  }

  async function transition(db, row, workflow, actor, reason, time) {
    const next = effectiveStatus(workflow, row.last_evidence_at, time, config);
    const result = await one(db, 'UPDATE incidents SET status=$2, workflow_status=$3, updated_at=$4 WHERE id=$1 RETURNING *',
      [row.id, next, workflow, time]);
    if (next !== row.status || workflow !== row.workflow_status) {
      await history(db, row.id, row.status, next, actor, reason, time);
    }
    return result;
  }

  async function refresh(db, id, time, actor = null) {
    const row = await currentIncident(db, id);
    if (row.workflow_status === 'resolved') return row;
    const evidence = await one(db, `SELECT
        MAX(submitted_at) AS latest,
        (array_agg(ai_result->>'visual_severity' ORDER BY submitted_at DESC, id DESC)
          FILTER (WHERE ai_result->>'waterlogging_detected' = 'yes'
            AND ai_result->>'visual_severity' IN ('low','moderate','severe')))[1] AS severity
      FROM reports WHERE incident_id=$1 AND episode=$2 AND moderation_status='accepted' AND gps_accuracy_m <= $3`,
    [id, row.episode, config.accuracy]);
    let workflow = row.workflow_status;
    if (evidence.latest && workflow === 'rejected') workflow = 'active';
    if (!evidence.latest && ['active', 'assigned', 'in_progress'].includes(workflow) && row.last_evidence_at) {
      workflow = 'rejected';
      await db.query('UPDATE incidents SET assigned_team_id=NULL, accepted_at=NULL WHERE id=$1', [id]);
    }
    await db.query('UPDATE incidents SET last_evidence_at=$2, visual_severity=$3 WHERE id=$1',
      [id, evidence.latest, evidence.severity || 'unknown']);
    return transition(db, { ...row, last_evidence_at: evidence.latest }, workflow, actor, 'Qualifying evidence changed.', time);
  }

  async function tick(db, time) {
    const { rows } = await db.query(`SELECT * FROM incidents WHERE last_evidence_at IS NOT NULL
      AND workflow_status IN ('active','assigned','in_progress')`);
    for (const row of rows) {
      if (effectiveStatus(row.workflow_status, row.last_evidence_at, time, config) !== row.status) {
        await transition(db, row, row.workflow_status, null, 'Evidence freshness threshold reached.', time);
      }
    }
  }

  const visible = "(last_evidence_at IS NOT NULL OR workflow_status = 'resolved') AND workflow_status <> 'rejected'";
  const summary = `SELECT i.*, t.name AS assigned_team_name,
      (SELECT count(DISTINCT r.user_id)::int FROM reports r
        WHERE r.incident_id=i.id AND r.episode=i.episode AND r.moderation_status='accepted'
          AND r.gps_accuracy_m <= $1 AND r.submitted_at >= COALESCE(i.resolved_at, $2::timestamptz) - $3::int * interval '1 minute') AS reporter_count,
      (SELECT count(*)::int FROM reports r WHERE r.incident_id=i.id AND r.episode=i.episode
        AND r.moderation_status <> 'rejected') AS submission_count,
      CASE WHEN photo.storage_key IS NOT NULL THEN photo.id END AS photo_id,
      photo.ai_status AS latest_ai_status, photo.ai_result AS latest_ai_result,
      EXISTS (SELECT 1 FROM reports r WHERE r.incident_id=i.id AND r.episode=i.episode AND r.moderation_status='pending'
        AND r.ai_result->>'waterlogging_detected' = 'no' AND r.ai_result->>'is_road_scene' = 'true') AS has_conflict,
      (SELECT rs.review_status FROM resolution_submissions rs WHERE rs.incident_id=i.id AND rs.episode=i.episode
        ORDER BY rs.submitted_at DESC LIMIT 1) AS resolution_status
    FROM incidents i LEFT JOIN teams t ON t.id=i.assigned_team_id
    LEFT JOIN LATERAL (
      SELECT id, ai_status, ai_result, storage_key FROM reports WHERE incident_id=i.id AND episode=i.episode
        AND moderation_status='accepted' AND gps_accuracy_m <= $1 ORDER BY submitted_at DESC, id DESC LIMIT 1
    ) photo ON true`;

  function publicSummary(row, time) {
    const { id, latitude, longitude, road_name, area, status, visual_severity, last_evidence_at, reporter_count, submission_count,
      latest_ai_result, latest_ai_status, has_conflict, resolution_status, is_sample } = row;
    return {
      id, latitude, longitude, road_name, area, status, visual_severity, last_evidence_at, submission_count, is_sample,
      freshness: freshness(last_evidence_at, time, config),
      community_confirmation: {
        independent_report_count: reporter_count,
        label: reporter_count > 1 ? 'community_confirmed' : 'unverified',
      },
      ai: {
        status: latest_ai_status || 'pending',
        assessment: latest_ai_result?.waterlogging_detected || 'unclear',
        needs_review: Boolean(has_conflict || !latest_ai_result || latest_ai_result.requires_human_review),
        conflict: has_conflict,
      },
      latest_photo_url: row.photo_id ? `/api/incidents/${id}/photo` : null,
      resolution: { status: resolution_status || 'not_submitted' },
    };
  }

  async function list(db, time, { id, team, admin = false } = {}) {
    const args = [config.accuracy, time, config.episodeMinutes];
    const conditions = [];
    if (!admin && !team) conditions.push(`(${visible})`);
    if (id) conditions.push(`i.id=$${args.push(id)}`);
    if (team) conditions.push(`i.assigned_team_id=$${args.push(team)}`);
    const filter = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await db.query(`${summary} ${filter} ORDER BY COALESCE(i.last_evidence_at,i.created_at) DESC`, args);
    return rows.map(row => {
      const result = publicSummary(row, time);
      if (!admin && !team) return result;
      return { ...result, episode: row.episode, workflow_status: row.workflow_status, assigned_team_id: row.assigned_team_id,
        assigned_team_name: row.assigned_team_name, accepted_at: row.accepted_at, recurring_from: row.recurring_from, created_at: row.created_at };
    });
  }

  return { currentIncident, history, audit, create, transition, refresh, tick, list, visible };
}

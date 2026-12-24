import { randomUUID } from 'node:crypto';
import { one } from './db.js';
import { minute, roadKey } from './rules.js';

const id = suffix => `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;
const centralTeam = id(11);
const eastTeam = id(12);
export const demoUsers = [
  { id: id(1), key: 'citizen-a', name: 'Ayesha Khan', role: 'citizen' },
  { id: id(2), key: 'citizen-b', name: 'Hassan Ali', role: 'citizen' },
  { id: id(3), key: 'citizen-c', name: 'Sara Ahmed', role: 'citizen' },
  { id: id(4), key: 'team', name: 'Karachi Response Team', role: 'response_team', team: centralTeam },
  { id: id(6), key: 'team-east', name: 'East Response Team', role: 'response_team', team: eastTeam },
  { id: id(5), key: 'admin', name: 'Demo Administrator', role: 'admin' },
];

const samples = [
  { road: 'Shahrah-e-Faisal', area: 'PECHS', lat: 24.8598, lng: 67.0636, severity: 'severe', count: 3, age: 8, status: 'active' },
  { road: 'University Road', area: 'Gulshan-e-Iqbal', lat: 24.9128, lng: 67.0885, severity: 'moderate', count: 2, age: 18, status: 'assigned' },
  { road: 'Khayaban-e-Ittehad', area: 'DHA', lat: 24.8216, lng: 67.0679, severity: 'low', count: 1, age: 25, status: 'active' },
  { road: 'M. A. Jinnah Road', area: 'Saddar', lat: 24.8721, lng: 67.0289, severity: 'moderate', count: 2, age: 77, status: 'stale' },
  { road: 'Mai Kolachi Road', area: 'Clifton', lat: 24.8418, lng: 67.0010, severity: 'low', count: 2, age: 113, status: 'resolved' },
];

export async function seedDemo(db, workflow, now) {
  await db.transaction(async tx => {
    await tx.query(`INSERT INTO teams (id,name,service_area) VALUES
      ($1,'Karachi Central Response','Central Karachi'), ($2,'Karachi East Response','East Karachi') ON CONFLICT DO NOTHING`, [centralTeam, eastTeam]);
    for (const user of demoUsers) {
      await tx.query(`INSERT INTO users (id,name,email,role,team_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [user.id, user.name, `${user.key}@floodsense.test`, user.role, user.team || null]);
    }
    for (const [index, sample] of samples.entries()) {
      const incidentId = id(100 + index);
      if (await one(tx, 'SELECT id FROM incidents WHERE id=$1', [incidentId])) continue;
      const last = new Date(now - sample.age * minute);
      const first = new Date(last - (sample.count - 1) * 2 * minute);
      const team = sample.status === 'assigned' ? centralTeam : null;
      const status = sample.status === 'stale' ? 'active' : sample.status;
      const resolved = sample.status === 'resolved' ? new Date(last.valueOf() + 30 * minute) : null;
      await tx.query(`INSERT INTO incidents
        (id,latitude,longitude,road_name,road_key,area,status,workflow_status,assigned_team_id,last_evidence_at,
         visual_severity,created_at,updated_at,resolved_at,resolution_approved_by,is_sample)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$10,$13,$14,true)`, [
        incidentId, sample.lat, sample.lng, sample.road, roadKey(sample.road), sample.area, sample.status,
        status, team, last, sample.severity, first, resolved, resolved ? demoUsers[5].id : null,
      ]);
      await workflow.history(tx, incidentId, null, 'active', null, 'Illustrative incident loaded for the local demo.', first);
      if (sample.status !== 'active') await workflow.history(tx, incidentId, 'active', sample.status, null, 'Illustrative incident state.', resolved || last);
      for (let i = 0; i < sample.count; i++) {
        const reportId = randomUUID();
        const submitted = new Date(first.valueOf() + i * 2 * minute);
        await tx.query(`INSERT INTO reports
          (id,request_id,incident_id,episode,user_id,latitude,longitude,gps_accuracy_m,road_name,road_key,area,
          submitted_at,moderation_status,moderation_reason,ai_status,ai_result,ai_model,ai_processed_at)
          VALUES ($1,$1,$2,1,$3,$4,$5,14,$6,$7,$8,$9,'accepted','Illustrative evidence','completed',$10,'demo-fixture',$9)`,
        [reportId, incidentId, demoUsers[i].id, sample.lat, sample.lng, sample.road, roadKey(sample.road), sample.area, submitted,
          { is_road_scene: true, waterlogging_detected: 'yes', visual_severity: sample.severity, image_quality: 'good',
            confidence: 0.88, reason: 'Illustrative assessment for the local demo.', requires_human_review: false }]);
      }
    }
  });
}

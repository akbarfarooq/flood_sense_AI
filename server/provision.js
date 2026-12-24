import { randomUUID } from 'node:crypto';
import { getConfig } from './config.js';
import { openDatabase, one } from './db.js';
import { createIncidentTools } from './incidents.js';

const [email, role, teamName] = process.argv.slice(2);
if (!email || !['admin', 'response_team', 'citizen'].includes(role) || (role === 'response_team' && !teamName?.trim())) {
  console.error('Usage: npm run setup:account -- email@example.com admin');
  console.error('       npm run setup:account -- email@example.com response_team "Team name"');
  process.exitCode = 1;
} else {
  const config = getConfig();
  const db = await openDatabase({ databaseUrl: config.databaseUrl });
  try {
    const user = await db.transaction(async tx => {
      const profile = await one(tx, 'SELECT * FROM users WHERE lower(email)=lower($1)', [email]);
      if (!profile) throw new Error('The account must sign in through FloodSense once before provisioning.');
      let team = null;
      if (role === 'response_team') {
        team = await one(tx, `INSERT INTO teams (id,name) VALUES ($1,$2)
          ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING *`, [randomUUID(), teamName.trim()]);
      }
      await tx.query('UPDATE users SET role=$2, team_id=$3 WHERE id=$1', [profile.id, role, team?.id ?? null]);
      await createIncidentTools(config).audit(tx, {
        action: 'account_role_provisioned', targetType: 'account', target: profile.id,
        reason: 'Server operator provisioned this application role.',
        metadata: { previous_role: profile.role, role, team_id: team?.id ?? null }, time: new Date(),
      });
      return profile;
    });
    console.log(`Application role saved for ${user.email}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally { await db.close(); }
}

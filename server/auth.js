import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { one } from './db.js';
import { check, minute } from './rules.js';

const hash = token => createHash('sha256').update(token).digest('hex');
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

export function supabaseClients(config) {
  if (config.demo) return {};
  return {
    admin: createClient(config.supabaseUrl, config.secretKey, options),
    auth: createClient(config.supabaseUrl, config.publishableKey, options),
  };
}

export function createAuth(db, config, clients, clock, demoUsers) {
  async function identify(req) {
    const match = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '');
    check(match && match[1].length <= 8192, 401, 'Sign in to continue.');
    const token = match[1];
    if (config.demo) {
      const user = await one(db, `SELECT u.* FROM demo_sessions s JOIN users u ON u.id=s.user_id
        WHERE s.token_hash=$1 AND s.expires_at > $2`, [hash(token), clock()]);
      check(user, 401, 'This demo session has expired. Sign in again.');
      return user;
    }
    const { data, error } = await clients.auth.auth.getUser(token);
    if (error && (!error.status || error.status >= 500)) check(false, 503, 'Sign-in verification is temporarily unavailable.');
    check(data?.user && !error, 401, 'This session is invalid or expired. Sign in again.');
    const { id, email, user_metadata: metadata } = data.user;
    const profile = await one(db, 'SELECT * FROM users WHERE id=$1', [id]);
    if (profile) return profile;
    const name = typeof metadata?.display_name === 'string' ? metadata.display_name.trim().slice(0, 80) : '';
    return one(db, `INSERT INTO users (id,name,email) VALUES ($1,$2,$3)
      ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email RETURNING *`, [id, name || 'Citizen', email || '']);
  }

  function requireRole(...allowed) {
    return async (req, _res, next) => {
      req.actor = await identify(req);
      check(allowed.length === 0 || allowed.includes(req.actor.role), 403, 'Your account does not have access to this action.');
      next();
    };
  }

  async function demoSignIn(account) {
    check(config.demo, 404, 'Page not found.');
    const user = demoUsers.find(item => item.key === account);
    check(user, 400, 'Choose a demo account.');
    const token = randomBytes(32).toString('base64url');
    await db.transaction(async tx => {
      await tx.query('DELETE FROM demo_sessions WHERE expires_at <= $1', [clock()]);
      await tx.query('INSERT INTO demo_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)',
        [hash(token), user.id, new Date(clock().valueOf() + 8 * 60 * minute)]);
    });
    return { access_token: token };
  }

  async function demoSignOut(req) {
    check(config.demo, 404, 'Page not found.');
    const token = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '')?.[1];
    if (token) await db.query('DELETE FROM demo_sessions WHERE token_hash=$1', [hash(token)]);
  }

  return { requireRole, demoSignIn, demoSignOut };
}

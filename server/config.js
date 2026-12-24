import { resolve } from 'node:path';

const env = process.env;
const integer = (name, fallback, min = 1) => {
  if (!env[name]) return fallback;
  const value = Number(env[name]);
  if (!Number.isSafeInteger(value) || value < min) throw new Error(`${name} must be an integer ≥ ${min}`);
  return value;
};

export function getConfig({ demo = false } = {}) {
  const port = integer('PORT', 3000, 0);
  const config = {
    demo, port,
    host: env.HOST || '127.0.0.1',
    publicOrigin: env.PUBLIC_ORIGIN || `http://localhost:${port}`,
    dataDir: resolve(env.FLOODSENSE_DATA_DIR || '.data'),
    databaseUrl: demo ? null : env.DATABASE_URL,
    supabaseUrl: env.SUPABASE_URL,
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
    secretKey: env.SUPABASE_SECRET_KEY,
    bucket: env.SUPABASE_STORAGE_BUCKET || 'floodsense-evidence',
    geminiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    radius: integer('GROUP_RADIUS_METRES', 100),
    episodeMinutes: integer('EPISODE_WINDOW_MINUTES', 360),
    confirmationMinutes: integer('NEEDS_CONFIRMATION_MINUTES', 30),
    staleMinutes: integer('STALE_MINUTES', 60),
    accuracy: integer('GPS_ACCURACY_LIMIT_METRES', 75),
    proofMinutes: integer('PROOF_MAX_AGE_MINUTES', 60),
  };
  if (config.staleMinutes <= config.confirmationMinutes || config.episodeMinutes < config.staleMinutes) {
    throw new Error('Set NEEDS_CONFIRMATION_MINUTES < STALE_MINUTES ≤ EPISODE_WINDOW_MINUTES');
  }
  if (!demo) {
    for (const [name, value] of Object.entries({
      DATABASE_URL: config.databaseUrl, SUPABASE_URL: config.supabaseUrl,
      SUPABASE_PUBLISHABLE_KEY: config.publishableKey, SUPABASE_SECRET_KEY: config.secretKey,
    })) {
      if (!value) throw new Error(`Set ${name} in .env or run npm run demo for the local workspace.`);
    }
  } else if (!['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
    throw new Error('The demo sign-in is local only. Set HOST to a loopback address.');
  }
  return config;
}

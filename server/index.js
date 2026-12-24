import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import next from 'next';
import { getConfig } from './config.js';
import { createApp } from './app.js';

const config = getConfig({ demo: process.argv.includes('--demo') });
const dev = process.argv.includes('--dev');
const authOrigin = config.demo ? '' : new URL(config.supabaseUrl).origin;

const server = createServer();
const frontend = next({ dev, hostname: config.host, port: config.port, httpServer: server });
await frontend.prepare();
const pageRequest = frontend.getRequestHandler();
const service = await createApp(config);

server.on('request', (request, response) => {
  if (/^\/api(?:[/?]|$)/.test(request.url)) {
    service.app(request, response);
    return;
  }
  const nonce = randomBytes(16).toString('base64');
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data: https://tile.openstreetmap.org",
    `connect-src 'self'${authOrigin ? ` ${authOrigin}` : ''}${dev ? ' ws: wss:' : ''}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
  request.headers['content-security-policy'] = csp;
  response.setHeader('Content-Security-Policy', csp);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  pageRequest(request, response).catch(error => {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
});
server.listen(config.port, config.host, () => {
  console.log(`FloodSense AI ${config.demo ? 'demo' : 'server'} is running at http://${config.host}:${server.address().port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(async () => {
      await Promise.all([service.close(), frontend.close()]);
      process.exit(0);
    });
  });
}

import { getConfig } from './config.js';
import { createApp } from './app.js';

const config = getConfig({ demo: process.argv.includes('--demo') });
const service = await createApp(config);
const server = service.app.listen(config.port, config.host, () => {
  console.log(`FloodSense AI ${config.demo ? 'demo' : 'server'} is running at http://${config.host}:${server.address().port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(async () => {
      await service.close();
      process.exit(0);
    });
  });
}

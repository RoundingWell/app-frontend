import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { preview } from 'vite';

const spec = process.argv[2];
if (!spec || process.argv.length !== 3) throw new Error('Usage: npm run test:e2e:spec -- <spec-path>');

const server = await preview({ mode: 'test', preview: { strictPort: true } });
try {
  // Cypress expects its CLI and app to receive the same signal. Give them their own process group.
  const cypress = spawn('cypress', ['run', '--spec', spec], { stdio: 'inherit', detached: true });
  function interrupt(signal) {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    process.kill(-cypress.pid, signal);
  }
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);

  const [status] = await once(cypress, 'close');
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
  process.exitCode ??= status ?? 1;
} finally {
  await server.close();
}

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { preview } from 'vite';

function getSpec(args) {
  const spec = args[0] && relative(process.cwd(), args[0]).split(sep).join('/');
  // Cypress interprets commas and glob patterns even in a single --spec argument.
  if (args.length !== 1 || !/^src\/[\w./-]+\.e2e\.cy\.js$/.test(spec)) {
    throw new Error('Usage: npm run test:e2e:spec -- <src/path/to/spec.e2e.cy.js>');
  }
  if (!statSync(spec, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`E2E spec not found: ${ spec }`);
  }
  return spec;
}

async function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' });
  let interrupted;
  function forward(signal) {
    interrupted = signal;
    child.kill(signal);
  }

  process.once('SIGINT', forward);
  process.once('SIGTERM', forward);
  try {
    const [status, signal] = await once(child, 'close');
    if (interrupted || signal) throw new Error(`Interrupted by ${ interrupted || signal }`);
    return status;
  } finally {
    process.off('SIGINT', forward);
    process.off('SIGTERM', forward);
  }
}

async function main() {
  const spec = getSpec(process.argv.slice(2));
  const build = await run('npm', ['run', 'build', '--', '--mode', 'test']);
  if (build !== 0) return build;

  // preview() resolves after listening on the configured test port.
  const server = await preview({ mode: 'test', preview: { strictPort: true } });
  try {
    server.printUrls();
    process.stdout.write(`Running E2E spec: ${ spec }\n`);
    return await run(process.execPath, [resolve('node_modules/cypress/bin/cypress'), 'run', '--spec', spec]);
  } finally {
    await server.close();
  }
}

try {
  process.exitCode = await main();
} catch(error) {
  process.stderr.write(`test:e2e:spec: ${ error.message }\n`);
  process.exitCode = 1;
}

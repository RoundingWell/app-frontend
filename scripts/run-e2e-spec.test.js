import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import pkg from '../package.json' with { type: 'json' };

const spec = 'src/example/list.e2e.cy.js';

// Run the actual npm entry point and Vite preview with a tiny build and Cypress stand-in.
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'e2e-spec-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  symlinkSync(resolve('scripts'), join(cwd, 'scripts'), 'junction');
  mkdirSync(join(cwd, 'src/example'), { recursive: true });
  writeFileSync(join(cwd, spec), '');
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({
    scripts: {
      'test:e2e:spec': pkg.scripts['test:e2e:spec'],
      'build': 'node build.cjs',
    },
  }));
  writeFileSync(join(cwd, 'build.cjs'), `
    const fs = require('node:fs');
    fs.mkdirSync('dist');
    fs.writeFileSync('dist/index.html', process.argv.slice(2).join(' '));
    process.exitCode = Number(process.env.BUILD_STATUS || 0);
  `);
  writeFileSync(join(cwd, 'vite.config.mjs'), `
    export default ({ mode }) => {
      if (mode !== 'test') throw new Error('Expected test mode');
      return { preview: { host: '127.0.0.1', port: Number(process.env.TEST_PORT) } };
    };
  `);
  mkdirSync(join(cwd, 'node_modules/cypress/bin'), { recursive: true });
  writeFileSync(join(cwd, 'node_modules/cypress/bin/cypress'), `
    const fs = require('node:fs');
    fs.appendFileSync('calls', JSON.stringify(process.argv.slice(2)) + '\\n');
    fetch('http://127.0.0.1:' + process.env.TEST_PORT, { signal: AbortSignal.timeout(3000) })
      .then(response => response.text())
      .then(text => {
        require('node:assert/strict').equal(text, '--mode test');
        process.exitCode = Number(process.env.SPEC_STATUS || 0);
      });
  `);

  function run(args, env = {}) {
    const result = spawnSync('npm', ['run', 'test:e2e:spec', '--', ...args], {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.ifError(result.error);
    return result;
  }

  return { cwd, run };
}

async function listen(server, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('rejects missing, multiple, pattern, component and nonexistent specs before building', t => {
  const { cwd, run } = fixture(t);
  writeFileSync(join(cwd, 'src/list.component.cy.js'), '');
  writeFileSync(join(cwd, 'outside.e2e.cy.js'), '');
  const invalid = [
    [],
    [spec, spec],
    [`${ spec },${ spec }`],
    ['src/**/*.e2e.cy.js'],
    ['src/list.component.cy.js'],
    ['outside.e2e.cy.js'],
    [spec, '--headed'],
  ];
  for (const args of invalid) {
    const result = run(args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Usage:/);
  }
  const missing = run(['src/missing.e2e.cy.js']);
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /E2E spec not found/);
  assert.ok(!existsSync(join(cwd, 'dist')));
});

test('build failure stops before Cypress and keeps the exit code', t => {
  const { cwd, run } = fixture(t);
  const result = run([spec], { BUILD_STATUS: '7' });
  assert.equal(result.status, 7, result.stderr);
  assert.ok(!existsSync(join(cwd, 'calls')));
});

for (const status of [0, 9]) {
  test(`runs one spec against a ready preview and releases the port after exit ${ status }`, async t => {
    const { cwd, run } = fixture(t);
    const server = createServer();
    const port = await listen(server);
    await new Promise(done => server.close(done));

    const result = run([spec], { TEST_PORT: port, SPEC_STATUS: status });
    assert.equal(result.status, status, result.stderr);
    assert.equal(readFileSync(join(cwd, 'calls'), 'utf8'), `${ JSON.stringify(['run', '--spec', spec]) }\n`);
    await listen(server, port);
    server.close();
  });
}

test('busy preview port leaves the existing server alone and skips Cypress', async t => {
  const { cwd, run } = fixture(t);
  const server = createServer((req, res) => res.end('other server'));
  t.after(() => server.close());
  const port = await listen(server);
  const result = run([spec], { TEST_PORT: port });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /already in use/);
  assert.ok(!existsSync(join(cwd, 'calls')));
  const response = await fetch(`http://127.0.0.1:${ port }`);
  assert.equal(await response.text(), 'other server');
});

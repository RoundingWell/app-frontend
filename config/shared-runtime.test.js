import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

test('production app starts with an older automatic-view Datadog bundle', async() => {
  // /shared/datadog.js can still be cached when the app entry changes.
  const runtime = `
    export function initRum() {}
    export function initLogs() {}
    export function startRum() {}
    export function setUser() {}
    export function addError() {}
    export function addAction() {}
  `;
  const config = `
    export function getDatadogLogsOptions() {}
    export function getDatadogRumOptions() {}
  `;
  const { outputFiles } = await build({
    entryPoints: ['src/js/datadog.js'],
    bundle: true,
    write: false,
    format: 'esm',
    define: { _PRODUCTION_: 'true', _TEST_: 'false' },
    alias: {
      'js': './src/js',
      '@roundingwell/care-ops-config': `data:text/javascript,${ config }`,
      '@roundingwell/care-ops-datadog': `data:text/javascript,${ runtime }`,
    },
  });

  const app = await import(`data:text/javascript,${ encodeURIComponent(outputFiles[0].text) }`);
  assert.doesNotThrow(() => {
    app.initDataDog();
    app.trackRouteView({ name: 'worklist', url: new URL('https://example.test/one/worklist/owned-by') });
  });
});

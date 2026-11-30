import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { rollup } from 'rollup';

const source = resolve('packages/router');
const dest = resolve('pilot-package');
mkdirSync(dest, { recursive: true });
for (const name of ['readme.md', 'changelog.md', 'DESIGN.md', 'PROVENANCE.md', 'license.txt', 'examples']) {
  cpSync(join(source, name), join(dest, name), { recursive: true });
}
const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
manifest.version = '0.3.0-select-pilot.0';
delete manifest.scripts.prepack;
writeFileSync(join(dest, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

const transpile = {
  name: 'pilot-typescript',
  transform(contents, id) {
    if (!id.endsWith('.ts')) return;
    return { code: ts.transpileModule(contents, { compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext } }).outputText, map: null };
  },
};
for (const [entry, sub] of [['index','index.ts'], ['history','drivers/history.ts']]) {
  const bundle = await rollup({ input: join(source, 'src', sub), external: ['marionette', '@mnjs/utils'], plugins: [transpile] });
  try {
    await bundle.write({ file: join(dest, 'dist', entry + '.js'), format: 'es' });
    await bundle.write({ file: join(dest, 'dist', entry + '.cjs'), format: 'cjs', exports: 'named' });
  } finally { await bundle.close(); }
}

const esm = join(dest, 'dist/types/esm');
const cjs = join(dest, 'dist/types/cjs');
const sourceOptions = {
  module: 'NodeNext', moduleResolution: 'NodeNext', target: 'ES2024',
  lib: ['ES2024','DOM'], strict: true, allowImportingTsExtensions: true,
  declaration: true, emitDeclarationOnly: true, rewriteRelativeImportExtensions: true,
  noEmitOnError: true, types: [], rootDir: join(source,'src'), outDir: esm,
};
writeFileSync('tsconfig.select-pilot-dist.json', JSON.stringify({ compilerOptions: sourceOptions, include: ['packages/router/src/**/*.ts'] }));
execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.select-pilot-dist.json'], {stdio:'inherit'});
cpSync(esm, cjs, { recursive: true });
writeFileSync(join(cjs, 'package.json'), '{"type":"commonjs"}\n');

import { build } from 'esbuild';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { createManifest, MANIFEST_NAME, NODE_RUNTIME } from './bundle-manifest.mjs';

rmSync('dist', { recursive: true, force: true });

await build({
  entryPoints: { index: 'src/index.ts', cli: 'src/cli.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: NODE_RUNTIME,
  format: 'cjs',
  sourcemap: false,
  minify: false,
  legalComments: 'eof',
  logLevel: 'info',
});

if (!existsSync('dist/index.js') || !existsSync('dist/cli.js')) {
  throw new Error('Build did not produce dist/index.js and dist/cli.js');
}

writeFileSync(`dist/${MANIFEST_NAME}`, `${JSON.stringify(createManifest('dist'), null, 2)}\n`, 'utf8');

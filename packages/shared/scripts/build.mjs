// Compiles the shared package with the TypeScript compiler located by Node's module resolution,
// not through a `tsc` shim on PATH, so it works however the install laid out node_modules.
// On Vercel (Root Directory = apps/web) `npm install` runs inside the web workspace and installs
// only that workspace's dependency tree, so typescript must be a devDependency of apps/web.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const tsc = require.resolve('typescript/bin/tsc');
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const result = spawnSync(process.execPath, [tsc, '-p', join(packageRoot, 'tsconfig.build.json')], {
  cwd: packageRoot,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);

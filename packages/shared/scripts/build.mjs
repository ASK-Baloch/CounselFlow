// Compiles the shared package with the TypeScript compiler located by Node's module resolution,
// not through the `tsc` shim in node_modules/.bin. Vercel's restored install cache has been seen
// without .bin shims ("tsc: command not found", and earlier "husky: command not found") even
// though the packages themselves were installed; resolving the package directly avoids that.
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

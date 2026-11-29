import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve through Node so this works whether npm hoists pdfjs-dist to the workspace root or not.
const require = createRequire(import.meta.url);
const source = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs');
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(webRoot, 'public/pdf-worker/pdf.worker.min.mjs');
await mkdir(dirname(target), { recursive: true });
await copyFile(source, target);
console.log('[CounselFlow] PDF.js worker copied to public/pdf-worker.');

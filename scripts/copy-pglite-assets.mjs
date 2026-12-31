import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const sourceDir = join(rootDir, 'node_modules', '@electric-sql', 'pglite', 'dist');
const targetDir = join(rootDir, 'public', 'pglite');

const REQUIRED_FILES = ['pglite.wasm', 'pglite.data'];

const isPrebuild = process.env.npm_lifecycle_event === 'prebuild';

if (!existsSync(sourceDir)) {
  if (isPrebuild) {
    console.error(`[copy-pglite-assets] Missing source directory: ${sourceDir}`);
    process.exit(1);
  }
  console.log('[copy-pglite-assets] PGlite dist not present yet; skipping.');
  process.exit(0);
}

mkdirSync(targetDir, { recursive: true });

let missingCount = 0;
for (const filename of REQUIRED_FILES) {
  const src = join(sourceDir, filename);
  const dest = join(targetDir, filename);
  if (!existsSync(src)) {
    console.error(`[copy-pglite-assets] Missing asset: ${src}`);
    missingCount += 1;
    continue;
  }
  copyFileSync(src, dest);
}

if (missingCount > 0) {
  process.exit(1);
}

console.log(`[copy-pglite-assets] Copied ${REQUIRED_FILES.join(', ')} -> public/pglite/`);

// Token Radar entrypoint (Node 22, standard library only, zero network).
// Reads the sealed DefiLlama snapshot, computes empirical range valuations and uncertainty
// decompositions for all watchlist + early pre-token protocols, writes board.json & data.js,
// copies static dashboard/ and screenshots/, and emits canonical dossier.json via vendor/makefun-board.ts.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDataScript, buildRadar, parseSnapshot, validateBoard } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function readCliArg(name: string, fallback: string): string {
  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const prefix = `${flag}=`;
  const eq = process.argv.find((a) => a.startsWith(prefix));
  return eq !== undefined ? eq.slice(prefix.length) : fallback;
}

function copyDirectoryFlat(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const names = readdirSync(fromDir).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const copied: string[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const src = join(fromDir, name);
    if (!statSync(src).isFile()) continue;
    if (!PLAIN_NAME.test(name)) {
      process.stderr.write(`token-radar: invalid file name ${name}\n`);
      process.exit(1);
    }
    copyFileSync(src, join(toDir, name));
    copied.push(name);
  }
  return copied;
}

const inputArg = readCliArg('input', '/input');
const inputPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputPath)) {
  process.stderr.write(`token-radar: snapshot not found at ${inputPath}\n`);
  process.exit(2);
}

const outputDir = readCliArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const skipDossier = process.argv.includes('--skip-dossier');

const snapshot = parseSnapshot(readFileSync(inputPath, 'utf8'));
const { board, dataset } = buildRadar(snapshot);
const boardError = validateBoard(board, snapshot);
if (boardError !== null) {
  process.stderr.write(`token-radar: board validation failed: ${boardError}\n`);
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ model_version: dataset.model_version, as_of: dataset.as_of, rows: board })}\n`);
writeFileSync(join(outputDir, 'data.js'), buildDataScript(dataset));

const dashFiles = copyDirectoryFlat(join(ROOT, 'dashboard'), join(outputDir, 'dashboard'));
const shotFiles = copyDirectoryFlat(join(ROOT, 'screenshots'), join(outputDir, 'screenshots'));
const dashTotalBytes = dashFiles.reduce((sum, name) => sum + statSync(join(outputDir, 'dashboard', name)).size, 0);

if (!skipDossier) {
  if (shotFiles.length < 3 || shotFiles.length > 4) {
    process.stderr.write(`token-radar: expected 3-4 screenshots in screenshots/, found ${shotFiles.length}\n`);
    process.exit(1);
  }
  const dossierBytes = buildDossier(outputDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: DASHBOARD_CAPS,
  });
  writeFileSync(join(outputDir, 'dossier.json'), dossierBytes);
  process.stdout.write(
    `token-radar v2: scored ${board.length} pre-token protocols (${dataset.audit_counts.watchlist} watchlist + ${dataset.audit_counts.early} early; ${dataset.audit_counts.total} audited, ${dataset.audit_counts.live_comps} live comps)\n` +
      `token-radar v2: wrote board.json, data.js, dashboard/ (${dashFiles.length} files, ${dashTotalBytes} bytes), screenshots/ (${shotFiles.length} images), dossier.json (${dossierBytes.length} bytes)\n`,
  );
} else {
  process.stdout.write(
    `token-radar: preview mode wrote board.json, data.js, dashboard/ (${dashFiles.length} files, ${dashTotalBytes} bytes); skipped dossier.json\n`,
  );
}

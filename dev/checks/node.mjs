#!/usr/bin/env node
// Run one of the *.test.ts checks in this folder:  node dev/checks/node.mjs rounding
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const name = process.argv[2];
if (!name) throw new Error('which check? e.g. rounding, outline-holes, fill-emulator');
const here = dirname(fileURLToPath(import.meta.url));
const out = join(mkdtempSync(join(tmpdir(), 'foolscap-')), `${name}.test.mjs`);
await esbuild.build({ entryPoints: [join(here, `${name}.test.ts`)], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'warning' });
process.exit(spawnSync(process.execPath, ['--test', '--test-reporter=tap', out], { stdio: 'inherit' }).status ?? 1);

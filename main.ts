// main.ts — hands Hearth Ledger in.
//
// The site is app/: plain static files a browser opens at app/index.html, with
// no build step and nothing that runs from a style, module or image on another
// origin. This program copies app/ and screenshots/ from beside this file into
// the output directory and writes dossier.json there with the vendored make.fun
// dossier builder, whose text is what the judge reads: the screenshots as a
// contact sheet and an outline of the source.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output, and
// it is never a fact the site itself depends on:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Leave vendor/makefun-frontend.ts exactly as the kit hands it out: the gate
// rebuilds dossier.json with its own copy of that library and compares the two
// byte for byte.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-frontend.ts';

const SOURCE = fileURLToPath(new URL('.', import.meta.url));

// The scorer's own caps: text_max_bytes shapes the dossier's bytes; the rest
// mirror the limits the scorer refuses an entry for, so a local run fails here
// before the server ever sees the entry.
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  app_max_files: 993,
  app_max_bytes: 16777216
};

const target = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const copyTree = (name, required) => {
  const from = join(SOURCE, name);
  if (!existsSync(from)) {
    if (required) throw new Error('the site is missing: ' + from);
    return;
  }
  cpSync(from, join(target, name), { recursive: true });
};

const handIn = () => {
  mkdirSync(target, { recursive: true });

  // app/ is the entry itself; screenshots/ is the sheet the judge looks at first.
  copyTree('app', true);
  mkdirSync(join(target, 'screenshots'), { recursive: true });
  copyTree('screenshots', false);

  const dossier = buildDossier(target, CAPS);
  writeFileSync(join(target, 'dossier.json'), dossier);
  process.stdout.write('wrote ' + join(target, 'dossier.json') + ' (' + dossier.length + ' bytes)\n');
};

handIn();

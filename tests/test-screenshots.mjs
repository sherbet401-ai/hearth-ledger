/* tests/test-screenshots.mjs — node --test; no dependencies.
 *
 * The screenshot tool's own gate, tested without a browser: every rule RULES.txt line 20 states is
 * asserted against a made-up directory, so a change that would let an over-limit image through fails
 * here rather than at the bounty's scorer. The PNGs are built by hand (zlib only) so the test needs no
 * fixture files and no image library.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { createHash, randomBytes } from 'node:crypto';
import { LIMIT, imageInfo, shotNameProblem, validateShots } from '../scripts/screenshots.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');

// ---------------------------------------------------------------- a minimal PNG writer

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

// RGB rows of noise: dense enough that a big frame cannot slip under the 256 KiB cap.
function makePng(width, height, { noise = false } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    if (noise) {
      // Real entropy: a repeating pattern deflates far under the cap and would not test it.
      randomBytes(width * 3).copy(raw, rowStart + 1);
    } else {
      raw.fill(0xe8, rowStart + 1, rowStart + 1 + width * 3);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function shotDir(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'shots-test-'));
  for (const [name, buffer] of Object.entries(files)) writeFileSync(path.join(dir, name), buffer);
  return dir;
}

// three passing images plus one phone-size one: the smallest set the kit accepts
function goodSet() {
  return {
    '1-cover.png': makePng(1280, 800),
    '2-ledger.png': makePng(1280, 800),
    '3-goals.png': makePng(1280, 800),
    '4-phone.png': makePng(390, 844),
  };
}

function expectFailure(dir, pattern) {
  assert.throws(() => validateShots(dir), (error) => {
    assert.match(error.message, pattern);
    return true;
  }, 'expected validateShots to refuse this directory');
}

// ---------------------------------------------------------------- the happy path

test('the real screenshots/ directory passes every limit', () => {
  const report = validateShots(path.join(REPO, 'screenshots'));
  assert.ok(report.length >= LIMIT.minFiles && report.length <= LIMIT.maxFiles);
  for (const row of report) {
    assert.ok(row.bytes <= LIMIT.maxBytes, row.file + ' is over 256 KiB');
    assert.ok(Math.max(row.width, row.height) <= LIMIT.maxLong, row.file + ' is too wide');
    assert.ok(Math.min(row.width, row.height) >= LIMIT.minShort, row.file + ' is too short');
    assert.equal(row.sha256.length, 64);
  }
  const phone = report.filter((row) => Math.min(row.width, row.height) >= LIMIT.minShort && Math.min(row.width, row.height) <= 460);
  assert.equal(phone.length, 1, 'exactly one shot is at phone size');
  assert.equal(report[0].file, report.map((row) => row.file).sort()[0], 'the cover is the first by name');
});

test('a hand-built set of four passes and reports its own bytes', () => {
  const dir = shotDir(goodSet());
  try {
    const report = validateShots(dir);
    assert.equal(report.length, 4);
    assert.deepEqual(report.map((row) => row.file), ['1-cover.png', '2-ledger.png', '3-goals.png', '4-phone.png']);
    assert.equal(report[3].width, 390);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- every rule, on its own

test('two images is too few and five is too many', () => {
  const few = shotDir({ '1-a.png': makePng(1280, 800), '2-b.png': makePng(1280, 800) });
  const many = shotDir({
    ...goodSet(),
    '5-extra.png': makePng(1280, 800),
  });
  try {
    expectFailure(few, /at least 3/);
    expectFailure(many, /at most 4/);
  } finally {
    rmSync(few, { recursive: true, force: true });
    rmSync(many, { recursive: true, force: true });
  }
});

test('an image over 256 KiB is refused by its byte count', () => {
  const big = makePng(1280, 1280, { noise: true });
  assert.ok(big.length > LIMIT.maxBytes, 'the fixture really is over the cap: ' + big.length);
  const dir = shotDir({ ...goodSet(), '3-goals.png': big });
  try {
    expectFailure(dir, /is \d+ bytes; the kit caps a screenshot at 262144/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a long side over 1280 and a short side under 360 are both refused', () => {
  const wide = shotDir({ '1-wide.png': makePng(1400, 800), '2-b.png': makePng(1280, 800), '3-c.png': makePng(1280, 800) });
  const short = shotDir({ '1-short.png': makePng(1280, 200), '2-b.png': makePng(1280, 800), '3-c.png': makePng(1280, 800) });
  try {
    expectFailure(wide, /long side must be at most 1280/);
    expectFailure(short, /short side must be at least 360/);
  } finally {
    rmSync(wide, { recursive: true, force: true });
    rmSync(short, { recursive: true, force: true });
  }
});

test('a truncated PNG, a non-image and a badly named file are refused', () => {
  const whole = makePng(1280, 800);
  const truncated = shotDir({
    '1-cut.png': whole.subarray(0, whole.length - 20),
    '2-b.png': whole,
    '3-c.png': whole,
  });
  const notImage = shotDir({ '1-text.png': Buffer.from('not a png at all'), '2-b.png': whole, '3-c.png': whole });
  const badName = shotDir({ '1 shot.png': whole, '2-b.png': whole, '3-c.png': whole });
  try {
    expectFailure(truncated, /truncated/);
    expectFailure(notImage, /not a PNG or JPEG/);
    expectFailure(badName, /name has a character outside/);
  } finally {
    for (const dir of [truncated, notImage, badName]) rmSync(dir, { recursive: true, force: true });
  }
});

test('an empty or missing screenshots directory is refused', () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'shots-empty-'));
  try {
    expectFailure(empty, /holds 0 image/);
    expectFailure(path.join(empty, 'nowhere'), /no screenshots directory/);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test('the image header reader names format, size and completeness', () => {
  const png = imageInfo(makePng(390, 844));
  assert.deepEqual(png, { format: 'png', width: 390, height: 844, whole: true });
  const cut = imageInfo(makePng(390, 844).subarray(0, 120));
  assert.equal(cut.whole, false);
  const jpeg = imageInfo(readFileSync(path.join(REPO, 'app', 'assets', 'mark.svg')));
  assert.equal(jpeg.format, 'unknown');
});

test('file names: letters, digits, dot, underscore and dash only', () => {
  assert.equal(shotNameProblem('1-overview.png'), null);
  assert.match(shotNameProblem('.hidden.png'), /starts with a dot/);
  assert.match(shotNameProblem('-dash.png'), /starts with a dash/);
  assert.match(shotNameProblem('sp ace.png'), /outside letters, digits/);
  assert.match(shotNameProblem('x'.repeat(200) + '.png'), /longer than 128/);
});

test('the digest in the report is the file\'s own sha256', () => {
  const dir = shotDir({ '1-a.png': makePng(1280, 800), '2-b.png': makePng(1280, 800), '3-c.png': makePng(390, 844) });
  try {
    const [first] = validateShots(dir);
    const expected = createHash('sha256').update(readFileSync(path.join(dir, first.file))).digest('hex');
    assert.equal(first.sha256, expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
/**
 * Zero-extra-npm-dep TapTap CN H5 Minigame ZIP Packager
 *
 * Builds with:
 *   - VITE_TARGET_PLATFORM=taptap
 *   - VITE_RELATIVE_BASE=1
 *   - vite build --base=./ --outDir .build-taptap
 *
 * Audits BEFORE zipping:
 *   - index.html exists at root
 *   - Zero absolute "/assets/" or "/draco/" refs in index.html (and audits built JS)
 *   - Zero foreign blocking CDN URLs in index.html
 *   - Zero hardcoded adUnitId identifiers in TapTap bundle
 *   - Total ZIP size < 35 MB
 *
 * Output:
 *   release/sky-chain-parkour-taptap-h5.zip
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT_DIR, '.build-taptap');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');
const OUTPUT_ZIP = path.join(RELEASE_DIR, 'sky-chain-parkour-taptap-h5.zip');

const MAX_ZIP_BYTES = 35 * 1024 * 1024;
const KEEP_BUILD = process.argv.includes('--keep-build');
const STRICT_ASSETS = process.argv.includes('--strict-assets') || process.argv.includes('--strict');

const FOREIGN_CDN_PATTERNS = [
  /sdk\.crazygames\.com/i,
  /crazygames\.com/i,
  /discordsays\.com/i,
  /discord\.com\/api/i,
  /fonts\.googleapis\.com/i,
  /fonts\.gstatic\.com/i,
  /googleapis\.com/i,
  /googletagmanager\.com/i,
  /googlesyndication\.com/i,
  /doubleclick\.net/i,
  /cdn\.jsdelivr\.net/i,
  /unpkg\.com/i,
  /cdnjs\.cloudflare\.com/i,
];

const ABSOLUTE_ASSET_REGEX = /(["'`])\/(?:assets|draco)\//g;

// Standard IEEE 802.3 CRC32 table for pure-Node ZIP creation
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

function collectFilesRecursive(dir, baseDir = dir) {
  const entries = [];
  const items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    const abs = path.join(dir, item.name);
    if (item.isDirectory()) {
      entries.push(...collectFilesRecursive(abs, baseDir));
    } else if (item.isFile()) {
      const relPosix = path.relative(baseDir, abs).split(path.sep).join('/');
      entries.push({ abs, relPosix });
    }
  }
  return entries;
}

/**
 * Pure-Node PKZIP 2.0 writer (zero external dependencies, POSIX forward-slash paths).
 * Automatically chooses DEFLATE when smaller than STORE.
 */
function createZipArchive(sourceDir, outputZipPath) {
  const files = collectFilesRecursive(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let totalRawBytes = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.abs);
    totalRawBytes += raw.length;
    const stat = fs.statSync(file.abs);
    const { dosDate, dosTime } = toDosDateTime(stat.mtime);
    const nameBuf = Buffer.from(file.relPosix, 'utf8');
    const crc = crc32(raw);

    let method = 0; // STORE
    let payload = raw;
    if (raw.length > 0) {
      const deflated = zlib.deflateRawSync(raw, { level: 6 });
      if (deflated.length < raw.length) {
        method = 8; // DEFLATE
        payload = deflated;
      }
    }

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed: 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    localParts.push(lfh, nameBuf, payload);

    // Central Directory Header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });
  const zipBuf = Buffer.concat([...localParts, centralDirBuf, eocd]);
  fs.writeFileSync(outputZipPath, zipBuf);

  return {
    fileCount: files.length,
    totalRawBytes,
    zipBytes: zipBuf.length,
    entryNames: files.map((f) => f.relPosix),
  };
}

function runViteBuild() {
  const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const env = {
    ...process.env,
    VITE_TARGET_PLATFORM: 'taptap',
    VITE_RELATIVE_BASE: '1',
  };

  console.log('[build_taptap] Running Vite build for TapTap CN H5 (--base=./ --outDir .build-taptap)...');
  let res;
  if (fs.existsSync(viteBin)) {
    res = spawnSync(process.execPath, [viteBin, 'build', '--base=./', '--outDir', '.build-taptap'], {
      cwd: ROOT_DIR,
      env,
      stdio: 'inherit',
    });
  } else {
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    res = spawnSync(npxCmd, ['vite', 'build', '--base=./', '--outDir', '.build-taptap'], {
      cwd: ROOT_DIR,
      env,
      stdio: 'inherit',
    });
  }

  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(`Vite build failed with exit code ${res.status}`);
  }
}

function stripUnneededSandboxFiles() {
  const removable = ['sw.js', 'manifest.webmanifest', '_headers'];
  const removed = [];
  for (const rel of removable) {
    const target = path.join(BUILD_DIR, rel);
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
      removed.push(rel);
    }
  }

  // If manifest.webmanifest was removed, strip any <link rel="manifest"> in index.html to avoid 404s
  const indexHtmlPath = path.join(BUILD_DIR, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    const original = fs.readFileSync(indexHtmlPath, 'utf8');
    const cleaned = original.replace(/\s*<link[^>]*rel=["']manifest["'][^>]*>\s*/gi, '\n');
    if (cleaned !== original) {
      fs.writeFileSync(indexHtmlPath, cleaned, 'utf8');
      console.log('[build_taptap] Stripped <link rel="manifest"> from .build-taptap/index.html');
    }
  }

  if (removed.length > 0) {
    console.log(`[build_taptap] Removed non-TapTap sandbox files: ${removed.join(', ')}`);
  }
}

function auditBundle() {
  const indexHtmlPath = path.join(BUILD_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error('AUDIT FAIL: index.html missing at .build-taptap root!');
  }

  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');

  // 1. Foreign blocking CDN check in index.html
  const cdnHits = [];
  for (const pattern of FOREIGN_CDN_PATTERNS) {
    const m = indexHtml.match(pattern);
    if (m) cdnHits.push(m[0]);
  }
  if (cdnHits.length > 0) {
    throw new Error(`AUDIT FAIL: Foreign blocking CDN URL(s) detected in index.html: ${cdnHits.join(', ')}`);
  }
  console.log('[build_taptap] AUDIT PASS: Zero foreign blocking CDN URLs in index.html');

  // 2. Absolute /assets/ or /draco/ checks in index.html (hard fail)
  const htmlAbsMatches = indexHtml.match(ABSOLUTE_ASSET_REGEX) ?? [];
  if (htmlAbsMatches.length > 0) {
    throw new Error(
      `AUDIT FAIL: Absolute asset path(s) found in index.html: ${Array.from(new Set(htmlAbsMatches)).join(', ')}`
    );
  }
  console.log('[build_taptap] AUDIT PASS: index.html uses clean relative ./ paths');

  // 3. Audit built JS files for absolute /assets/ or /draco/ refs & hardcoded adUnitId
  const assetsDir = path.join(BUILD_DIR, 'assets');
  const jsAbsFindings = [];
  const adUnitFindings = [];
  if (fs.existsSync(assetsDir)) {
    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    for (const file of jsFiles) {
      const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
      const matches = content.match(ABSOLUTE_ASSET_REGEX);
      if (matches && matches.length > 0) {
        jsAbsFindings.push({ file, count: matches.length, samples: Array.from(new Set(matches)).slice(0, 4) });
      }
      if (/\badUnitId\s*[:=]\s*["'][A-Za-z0-9_-]{4,}["']/.test(content)) {
        adUnitFindings.push(file);
      }
    }
  }

  if (adUnitFindings.length > 0) {
    throw new Error(`AUDIT FAIL: Hardcoded adUnitId detected in built JS: ${adUnitFindings.join(', ')}`);
  }
  console.log('[build_taptap] AUDIT PASS: Zero hardcoded adUnitId values in bundle');

  if (jsAbsFindings.length > 0) {
    const totalCount = jsAbsFindings.reduce((sum, item) => sum + item.count, 0);
    const summary = jsAbsFindings.map((item) => `${item.file}(${item.count})`).join(', ');
    if (STRICT_ASSETS) {
      throw new Error(
        `AUDIT FAIL (--strict-assets): ${totalCount} absolute "/assets/" or "/draco/" ref(s) in JS: ${summary}`
      );
    }
    console.warn(
      `[build_taptap] AUDIT WARN: ${totalCount} absolute "/assets/" or "/draco/" ref(s) still present in JS (${summary}). Pass --strict-assets to fail.`
    );
  } else {
    console.log('[build_taptap] AUDIT PASS: Zero absolute "/assets/" or "/draco/" refs in HTML & JS');
  }
}

function main() {
  if (fs.existsSync(BUILD_DIR)) {
    fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  }

  try {
    runViteBuild();
    stripUnneededSandboxFiles();
    auditBundle();

    console.log(`[build_taptap] Packaging ${path.relative(ROOT_DIR, OUTPUT_ZIP)}...`);
    const stats = createZipArchive(BUILD_DIR, OUTPUT_ZIP);

    if (!stats.entryNames.includes('index.html')) {
      throw new Error('AUDIT FAIL: ZIP archive does not contain index.html at root!');
    }

    const sizeMb = stats.zipBytes / (1024 * 1024);
    const rawMb = stats.totalRawBytes / (1024 * 1024);
    if (stats.zipBytes >= MAX_ZIP_BYTES) {
      throw new Error(
        `AUDIT FAIL: ZIP size ${sizeMb.toFixed(2)} MB exceeds TapTap 35 MB limit (${MAX_ZIP_BYTES} bytes)!`
      );
    }

    console.log(
      `[build_taptap] SUCCESS: ${path.relative(ROOT_DIR, OUTPUT_ZIP)} (${sizeMb.toFixed(2)} MB compressed / ${rawMb.toFixed(2)} MB raw, ${stats.fileCount} files, index.html at root)`
    );
  } finally {
    if (!KEEP_BUILD && fs.existsSync(BUILD_DIR)) {
      fs.rmSync(BUILD_DIR, { recursive: true, force: true });
      console.log('[build_taptap] Cleaned up .build-taptap');
    }
  }
}

main();

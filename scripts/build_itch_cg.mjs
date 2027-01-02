#!/usr/bin/env node
/**
 * Zero-dependency HTML5 ZIP packager for itch.io and CrazyGames.
 *
 * Usage:
 *   node scripts/build_itch_cg.mjs --target=itch
 *   node scripts/build_itch_cg.mjs --target=crazygames
 *
 * Outputs:
 *   release/sky-chain-parkour-itch.zip
 *   release/sky-chain-parkour-crazygames.zip
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const MAX_ZIP_BYTES = 35 * 1024 * 1024;
const VALID_TARGETS = new Set(['itch', 'crazygames']);
const ALREADY_COMPRESSED_EXTS = new Set(['.mp3', '.webp', '.png', '.jpg', '.jpeg', '.woff2', '.zip']);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function parseTargetArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--target=')) {
      return arg.slice('--target='.length).trim().toLowerCase();
    }
    if (arg === '--target' && argv[i + 1]) {
      return argv[i + 1].trim().toLowerCase();
    }
  }
  return '';
}

function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrc32Table();

function computeCrc32(buf) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosTime, dosDate };
}

function collectFilesRecursive(rootDir, currentDir = rootDir, acc = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(rootDir, fullPath, acc);
    } else if (entry.isFile()) {
      const relPosix = path.relative(rootDir, fullPath).split(path.sep).join('/');
      acc.push({ fullPath, relPosix });
    }
  }
  return acc;
}

function createZipArchive(sourceDir, zipFilePath) {
  const files = collectFilesRecursive(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let totalRawBytes = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.fullPath);
    const stat = fs.statSync(file.fullPath);
    totalRawBytes += raw.length;

    const nameBuf = Buffer.from(file.relPosix, 'utf8');
    const crc = computeCrc32(raw);
    const ext = path.extname(file.relPosix).toLowerCase();

    let method = 0; // STORE
    let payload = raw;
    if (!ALREADY_COMPRESSED_EXTS.has(ext) && raw.length > 64) {
      const deflated = zlib.deflateRawSync(raw, { level: 6 });
      if (deflated.length < raw.length) {
        method = 8; // DEFLATE
        payload = deflated;
      }
    }

    const { dosTime, dosDate } = toDosTimeDate(stat.mtime);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // UNIX + v2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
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

  fs.mkdirSync(path.dirname(zipFilePath), { recursive: true });
  fs.writeFileSync(zipFilePath, Buffer.concat([...localParts, centralDirBuf, eocd]));

  return {
    fileCount: files.length,
    totalRawBytes,
    entries: files.map((f) => f.relPosix),
  };
}

function listZipRootEntries(zipFilePath) {
  const buf = fs.readFileSync(zipFilePath);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) {
    throw new Error(`Invalid ZIP archive (missing EOCD): ${zipFilePath}`);
  }
  const entryCount = buf.readUInt16LE(eocdPos + 10);
  let pos = buf.readUInt32LE(eocdPos + 16);
  const names = [];
  for (let i = 0; i < entryCount; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error(`Corrupt central directory entry #${i} in ${zipFilePath}`);
    }
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    names.push(name);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function sanitizeBuildOutput(outDir) {
  // Remove PWA & Cloudflare-Pages-only files unneeded inside itch.io / CrazyGames sandboxes
  for (const rel of ['sw.js', 'manifest.webmanifest', '_headers']) {
    const p = path.join(outDir, rel);
    if (fs.existsSync(p)) {
      fs.rmSync(p, { force: true });
    }
  }

  // Strip the <link rel="manifest" ...> tag from index.html so browsers never 404 on manifest.webmanifest
  const indexPath = path.join(outDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    const orig = fs.readFileSync(indexPath, 'utf8');
    const cleaned = orig.replace(/^\s*<link\b[^>]*rel=["']manifest["'][^>]*>\r?\n?/gim, '');
    if (cleaned !== orig) {
      fs.writeFileSync(indexPath, cleaned, 'utf8');
    }
  }
}

function auditBuildOutput(outDir, target) {
  const indexPath = path.join(outDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing root index.html in ${outDir}`);
  }

  const requiredAssets = [
    'assets/audio/bgm_sky_meadow.mp3',
    'assets/audio/bgm_cloud_ascent.mp3',
    'assets/audio/bgm_celestial_summit.mp3',
    'assets/models/adventurer_rigged.glb',
    'assets/models/v11_sky_island_base.glb',
    'assets/textures/v11_jade_meadow_albedo.webp',
    'draco/draco_decoder.js',
    'draco/draco_decoder.wasm',
    'draco/draco_wasm_wrapper.js',
    'icons/icon-192.png',
    'icons/icon-512.png',
  ];

  for (const rel of requiredAssets) {
    const abs = path.join(outDir, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required asset in ${target} bundle: ${rel}`);
    }
  }

  // Scan all HTML & JS files for hardcoded absolute asset/draco paths
  const files = collectFilesRecursive(outDir);
  const badPathRe = /["'`]\/(?:assets|draco)\//g;
  const violations = [];

  for (const f of files) {
    const ext = path.extname(f.relPosix).toLowerCase();
    if (ext !== '.html' && ext !== '.js' && ext !== '.mjs') continue;
    // Skip vendor draco decoder files
    if (f.relPosix.startsWith('draco/')) continue;

    const text = fs.readFileSync(f.fullPath, 'utf8');
    const matches = text.match(badPathRe);
    if (matches && matches.length > 0) {
      violations.push(`${f.relPosix}: ${matches.length} hardcoded absolute path(s) (${matches[0]})`);
    }

    if (target === 'itch' && text.includes('sdk.crazygames.com')) {
      violations.push(`${f.relPosix}: unexpected sdk.crazygames.com reference in itch bundle`);
    }
  }

  if (violations.length > 0) {
    throw new Error(`Bundle audit failed for ${target}:\n  - ${violations.join('\n  - ')}`);
  }

  // Ensure index.html uses relative ./ references
  const html = fs.readFileSync(indexPath, 'utf8');
  if (/(?:src|href)=["']\/(?!\/)/i.test(html)) {
    throw new Error(`index.html still contains a root-relative src/href attribute:\n${html}`);
  }
}

function main() {
  const target = parseTargetArg(process.argv.slice(2));
  if (!VALID_TARGETS.has(target)) {
    console.error('Usage: node scripts/build_itch_cg.mjs --target=itch|crazygames');
    process.exit(1);
  }

  const outDirName = `.build-${target}`;
  const outDir = path.join(repoRoot, outDirName);
  const zipPath = path.join(repoRoot, 'release', `sky-chain-parkour-${target}.zip`);
  const viteBin = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');

  if (!fs.existsSync(viteBin)) {
    throw new Error(`Vite CLI not found at ${viteBin}`);
  }

  fs.rmSync(outDir, { recursive: true, force: true });

  try {
    console.log(`[build:${target}] Building with VITE_RELATIVE_BASE=1 VITE_TARGET_PLATFORM=${target} -> ${outDirName}`);
    const buildRes = spawnSync(
      process.execPath,
      [viteBin, 'build', '--base=./', '--outDir', outDirName],
      {
        cwd: repoRoot,
        stdio: 'inherit',
        env: {
          ...process.env,
          VITE_RELATIVE_BASE: '1',
          VITE_TARGET_PLATFORM: target,
        },
      }
    );

    if (buildRes.status !== 0) {
      throw new Error(`Vite build failed for ${target} with exit code ${buildRes.status}`);
    }

    sanitizeBuildOutput(outDir);
    auditBuildOutput(outDir, target);

    const { fileCount, totalRawBytes } = createZipArchive(outDir, zipPath);
    const zipEntries = listZipRootEntries(zipPath);
    if (!zipEntries.includes('index.html')) {
      throw new Error(`ZIP root validation failed: index.html not found at root of ${zipPath}`);
    }

    const zipBytes = fs.statSync(zipPath).size;
    if (zipBytes >= MAX_ZIP_BYTES) {
      throw new Error(
        `ZIP exceeds 35 MB budget: ${(zipBytes / (1024 * 1024)).toFixed(2)} MB (${zipBytes} bytes)`
      );
    }

    console.log(
      `[build:${target}] OK -> ${path.relative(repoRoot, zipPath)} | ` +
        `${fileCount} files | raw ${(totalRawBytes / (1024 * 1024)).toFixed(2)} MB | ` +
        `zip ${(zipBytes / (1024 * 1024)).toFixed(2)} MB (${zipBytes} bytes)`
    );
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error(`[build_itch_cg] ERROR:`, err instanceof Error ? err.message : err);
  process.exit(1);
}

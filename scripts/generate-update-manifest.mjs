#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_REPO = 'tianqijiuyun-latiao/dream-atlas';

export function parseSha256Sums(content) {
  const map = new Map();
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const digest = match[1].toLowerCase();
    const filename = path.basename(match[2].trim());
    map.set(filename, digest);
  }
  return map;
}

export function classifyReleaseAsset(fileName) {
  const lower = fileName.toLowerCase();
  if (/[-_]windows-x64-portable\.zip$/.test(lower)) {
    return { platform: 'windows', arch: 'x64', kind: 'portable' };
  }
  if (/[-_]windows-x64-setup\.exe$/.test(lower)) {
    return { platform: 'windows', arch: 'x64', kind: 'nsis' };
  }
  if (/[-_]windows-x64\.msi$/.test(lower)) {
    return { platform: 'windows', arch: 'x64', kind: 'msi' };
  }
  if (/[-_]macos-arm64\.dmg$/.test(lower)) {
    return { platform: 'macos', arch: 'arm64', kind: 'dmg' };
  }
  if (/[-_]macos-arm64\.app\.tar\.gz$/.test(lower)) {
    return { platform: 'macos', arch: 'arm64', kind: 'app' };
  }
  if (/[-_]macos-x64\.dmg$/.test(lower)) {
    return { platform: 'macos', arch: 'x64', kind: 'dmg' };
  }
  if (/[-_]macos-x64\.app\.tar\.gz$/.test(lower)) {
    return { platform: 'macos', arch: 'x64', kind: 'app' };
  }
  if (/[-_]linux-x64\.appimage$/.test(lower)) {
    return { platform: 'linux', arch: 'x64', kind: 'appimage' };
  }
  if (/[-_]linux-x64\.deb$/.test(lower)) {
    return { platform: 'linux', arch: 'x64', kind: 'deb' };
  }
  return null;
}

export function generateUpdateManifest({
  assetsDir,
  version,
  tag,
  channel = 'stable',
  sha = '',
  repo = DEFAULT_REPO,
  notesFile = '',
  outputFile = ''
}) {
  const cleanChannel = channel === 'dev' ? 'dev' : 'stable';
  const cleanTag = String(tag || (cleanChannel === 'dev' ? 'dev-latest' : `v${version}`)).trim();
  const cleanVersion = String(version || cleanTag.replace(/^v/i, '')).trim();
  const cleanRepo = String(repo || DEFAULT_REPO).trim();

  const shaPath = path.join(assetsDir, 'SHA256SUMS.txt');
  const shaMap = fs.existsSync(shaPath)
    ? parseSha256Sums(fs.readFileSync(shaPath, 'utf8'))
    : new Map();

  let releaseNotes = '';
  if (notesFile && fs.existsSync(notesFile)) {
    releaseNotes = fs.readFileSync(notesFile, 'utf8').trim().slice(0, 32768);
  }

  const entries = fs
    .readdirSync(assetsDir, { withFileTypes: true })
    .filter(d => d.isFile())
    .map(d => d.name)
    .sort();

  const assets = [];
  for (const name of entries) {
    if (name === 'SHA256SUMS.txt' || name === 'latest.json' || name === 'latest-dev.json') {
      continue;
    }
    const meta = classifyReleaseAsset(name);
    if (!meta) continue;
    const fullPath = path.join(assetsDir, name);
    const stat = fs.statSync(fullPath);
    assets.push({
      name,
      platform: meta.platform,
      arch: meta.arch,
      kind: meta.kind,
      size: stat.size,
      sha256: shaMap.get(name) || '',
      downloadUrl: `https://github.com/${cleanRepo}/releases/download/${cleanTag}/${encodeURIComponent(name)}`
    });
  }

  const manifest = {
    schemaVersion: 1,
    channel: cleanChannel,
    version: cleanVersion,
    tag: cleanTag,
    buildSha: String(sha || '').trim(),
    publishedAt: new Date().toISOString(),
    releaseNotes,
    htmlUrl: `https://github.com/${cleanRepo}/releases/tag/${cleanTag}`,
    assets
  };

  if (outputFile) {
    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    fs.writeFileSync(outputFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  return manifest;
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      opts[key] = next;
      i += 1;
    } else {
      opts[key] = 'true';
    }
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args['assets-dir'] || !args.version || !args.tag) {
    console.error(
      'Usage: node scripts/generate-update-manifest.mjs --assets-dir <dir> --version <ver> --tag <tag> [--channel dev|stable] [--sha <sha>] [--notes-file <md>] [--output <file>]'
    );
    process.exit(1);
  }
  const manifest = generateUpdateManifest({
    assetsDir: args['assets-dir'],
    version: args.version,
    tag: args.tag,
    channel: args.channel || 'stable',
    sha: args.sha || '',
    repo: args.repo || DEFAULT_REPO,
    notesFile: args['notes-file'] || '',
    outputFile: args.output || ''
  });
  console.log(
    `Generated ${manifest.channel} manifest (${manifest.version}, ${manifest.assets.length} assets)`
  );
}

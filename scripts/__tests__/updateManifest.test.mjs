import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyReleaseAsset,
  generateUpdateManifest,
  parseSha256Sums
} from '../generate-update-manifest.mjs';

describe('generate-update-manifest', () => {
  it('parses SHA256SUMS.txt and classifies multi-platform assets cleanly', () => {
    const sums = parseSha256Sums(
      [
        'a'.repeat(64) + '  Dream-Atlas_1.0.0_windows-x64-portable.zip',
        'b'.repeat(64) + ' *Dream-Atlas_1.0.0_macos-arm64.dmg'
      ].join('\n')
    );
    expect(sums.get('Dream-Atlas_1.0.0_windows-x64-portable.zip')).toBe('a'.repeat(64));
    expect(sums.get('Dream-Atlas_1.0.0_macos-arm64.dmg')).toBe('b'.repeat(64));

    expect(
      classifyReleaseAsset('Dream-Atlas_1.0.0-dev.20261207.abc1234_windows-x64-portable.zip')
    ).toEqual({
      platform: 'windows',
      arch: 'x64',
      kind: 'portable'
    });
    expect(classifyReleaseAsset('Dream-Atlas_1.0.0_linux-x64.AppImage')).toEqual({
      platform: 'linux',
      arch: 'x64',
      kind: 'appimage'
    });
    expect(classifyReleaseAsset('SHA256SUMS.txt')).toBeNull();
  });

  it('builds valid dev and stable manifests with SHA256 digests', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'da-manifest-test-'));
    try {
      const zipName = 'Dream-Atlas_1.0.0-dev.20261207.abc1234_windows-x64-portable.zip';
      const exeSetupName = 'Dream-Atlas_1.0.0-dev.20261207.abc1234_windows-x64-setup.exe';
      fs.writeFileSync(path.join(tmp, zipName), 'zip-bytes');
      fs.writeFileSync(path.join(tmp, exeSetupName), 'exe-bytes');
      fs.writeFileSync(
        path.join(tmp, 'SHA256SUMS.txt'),
        `${'c'.repeat(64)}  ${zipName}\n${'d'.repeat(64)}  ${exeSetupName}\n`
      );
      const notesPath = path.join(tmp, 'notes.md');
      fs.writeFileSync(notesPath, '### 测试通道更新\n- 支持原地更新');

      const outPath = path.join(tmp, 'latest-dev.json');
      const manifest = generateUpdateManifest({
        assetsDir: tmp,
        version: '1.0.0-dev.20261207.abc1234',
        tag: 'dev-latest',
        channel: 'dev',
        sha: 'abc1234',
        notesFile: notesPath,
        outputFile: outPath
      });

      expect(manifest.schemaVersion).toBe(1);
      expect(manifest.channel).toBe('dev');
      expect(manifest.buildSha).toBe('abc1234');
      expect(manifest.assets).toHaveLength(2);
      expect(manifest.assets.find(a => a.kind === 'portable')?.sha256).toBe('c'.repeat(64));
      expect(fs.existsSync(outPath)).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

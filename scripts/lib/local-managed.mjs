import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { stagePanel } from './component-stages.mjs';
import { stageSkill } from './skill-package.mjs';
import { zipDirectory } from './zip.mjs';

export const LOCAL_MANAGED_IDS = Object.freeze(['panel', 'skill']);

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export async function buildLocalManagedZipBundle({ root, outDir }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kcm-lm-build-'));
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const meta = { schemaVersion: 1 };

    const panelDir = path.join(tmp, 'panel');
    await stagePanel({ root, destination: panelDir });
    const panelManifest = JSON.parse(fs.readFileSync(path.join(panelDir, 'component.json'), 'utf8'));
    const panelFile = `kcm-panel-local-v${panelManifest.version}.zip`;
    const panelZipTmp = path.join(tmp, panelFile);
    zipDirectory(panelDir, panelZipTmp);

    const skillStage = path.join(tmp, 'skill-stage');
    const skillRoot = await stageSkill({ root, stageDir: skillStage });
    const skillManifest = JSON.parse(fs.readFileSync(path.join(skillRoot, 'component.json'), 'utf8'));
    const skillFile = `kcm-skill-local-v${skillManifest.version}.zip`;
    const skillZipTmp = path.join(tmp, skillFile);
    zipDirectory(skillStage, skillZipTmp, { prefix: '' });

    for (const [id, file, version, tmpZip] of [
      ['panel', panelFile, panelManifest.version, panelZipTmp],
      ['skill', skillFile, skillManifest.version, skillZipTmp],
    ]) {
      const dst = path.join(outDir, file);
      fs.copyFileSync(tmpZip, dst);
      meta[id] = { file, version, sha256: sha256File(dst) };
    }

    fs.writeFileSync(path.join(outDir, 'bundle-meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
    return meta;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// 组件暂存目录统一构建：独立组件 ZIP 使用同一套文件布局。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { ensurePreviewBuilt } from './preview.mjs';

export const PATCH_STAGE_SOURCE_FILES = Object.freeze([
  'install.mjs', 'install-lock.mjs', 'html.js', 'payload.js',
  'redeploy.mjs', 'redeploy.sh', 'install.sh', 'install.cmd',
]);

const SCAN_CLI_GUARD = 'if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {';

const disableScanCli = {
  name: 'disable-scan-cli',
  setup(api) {
    api.onLoad({ filter: /scan\.mjs$/ }, (args) => {
      const source = fs.readFileSync(args.path, 'utf8');
      if (!source.includes(SCAN_CLI_GUARD)) throw new Error('scan.mjs 的直接执行守卫已变化，请同步构建规则');
      return { contents: source.replace(SCAN_CLI_GUARD, 'if (false) {'), loader: 'js' };
    });
  },
};

export function readComponentManifest(root, id) {
  return JSON.parse(fs.readFileSync(path.join(root, 'components', id, 'component.json'), 'utf8'));
}

function copyFile(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
}

function forceCrlf(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(file, text);
}

export async function stagePanelPayload({ root, destination }) {
  const panelManifest = readComponentManifest(root, 'panel');
  const patch = path.join(root, 'src', 'panel-app', 'patch');
  fs.mkdirSync(path.join(destination, 'kcm', 'pet'), { recursive: true });

  await Promise.all([
    build({
      absWorkingDir: root,
      entryPoints: [path.join(patch, 'scan.mjs')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node16',
      sourcemap: false,
      logLevel: 'warning',
      outfile: path.join(destination, 'scan.mjs'),
    }),
    build({
      absWorkingDir: root,
      entryPoints: [path.join(patch, 'fetch-wallet.mjs')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node16',
      sourcemap: false,
      logLevel: 'warning',
      outfile: path.join(destination, 'fetch-wallet.mjs'),
    }),
    build({
      absWorkingDir: root,
      entryPoints: [path.join(patch, 'refresh-stats.mjs')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node16',
      sourcemap: false,
      logLevel: 'warning',
      outfile: path.join(destination, 'refresh-stats.mjs'),
      plugins: [disableScanCli],
    }),
    build({
      absWorkingDir: root,
      entryPoints: [path.join(patch, 'accounts.mjs')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node16',
      sourcemap: false,
      logLevel: 'warning',
      outfile: path.join(destination, 'accounts.mjs'),
    }),
    build({
      absWorkingDir: root,
      entryPoints: [path.join(patch, 'pet-install.mjs')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node16',
      sourcemap: false,
      logLevel: 'warning',
      outfile: path.join(destination, 'pet-install.mjs'),
    }),
    build({
      absWorkingDir: root,
      entryPoints: [path.join(root, 'src', 'panel-app.js')],
      bundle: true,
      format: 'iife',
      target: 'chrome120',
      sourcemap: false,
      logLevel: 'warning',
      outfile: path.join(destination, 'kcm', 'panel-app.js'),
    }),
  ]);

  copyFile(path.join(patch, 'loader.js'), path.join(destination, 'kcm', 'loader.js'));
  for (const name of PATCH_STAGE_SOURCE_FILES) {
    copyFile(path.join(patch, name), path.join(destination, name));
  }
  fs.chmodSync(path.join(destination, 'redeploy.sh'), 0o755);
  copyFile(path.join(patch, 'install.sh'), path.join(destination, 'install.sh'));
  fs.chmodSync(path.join(destination, 'install.sh'), 0o755);
  copyFile(path.join(patch, 'install.cmd'), path.join(destination, 'install.cmd'));
  forceCrlf(path.join(destination, 'install.cmd'));
  copyFile(path.join(root, 'src', 'client-app.mjs'), path.join(destination, 'client-app.mjs'));
  copyFile(path.join(root, 'content.css'), path.join(destination, 'kcm', 'content.css'));
  copyFile(path.join(patch, 'pet-config.js'), path.join(destination, 'kcm', 'pet', 'config.js'));
  fs.cpSync(path.join(root, 'rive'), path.join(destination, 'kcm', 'rive'), { recursive: true });
  fs.writeFileSync(path.join(destination, 'kcm', 'VERSION'), `${panelManifest.version}\n`);
  return destination;
}

export async function stagePanel({ root, destination }) {
  await stagePanelPayload({ root, destination });
  for (const name of ['component.json', 'adapter.mjs']) {
    copyFile(path.join(root, 'components', 'panel', name), path.join(destination, name));
  }
  copyFile(path.join(root, 'src', 'client-app.mjs'), path.join(destination, 'client-app.mjs'));
  return destination;
}

export async function stagePet({ root, destination }) {
  fs.mkdirSync(destination, { recursive: true });
  for (const name of ['component.json', 'adapter.mjs']) {
    copyFile(path.join(root, 'components', 'pet', name), path.join(destination, name));
  }
  copyFile(path.join(root, 'src', 'client-app.mjs'), path.join(destination, 'client-app.mjs'));
  await build({
    absWorkingDir: root,
    entryPoints: [path.join(root, 'components', 'pet', 'pet-manager.mjs')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    sourcemap: false,
    logLevel: 'warning',
    outfile: path.join(destination, 'pet-manager.mjs'),
  });
  return destination;
}

export async function stagePreview({ root, destination, previewArtifact }) {
  const artifact = previewArtifact || await ensurePreviewBuilt({ root });
  fs.mkdirSync(destination, { recursive: true });
  for (const name of ['component.json', 'adapter.mjs']) {
    copyFile(path.join(root, 'components', 'preview', name), path.join(destination, name));
  }
  copyFile(path.join(root, 'src', 'client-app.mjs'), path.join(destination, 'client-app.mjs'));
  fs.writeFileSync(path.join(destination, 'kfp.js'), artifact.kfp);
  fs.cpSync(artifact.wasmDir, path.join(destination, 'wasm'), { recursive: true });
  return destination;
}

export async function stageSearch({ root, destination }) {
  const source = path.join(root, 'components', 'search');
  fs.mkdirSync(destination, { recursive: true });
  for (const name of [
    'component.json',
    'adapter.py',
    'install.py',
    'service.py',
    'supervisor.py',
    'search_sessions_probe.py',
    'process_utils.py',
    'ensure.py',
  ]) {
    copyFile(path.join(source, name), path.join(destination, name));
  }
  copyFile(path.join(source, 'frontend', 'loader.js'), path.join(destination, 'frontend', 'loader.js'));
  fs.chmodSync(path.join(destination, 'adapter.py'), 0o755);
  return destination;
}

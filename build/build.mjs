// 打包成 dist/ 下的 .app 和 .dmg（Apple 芯片，临时签名，未经 Apple 公证）
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'lkwg-'));
try {
  // 只放客户端代码和 Ruffle 运行所需文件
  fs.cpSync(path.join(root, 'app'), stage, { recursive: true });
  const ruffle = path.join(root, 'node_modules', '@ruffle-rs', 'ruffle');
  fs.mkdirSync(path.join(stage, 'ruffle'));
  for (const f of fs.readdirSync(ruffle)) if (/\.(js|wasm)$|^LICENSE/.test(f)) fs.copyFileSync(path.join(ruffle, f), path.join(stage, 'ruffle', f));
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: 'main.js' }));

  const [out] = await packager({
    dir: stage, out: path.join(root, 'dist', 'tmp'), overwrite: true, quiet: true, prune: false,
    name: pkg.productName, platform: 'darwin', arch: 'arm64', asar: true,
    electronVersion: JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version,
    icon: path.join(root, 'build', 'icon.icns'),
    appBundleId: 'io.github.yujiew012.roco-mac-unofficial', appCategoryType: 'public.app-category.games', darwinDarkModeSupport: true,
    extendInfo: { CFBundleDevelopmentRegion: 'zh_CN' },
  });
  const target = path.join(root, 'dist', `${pkg.productName}.app`);
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(path.join(out, `${pkg.productName}.app`), target);
  // 第三方许可声明随应用分发
  const licenses = path.join(target, 'Contents', 'Resources', 'licenses');
  fs.mkdirSync(licenses);
  const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(licenses, 'LICENSE'));
  fs.copyFileSync(path.join(electronDist, 'LICENSE'), path.join(licenses, 'LICENSE.electron'));
  fs.copyFileSync(path.join(electronDist, 'LICENSES.chromium.html'), path.join(licenses, 'LICENSES.chromium.html'));
  for (const f of ['LICENSE_APACHE', 'LICENSE_MIT']) fs.copyFileSync(path.join(ruffle, f), path.join(licenses, `${f}.ruffle`));
  fs.rmSync(path.join(root, 'dist', 'tmp'), { recursive: true });
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', target], { stdio: 'pipe' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', target]);
  console.log(target);

  const disk = path.join(stage, 'dmg');
  fs.mkdirSync(disk);
  execFileSync('ditto', [target, path.join(disk, path.basename(target))]);
  fs.symlinkSync('/Applications', path.join(disk, 'Applications'));
  fs.copyFileSync(path.join(root, 'build', '安装说明.txt'), path.join(disk, '安装说明.txt'));
  const dmg = path.join(root, 'dist', `${pkg.name}-${pkg.version}-arm64.dmg`);
  execFileSync('hdiutil', ['create', '-volname', pkg.productName, '-srcfolder', disk, '-fs', 'HFS+', '-format', 'UDZO', '-ov', dmg], { stdio: 'pipe' });
  console.log(dmg);
} finally { fs.rmSync(stage, { recursive: true, force: true }); }

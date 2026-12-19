// 打包入口：这台机器直连 github.com 会卡在 SYN_SENT，electron-builder 的 icons／dmgbuild／
// winCodeSign／nsis／wine 这几个工具链默认都从 GitHub Releases 取，Electron 本体的压缩包
// （win32-x64 那份 mac 上没有缓存，必须现下）走 @electron/get，两个变量分开设。
// dmgbuild 另外在 tools/vendor 里留了一份（带 python 运行时），镜像也挂了照样出 DMG。
// 用 node 起 CLI 而不是 .bin 里的壳脚本，是为了同一行脚本在 mac 和 windows 上都能跑。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

process.env.ELECTRON_BUILDER_BINARIES_MIRROR ||= 'https://cdn.npmmirror.com/binaries/electron-builder-binaries/';
process.env.ELECTRON_MIRROR ||= 'https://cdn.npmmirror.com/binaries/electron/';
process.env.CUSTOM_DMGBUILD_PATH ||= path.join(root, 'tools', 'vendor', 'dmgbuild');

const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', cwd: root });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));

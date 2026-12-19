// 一条命令发版：把最新的 督导的网站.html 同时写成
//   ① 软件里的离线基线（site.html + baseline.json）
//   ② 更新源上的新版（ServBay 目录 index.html + version.json）
// rev 直接从页面里那行版本戳抠，不用手填，避免"改了内容忘了抬版本号 → 软件永远说没更新"。
//
// 三个路径默认按本机目录约定，可用环境变量覆盖（换机器不用改代码）：
//   DUCAO_SITE_SRC  网站源 HTML
//   DUCAO_APP_DIR   本项目根目录
//   DUCAO_WWW       ServBay 网站目录
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const SRC = process.env.DUCAO_SITE_SRC || '/Users/Admin/Desktop/qoder/督导的网站.html';
const APP_DIR = process.env.DUCAO_APP_DIR || '/Users/Admin/Desktop/qoder/ducao-app';
const WWW = process.env.DUCAO_WWW || '/Applications/ServBay/www/servbay';

const html = readFileSync(SRC);
const text = html.toString('utf8');
const m = /版本 (\d+)·(\d+)·(T\d+)/.exec(text);
if (!m) throw new Error('页面里没找到"版本 X·Y·Tn"那行版本戳，抠不出 rev');
const [rev, version] = [m[3], m[1] + '.' + m[2]];
const b = /这一版做了：<b>([^<]{0,120})/.exec(text);
const notes = b ? b[1].trim() : '';
const md5 = createHash('md5').update(html).digest('hex');
const bytes = html.length;
if (bytes < 1000000) throw new Error('站点才 ' + bytes + ' 字节，不像完整的一份，先别发');

const meta = { name: '督导的软件', rev, version, file: 'index.html', bytes, md5, notes, updated: new Date().toISOString().slice(0, 10) };

writeFileSync(APP_DIR + '/site.html', html);
writeFileSync(APP_DIR + '/baseline.json', JSON.stringify({ rev, version, md5, bytes, notes }, null, 2) + '\n');
writeFileSync(WWW + '/index.html', html);
writeFileSync(WWW + '/version.json', JSON.stringify(meta, null, 2) + '\n');

const back = readFileSync(WWW + '/index.html');
if (createHash('md5').update(back).digest('hex') !== md5) throw new Error('写进 ServBay 的那份 md5 对不上');
console.log('rev=' + rev + ' version=' + version + ' bytes=' + bytes.toLocaleString() + ' md5=' + md5);
console.log('源文件 mtime=' + statSync(SRC).mtime.toISOString());
console.log('notes=' + notes);
console.log('已写：' + APP_DIR + '/site.html, baseline.json, ' + WWW + '/index.html, version.json');

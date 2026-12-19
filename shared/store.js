// 轻量 JSON 持久化：所有数据放在用户数据目录，跨平台统一路径。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let baseDir = null;

function setBaseDir(dir) {
  baseDir = dir;
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'projects'), { recursive: true });
}

function file(name) {
  return path.join(baseDir, name);
}

function read(name, fallback) {
  try {
    const text = fs.readFileSync(file(name), 'utf8');
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function write(name, value) {
  try {
    fs.writeFileSync(file(name), JSON.stringify(value, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('[store] write failed', name, e);
    return false;
  }
}

function md5(text) {
  return crypto.createHash('md5').update(text).digest('hex').slice(0, 10);
}

function logLine(line) {
  try {
    const stamp = new Date().toISOString().replace(/T/, ' ').replace(/\..+/, '');
    fs.appendFileSync(file('island.log'), `${stamp} ${line}\n`, 'utf8');
  } catch {}
}

module.exports = { setBaseDir, read, write, file, md5, logLine };

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// 菜单栏图标：16×16（macOS 模板图，黑色＋透明，系统自己反色）与 32×32（Windows 彩色）。
// 用 4× 超采样画，再盒式降采样，避免 1px 线条在小尺寸上断掉。

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// 有向距离：圆角矩形（中心 cx,cy、半宽 hw、半高 hh、圆角 r）
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

// 16 单位的图标：一块屏＋播放三角＋底座。variant 决定颜色。
function glyph(x, y, variant) {
  const stroke = variant === 'win' ? 0.95 : 1.1;
  const screen = Math.abs(sdRoundRect(x, y, 8, 7.6, 5.6, 4.4, 1.7)) <= stroke / 2;
  const stand = Math.abs(x - 8) <= stroke / 2 && y > 12 && y < 13.6;
  const base = Math.abs(y - 13.9) <= stroke / 2 && x > 5.6 && x < 10.4;
  const play = inTriangle(x, y, 6.7, 5.0, 10.4, 7.6, 6.7, 10.2);
  return screen || stand || base || play;
}

function render(size, variant) {
  const ss = 4;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) / size * 16;
          const y = (py + (sy + 0.5) / ss) / size * 16;
          let on;
          if (variant === 'win') {
            // 彩色版：橄榄色圆角底，中间用深色镂空出图标。
            const bg = sdRoundRect(x, y, 8, 8, 7.2, 7.2, 3.1) <= 0;
            on = bg && !glyph(x, y, 'win');
          } else {
            on = glyph(x, y, 'mac');
          }
          if (on) hits++;
        }
      }
      const a = Math.round(hits / (ss * ss) * 255);
      const i = (py * size + px) * 4;
      if (variant === 'win') {
        out[i] = 196; out[i + 1] = 204; out[i + 2] = 120; out[i + 3] = a;
      } else {
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = a;
      }
    }
  }
  return encodePng(size, size, out);
}

const dir = path.join(import.meta.dirname, '..', 'assets');
fs.mkdirSync(dir, { recursive: true });
const files = [
  ['trayTemplate.png', render(16, 'mac')],
  ['trayTemplate@2x.png', render(32, 'mac')],
  ['tray.png', render(32, 'win')]
];
for (const [name, buf] of files) {
  fs.writeFileSync(path.join(dir, name), buf);
  console.log(name, buf.length, 'B');
}

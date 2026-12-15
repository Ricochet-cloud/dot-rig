/**
 * DOT RIG 공용 파일 도구 (MCP 서버와 명령줄 cli.js가 같이 씀)
 * 그림 읽기(PNG/JPG/WebP), 저장(PNG/WebP/GIF), 리그 불러오기·저장, 굽기 → 파일
 */
const path = require('path');
const fs = require('fs');
const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const R = require('../engine/dotrig.js');

const HOME = path.resolve(process.env.DOTRIG_HOME || path.join(__dirname, '..', 'pets'));
const safeName = n => String(n).trim().replace(/[\\/:*?"<>|]/g, '_');
const petDir = (name, home) => path.join(home || HOME, safeName(name));
const rigPath = (name, home) => path.join(petDir(name, home), safeName(name) + '.dotrig.json');

/* ---------- WebP (순수 WASM, 설치 필요 없음) ---------- */
let webpEnc = null, webpDec = null;
// mcp 폴더에서 실행할 땐 mcp/node_modules, 확장(.mcpb)으로 설치됐을 땐 한 단계 위 node_modules
const JSQ = [path.join(__dirname, 'node_modules'), path.join(__dirname, '..', 'node_modules')].map(d => path.join(d, '@jsquash', 'webp')).find(d => fs.existsSync(d));
const jsq = f => { if (!JSQ) throw new Error('@jsquash/webp가 설치돼 있지 않아요 (mcp 폴더에서 npm install)'); return path.join(JSQ, f); };
async function loadEnc() {
  if (webpEnc) return webpEnc;
  const m = await import(require('url').pathToFileURL(jsq('encode.js')).href);
  await m.init(await WebAssembly.compile(fs.readFileSync(jsq('codec/enc/webp_enc.wasm'))));
  return (webpEnc = m.default);
}
async function loadDec() {
  if (webpDec) return webpDec;
  const m = await import(require('url').pathToFileURL(jsq('decode.js')).href);
  await m.init(await WebAssembly.compile(fs.readFileSync(jsq('codec/dec/webp_dec.wasm'))));
  return (webpDec = m.default);
}
/** 무손실 WebP: 도트 색이 그대로 유지됨 */
async function webpBuffer(img) {
  const enc = await loadEnc();
  const data = new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  const out = await enc({ data, width: img.width, height: img.height, colorSpace: 'srgb' }, { lossless: 1, quality: 100, method: 6, exact: 1 });
  return Buffer.from(out);
}

/* ---------- 읽기·쓰기 ---------- */
async function readImage(file) {
  const buf = fs.readFileSync(file);
  if (buf[0] === 0x89 && buf[1] === 0x50) { const p = PNG.sync.read(buf); return { w: p.width, h: p.height, data: new Uint8ClampedArray(p.data) }; }
  if (buf[0] === 0xff && buf[1] === 0xd8) { const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true }); return { w: j.width, h: j.height, data: new Uint8ClampedArray(j.data) }; }
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') {
    const dec = await loadDec(), im = await dec(buf);
    return { w: im.width, h: im.height, data: new Uint8ClampedArray(im.data) };
  }
  throw new Error('PNG, JPG, WebP 그림만 읽을 수 있어요: ' + file);
}
function pngBuffer(img) {
  const p = new PNG({ width: img.width, height: img.height });
  p.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  return PNG.sync.write(p);
}
function loadRig(name, home) {
  const f = rigPath(name, home);
  if (!fs.existsSync(f)) throw new Error(`"${name}" 리그가 없어요. 먼저 가져오기(import)로 만들어 주세요. (찾은 위치: ${f})`);
  const rig = R.deserialize(fs.readFileSync(f, 'utf8'));
  rig.name = name;
  return rig;
}
function saveRig(name, rig, home) {
  fs.mkdirSync(petDir(name, home), { recursive: true });
  fs.writeFileSync(rigPath(name, home), R.serialize(rig));
}
/** 리그가 있는 펫 이름들 */
function listPets(home) {
  const h = home || HOME;
  return fs.existsSync(h) ? fs.readdirSync(h).filter(n => fs.existsSync(rigPath(n, h))).sort() : [];
}

/* ---------- 미리보기 GIF ---------- */
function canvas(w, h, bg) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = bg[0]; d[i * 4 + 1] = bg[1]; d[i * 4 + 2] = bg[2]; d[i * 4 + 3] = 255; }
  return { width: w, height: h, data: d };
}
function px(c, x, y, col, a) {
  if (x < 0 || y < 0 || x >= c.width || y >= c.height) return;
  const i = (y * c.width + x) * 4, t = a == null ? 1 : a;
  c.data[i] = c.data[i] * (1 - t) + col[0] * t; c.data[i + 1] = c.data[i + 1] * (1 - t) + col[1] * t; c.data[i + 2] = c.data[i + 2] * (1 - t) + col[2] * t;
}
function rect(c, x, y, w, h, col, a) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) px(c, x + i, y + j, col, a); }
function writeGif(file, baked, scale, bg) {
  const fw = baked.frameW * scale, fh = baked.frameH * scale, cols = Math.min(3, baked.list.length), rows = Math.ceil(baked.list.length / cols);
  const W = fw * cols, H = fh * rows, step = Math.min(...baked.list.map(a => a.ms)), total = Math.max(...baked.list.map(a => a.frames.length * a.ms)) * 2;
  const enc = GIFEncoder();
  for (let t = 0; t < total; t += step) {
    const c = canvas(W, H, bg);
    baked.list.forEach((a, i) => {
      const fr = a.frames[Math.floor(t / a.ms) % a.frames.length], ox = (i % cols) * fw, oy = Math.floor(i / cols) * fh;
      for (let y = 0; y < fr.height; y++) for (let x = 0; x < fr.width; x++) {
        const s = (y * fr.width + x) * 4; if (!fr.data[s + 3]) continue;
        rect(c, ox + x * scale, oy + y * scale, scale, scale, [fr.data[s], fr.data[s + 1], fr.data[s + 2]]);
      }
    });
    const pal = quantize(c.data, 256), idx = applyPalette(c.data, pal);
    enc.writeFrame(idx, W, H, { palette: pal, delay: step });
  }
  enc.finish();
  fs.writeFileSync(file, Buffer.from(enc.bytes()));
}

/* ---------- 굽기 → 파일 ---------- */
// 리그에 기억해 두는 굽기 설정 (다음에 같은 펫을 굽거나 폴더째 구울 때 그대로 씀)
const BAKE_KEYS = ['actions', 'scale', 'cell', 'footMargin', 'amp', 'rot', 'fill', 'style', 'fixedBottom', 'flip', 'zzz', 'format', 'gif'];
function bakeSettings(rig, given) {
  const saved = rig.bake || {}, out = {};
  for (const k of BAKE_KEYS) { if (given && given[k] !== undefined) out[k] = given[k]; else if (saved[k] !== undefined) out[k] = saved[k]; }
  return out;
}
/**
 * 굽고 파일로 저장. format: 'webp'(기본) | 'png' | 'both'. gif: 미리보기 GIF (기본 true)
 * 반환: { files, sheet, baked, settings }
 */
async function bakeToFiles(name, opts, home) {
  const rig = loadRig(name, home), set = bakeSettings(rig, opts);
  const baked = R.bakeAll(rig, set), sh = R.sheet(baked, set.scale || 1);
  sh.meta.size = { width: rig.w - 4, height: rig.h - 4 };
  sh.meta.style = set.style || 'whole';
  const base = path.join(petDir(name, home), safeName(name)), files = [], fmt = set.format || 'webp';
  for (const old of ['-sheet.png', '-sheet.webp']) if (fs.existsSync(base + old) && !(fmt === 'both' || base + old === base + '-sheet.' + fmt)) fs.unlinkSync(base + old);
  if (fmt === 'png' || fmt === 'both') { fs.writeFileSync(base + '-sheet.png', pngBuffer(sh)); files.push(base + '-sheet.png'); }
  if (fmt === 'webp' || fmt === 'both') { fs.writeFileSync(base + '-sheet.webp', await webpBuffer(sh)); files.push(base + '-sheet.webp'); }
  sh.meta.image = path.basename(files[files.length - 1]);
  fs.writeFileSync(base + '-sheet.json', JSON.stringify(Object.assign({ name }, sh.meta), null, 2)); files.push(base + '-sheet.json');
  if (set.gif !== false) {
    const gs = Math.max(1, Math.min(4, Math.floor(300 / baked.frameH)));
    writeGif(base + '-preview.gif', baked, gs, [244, 239, 230]); files.push(base + '-preview.gif');
  }
  // 이번 설정을 리그에 기억
  rig.bake = set; saveRig(name, rig, home);
  return { files, sheet: sh, baked, settings: set, bytes: files.map(f => fs.statSync(f).size) };
}

module.exports = { R, HOME, safeName, petDir, rigPath, readImage, pngBuffer, webpBuffer, loadRig, saveRig, listPets, canvas, px, rect, writeGif, bakeSettings, bakeToFiles, BAKE_KEYS };

#!/usr/bin/env node
/**
 * DOT RIG 명령줄
 *
 *   node cli.js bake-all [폴더] [옵션]      폴더 안의 펫을 전부 굽기 (펫마다 지난번 설정 + 여기 준 옵션)
 *   node cli.js bake <이름> [옵션]           펫 하나 굽기
 *   node cli.js import <그림> <이름> [옵션]  그림 → 리그 (자동 나누기)
 *   node cli.js import-sheet <그림> <이름> [--count 3]   한 장에 여러 마리 → 이름_1, 이름_2 …
 *   node cli.js list [폴더]
 *
 * 굽기 옵션: --format webp|png|both  --cell 80x80  --style whole|float|hop|still|parts  --style-sleep still
 *            --actions idle,walk,happy,sleep  --fixed-bottom 4  --flip  --no-zzz  --no-gif  --scale 1  --prefix fox_
 * 가져오기 옵션: --template quadruped|biped|bird|slime|free  --facing left  --flip  --pick 2  --size 64  --height 40  --max-colors 32
 * 폴더: --home <폴더> 또는 bake-all/list의 첫 인자. 기본은 이 저장소의 pets 폴더(DOTRIG_HOME).
 */
const path = require('path');
const fs = require('fs');

function parse(argv) {
  const pos = [], o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2), nx = argv[i + 1];
    if (k.startsWith('no-')) o[k.slice(3)] = false;
    else if (nx === undefined || nx.startsWith('--')) o[k] = true;
    else { o[k] = nx; i++; }
  }
  return { pos, o };
}
function bakeOptions(o) {
  const r = {};
  if (o.format) r.format = o.format;
  if (o.cell) { const [w, h] = String(o.cell).split(/[x×,]/).map(Number); r.cell = [w, h || w]; }
  if (o.actions) r.actions = String(o.actions).split(',').map(s => s.trim()).filter(Boolean);
  if (o.scale) r.scale = +o.scale;
  if (o.amp) r.amp = +o.amp;
  if (o['fixed-bottom'] !== undefined) r.fixedBottom = +o['fixed-bottom'];
  if (o['foot-margin'] !== undefined) r.footMargin = +o['foot-margin'];
  if (o.flip !== undefined) r.flip = !!o.flip;
  if (o.zzz === false) r.zzz = false;
  if (o.gif === false) r.gif = false;
  // --style float / --style-sleep still → { default: 'float', sleep: 'still' }
  const per = Object.keys(o).filter(k => k.startsWith('style-'));
  if (per.length) { r.style = { default: o.style || 'whole' }; for (const k of per) r.style[k.slice(6)] = o[k]; }
  else if (o.style) r.style = o.style;
  return r;
}

(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, o } = parse(rest);
  const homeArg = o.home || ((cmd === 'bake-all' || cmd === 'list') && pos[0]);
  if (homeArg) process.env.DOTRIG_HOME = path.resolve(homeArg);
  const L = require('./lib.js'), R = L.R;
  const kb = n => (n / 1024).toFixed(1) + 'KB';

  if (cmd === 'bake-all') {
    let names = L.listPets();
    if (o.prefix) names = names.filter(n => n.startsWith(o.prefix));
    if (!names.length) { console.log(`굽을 펫이 없어요: ${L.HOME}`); return; }
    const opts = bakeOptions(o); let ok = 0, total = 0;
    console.log(`${L.HOME} — ${names.length}마리 굽기${Object.keys(opts).length ? ' ' + JSON.stringify(opts) : ''}`);
    for (const n of names) {
      try { const r = await L.bakeToFiles(n, opts), si = Math.max(0, r.files.findIndex(f => f.endsWith(r.sheet.meta.image))); ok++; total += r.bytes[si]; console.log(`  ✓ ${n.padEnd(20)} ${r.sheet.meta.frameWidth}×${r.sheet.meta.frameHeight}  ${path.basename(r.files[si])} ${kb(r.bytes[si])}`); }
      catch (e) { console.log(`  ✗ ${n.padEnd(20)} ${e.message}`); process.exitCode = 1; }
    }
    console.log(`완료: ${ok}/${names.length} (시트 합계 ${kb(total)})`);
  } else if (cmd === 'bake') {
    if (!pos[0]) throw new Error('펫 이름을 주세요: node cli.js bake <이름>');
    const r = await L.bakeToFiles(pos[0], bakeOptions(o));
    r.files.forEach((f, i) => console.log(`${f} (${kb(r.bytes[i])})`));
  } else if (cmd === 'import' || cmd === 'import-sheet') {
    const [img, name] = pos;
    if (!img || !name) throw new Error(`사용법: node cli.js ${cmd} <그림> <이름>`);
    const im = await L.readImage(img), facing = o.facing === 'left' ? -1 : 1;
    const common = { removeBackground: o.bg !== false, maxColors: o['max-colors'] ? +o['max-colors'] : undefined, colorTolerance: o['color-tolerance'] !== undefined ? +o['color-tolerance'] : undefined };
    const pieces = cmd === 'import'
      ? [Object.assign({ name }, R.prepareImage(im.data, im.w, im.h, Object.assign({ size: o.size && +o.size, height: o.height && +o.height, pick: o.pick && +o.pick, flip: !!o.flip }, common)))]
      : R.prepareSheet(im.data, im.w, im.h, Object.assign({ count: +(o.count || 3), size: o.size && +o.size }, common)).map((q, i) => Object.assign({ name: `${name}_${i + 1}` }, q));
    for (const q of pieces) {
      const rig = R.createRig(q.w, q.h, q.px);
      if (cmd === 'import-sheet' && o.flip) R.flipRig(rig);
      R.autoSplit(rig, o.template || 'free', { facing });
      L.saveRig(q.name, rig);
      const g = rig.view === 'side' ? R.guessFacing(rig.px, rig.w, rig.h) : 0;
      console.log(`${q.name}: ${q.w - 4}×${q.h - 4}px · ${q.how} · 부위 ${rig.parts.length}개${g && g !== rig.facing ? '  ⚠ 그림이 반대쪽을 보는 것 같아요 (--flip)' : ''}`);
    }
  } else if (cmd === 'list') {
    for (const n of L.listPets()) { const b = L.loadRig(n).bake; console.log(n.padEnd(24) + (b ? JSON.stringify(b) : '(아직 안 구움)')); }
  } else {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*?/, '').replace(/^ \* ?/gm, ''));
  }
})().catch(e => { console.error('오류: ' + e.message); process.exit(1); });

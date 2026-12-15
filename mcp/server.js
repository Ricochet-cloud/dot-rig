#!/usr/bin/env node
/**
 * DOT RIG MCP 서버
 * Claude가 펫 그림을 보고 부위를 나누고(좌표 격자 이미지), 엔진으로 동작 시트를 굽게 해 주는 도구 모음.
 * 저장 위치: DOTRIG_HOME (기본값: 이 저장소의 pets 폴더) / <펫 이름> /
 */
const path = require('path');
const fs = require('fs');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const L = require('./lib.js');
const { R, HOME, safeName, petDir, rigPath, readImage, pngBuffer, loadRig, saveRig, listPets, canvas, px, rect, bakeToFiles } = L;

const imageContent = img => ({ type: 'image', data: pngBuffer(img).toString('base64'), mimeType: 'image/png' });
const text = t => ({ type: 'text', text: t });
/* ---------- 그림 도구 ---------- */
const DIG = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
function num(c, x, y, n, col, s) {
  String(n).split('').forEach((ch, k) => {
    const g = DIG[+ch]; for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) if (g[j * 3 + i] === '1') rect(c, x + (k * 4 + i) * s, y + j * s, s, s, col);
  });
}
const hex = h => { const v = parseInt(h.replace('#', ''), 16); return [v >> 16, (v >> 8) & 255, v & 255]; };
const toHex = (r, g, b) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');

/** 좌표 격자(10칸마다 숫자)를 붙인 원본 / 부위 색 그림 */
function viewImage(rig, mode, maxSide) {
  const { w, h } = rig, Z = Math.max(3, Math.min(14, Math.floor((maxSide || 760) / Math.max(w, h))));
  const M = 26, panels = mode === 'both' ? ['original', 'parts'] : [mode];
  const PW = w * Z + M + 10, c = canvas(PW * panels.length, h * Z + M + 10, [32, 31, 38]);
  const bb = R.bboxes(rig);
  panels.forEach((kind, pi) => {
    const ox = pi * PW + M, oy = M;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x, i = k * 4, cx = ox + x * Z, cy = oy + y * Z;
      rect(c, cx, cy, Z, Z, (x + y) % 2 ? [48, 47, 56] : [42, 41, 50]);
      if (rig.px[i + 3] <= 16) continue;
      rect(c, cx, cy, Z, Z, [rig.px[i], rig.px[i + 1], rig.px[i + 2]]);
      if (kind === 'parts' && rig.mask[k] >= 0) rect(c, cx, cy, Z, Z, hex(rig.parts[rig.mask[k]].color), 0.62);
    }
    for (let g = 0; g <= Math.max(w, h); g += 10) {
      if (g <= w) { for (let y = 0; y < h * Z; y++) px(c, ox + g * Z, oy + y, [255, 255, 255], 0.35); num(c, ox + g * Z - 4, 6, g, [255, 220, 90], 2); }
      if (g <= h) { for (let x = 0; x < w * Z; x++) px(c, ox + x, oy + g * Z, [255, 255, 255], 0.35); num(c, pi * PW + 1, oy + g * Z - 5, g, [255, 220, 90], 2); }
    }
    if (kind === 'parts') rig.parts.forEach((p, i) => {
      if (!bb[i]) return;
      const X = ox + Math.round(p.pivot.x * Z), Y = oy + Math.round(p.pivot.y * Z), col = hex(p.color);
      for (let d = -5; d <= 5; d++) { px(c, X + d, Y, [255, 255, 255]); px(c, X, Y + d, [255, 255, 255]); }
      rect(c, X - 2, Y - 2, 5, 5, col);
    });
  });
  return c;
}

function summary(rig) {
  const bb = R.bboxes(rig), byId = Object.fromEntries(rig.parts.map(p => [p.id, p.name]));
  const lines = rig.parts.map((p, i) => {
    const b = bb[i];
    return `- ${p.name} [${p.color}] 역할 ${p.role}${p.side ? ' ' + p.side : ''}${p.group ? ' ' + p.group : ''} · 부모 ${p.parent ? byId[p.parent] : '없음'} · z ${p.z} · ` +
      (b ? `${b.n}px · 범위 (${b.x0},${b.y0})-(${b.x1},${b.y1}) · 관절 (${p.pivot.x},${p.pivot.y})${p.pivotAuto ? ' 자동' : ''}` : '픽셀 없음');
  });
  const cnt = new Map();
  for (let k = 0; k < rig.w * rig.h; k++) {
    const i = k * 4; if (rig.px[i + 3] <= 16) continue;
    const key = toHex(rig.px[i], rig.px[i + 1], rig.px[i + 2]), e = cnt.get(key);
    if (e) e.n++; else cnt.set(key, { n: 1, x: k % rig.w, y: (k / rig.w) | 0 });
  }
  const pal = [...cnt].sort((a, b) => b[1].n - a[1].n).slice(0, 16).map(([k, e]) => `${k} ${e.n}px (예: ${e.x},${e.y})`);
  return `리그 ${rig.name || ''}: ${rig.w}×${rig.h}px · 템플릿 ${rig.template} · 시점 ${rig.view} · 방향 ${rig.facing > 0 ? '오른쪽' : '왼쪽'}\n` +
    `부위 ${rig.parts.length}개:\n${lines.join('\n')}\n주요 색: ${pal.join(' · ')}`;
}

/* ---------- 부위 편집 ---------- */
const near = (a, b, t) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= t;
function findPart(rig, name) { return rig.parts.findIndex(p => p.name === name); }
function applyProps(rig, p, o) {
  if (o.role) { p.role = o.role; p.pivotAuto = true; }
  if (o.side !== undefined) p.side = o.side || '';
  if (o.group !== undefined) p.group = o.group || '';
  if (o.z !== undefined) p.z = o.z;
  if (o.parent !== undefined) {
    if (!o.parent) p.parent = null;
    else { const j = findPart(rig, o.parent); if (j < 0) throw new Error(`부모 "${o.parent}" 부위가 없어요`); if (rig.parts[j].id === p.id) throw new Error('자기 자신을 부모로 둘 수 없어요'); p.parent = rig.parts[j].id; }
  }
  if (o.pivot === 'auto') p.pivotAuto = true;
  else if (Array.isArray(o.pivot)) { p.pivot = { x: o.pivot[0], y: o.pivot[1] }; p.pivotAuto = false; }
}
function fixOutline(rig) {
  const { w, h } = rig, dark = k => rig.px[k * 4] + rig.px[k * 4 + 1] + rig.px[k * 4 + 2] < 120;
  // 눈은 원래 어두운 색이라 외곽선으로 오해받기 쉬움 → 눈 픽셀은 옮기지도, 눈으로 끌어오지도 않음
  const eye = new Set(rig.parts.map((p, i) => p.role === 'eye' ? i : -1).filter(i => i >= 0));
  let changed = 0;
  for (let it = 0; it < 2; it++) {
    const nm = rig.mask.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x; if (rig.mask[k] < 0 || !dark(k) || eye.has(rig.mask[k])) continue;
      const seen = new Set();
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X; if (rig.mask[j] >= 0 && !dark(j) && !eye.has(rig.mask[j])) seen.add(rig.mask[j]);
      }
      if (seen.size === 1) { const v = [...seen][0]; if (nm[k] !== v) { nm[k] = v; changed++; } }
    }
    rig.mask = nm;
  }
  return changed;
}
function floodSet(rig, sx, sy, tol) {
  const { w, h } = rig, out = new Set(), i0 = (sy * w + sx) * 4;
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || rig.px[i0 + 3] <= 16) return out;
  const ref = [rig.px[i0], rig.px[i0 + 1], rig.px[i0 + 2]], st = [sy * w + sx]; out.add(st[0]);
  while (st.length) {
    const k = st.pop(), x = k % w, y = (k / w) | 0;
    for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1]) {
      if (n < 0 || out.has(n) || rig.px[n * 4 + 3] <= 16) continue;
      if (!near([rig.px[n * 4], rig.px[n * 4 + 1], rig.px[n * 4 + 2]], ref, tol)) continue;
      out.add(n); st.push(n);
    }
  }
  return out;
}

/* ---------- 굽기 결과물 ---------- */
function framesStrip(list, maxW) {
  const f0 = list[0].frames[0], n = Math.max(...list.map(a => a.frames.length));
  const s = Math.max(1, Math.min(4, Math.floor((maxW || 1000) / (f0.width * n))));
  const c = canvas(f0.width * s * n, f0.height * s * list.length, [236, 231, 222]);
  list.forEach((a, row) => a.frames.forEach((fr, col) => {
    for (let y = 0; y < fr.height; y++) for (let x = 0; x < fr.width; x++) {
      const i = (y * fr.width + x) * 4; if (!fr.data[i + 3]) continue;
      rect(c, (col * fr.width + x) * s, (row * fr.height + y) * s, s, s, [fr.data[i], fr.data[i + 1], fr.data[i + 2]]);
    }
  }));
  return c;
}

/* ---------- 서버 ---------- */
const ROLE_ENUM = Object.keys(R.ROLES);
/** 옆모습인데 그림이 반대쪽을 보는 것 같으면 경고 (뒤로 걷는 사고 방지) */
function facingWarning(rig) {
  if (rig.view !== 'side') return '';
  const g = R.guessFacing(rig.px, rig.w, rig.h);
  if (!g || g === rig.facing) return '';
  return `\n⚠ 그림이 ${g > 0 ? '오른쪽' : '왼쪽'}을 보는 것 같은데 방향은 ${rig.facing > 0 ? '오른쪽' : '왼쪽'}으로 잡혀 있어요. 머리가 ${g > 0 ? '오른쪽' : '왼쪽'}에 있다면 ${g < 0 ? 'flip: true로 다시 가져오거나 ' : ''}facing을 맞춰 주세요. 안 그러면 뒤로 걸어요.`;
}
const server = new McpServer({ name: 'dot-rig', version: '2.7.0' }, {
  instructions:
    '픽셀 펫/캐릭터 그림을 부위로 나눠 뼈대로 잇고, 대기·걷기·신남·잠·먹기·쓰다듬기 동작 시트를 굽는 도구.\n' +
    '작업 순서: dotrig_import(그림 → 리그, 자동 나누기 / 진화 단계가 한 장에 나란히 있으면 dotrig_import_sheet) → dotrig_view(좌표 격자 그림 보기) → dotrig_assign(사각형 범위·색·씨앗 칠하기로 부위 고치기, 필요하면 여러 번) → ' +
    'dotrig_preview로 동작 확인 → dotrig_bake로 시트·JSON·GIF 저장.\n' +
    '부위 나누기 요령: 몸통에서 움직일 부분(머리, 팔 위/아래, 다리 위/아래, 꼬리, 귀, 날개·리본·망토 끝)을 떼어 내고, 등 뒤 장식(검 등)은 extra 역할로 몸통 자식·낮은 z. ' +
    '다리는 부모 없이(뿌리) 두면 걸을 때 발이 땅에 붙어 있음. 어깨 장식처럼 큰 덩어리는 몸통에 두는 게 덜 깨짐. ' +
    '좌우 부위는 side L/R(옆모습이면 1번/2번), 네발 다리는 group front/back. 검은 외곽선은 fixOutline이 이웃 부위로 붙여 줌. ' +
    '눈(eye 역할, 머리나 몸통의 자식)을 따로 떼어 두면 대기에서 깜빡이고 잠·쓰다듬기에서 감김 — 슬라임처럼 부위가 하나뿐인 펫도 눈만은 떼어 줄 것.\n' +
    '진화 단계: 단계마다 이름을 따로(예: 여우_1, 여우_2) 만들고, import의 height로 키를 단계별로 다르게, bake의 cell로 칸 크기는 같게. ' +
    '필요한 동작만 굽고 싶으면 bake의 actions (예: idle, walk, happy, sleep). 움직임 종류 style: whole(기본) / float(떠 있는 몬스터: 나비·유령·구름) / hop(사람형·작은 몬스터) / still(로봇·탈것: 잠은 Zzz만) / parts. ' +
    '바닥에 붙은 소품(웅덩이·파도·금화·구름 받침)이 있으면 fixedBottom으로 아래 줄 고정. 옆모습은 import 결과의 방향 경고를 꼭 확인(필요하면 flip). ' +
    '굽기 설정은 리그에 기억되니, 펫마다 한 번 맞춰 두고 나중엔 dotrig_bake_all로 한꺼번에 다시 구우면 됨. 결과는 기본 webp.'
});

server.registerTool('dotrig_import', {
  title: '그림 가져오기',
  description: '펫 그림(PNG/JPG 경로)을 도트로 정리해서 새 리그를 만들고 템플릿으로 자동 나누기. AI가 그린 도트풍 그림은 실제 도트 칸을 찾아 다시 찍고, 비슷한 색을 합치고, 배경을 지움. 결과로 좌표 격자 그림을 돌려줌.',
  inputSchema: {
    image: z.string().describe('그림 파일 절대 경로'),
    name: z.string().describe('펫 이름 (폴더·파일 이름으로 씀)'),
    template: z.enum(Object.keys(R.TEMPLATES)).describe('quadruped=네발 옆모습, biped=사람형 정면, bird=새 옆모습, slime=슬라임, free=통째로'),
    facing: z.enum(['right', 'left']).optional().describe('옆모습일 때 보는 방향 (기본 right)'),
    size: z.number().int().min(16).max(192).optional().describe('긴 쪽 픽셀 수를 직접 정할 때(여백 포함 원본 기준). 진화 단계 크기 차이를 지키려면 비워 두거나 height를 쓸 것'),
    height: z.number().int().min(8).max(180).optional().describe('펫 그림 자체의 키(여백 제외, px). 진화 단계마다 다르게 주면 크기 차이가 확실해짐. 예: 1단 28, 2단 40, 3단 56'),
    removeBackground: z.boolean().optional().describe('테두리와 이어진 배경 지우기 (기본 true)'),
    colorTolerance: z.number().int().min(0).max(120).optional().describe('비슷한 색 합치기 정도 (RGB 차이 합, 기본 24, 0이면 안 합침). 하이라이트가 사라지면 낮추고, 얼룩이 많으면 높임'),
    maxColors: z.number().int().min(4).max(256).optional().describe('최대 색 수. 도트 격자가 없는 큰 그림은 자동으로 32색 고품질 축소'),
    pick: z.number().int().min(1).max(12).optional().describe('한 장에 여러 마리가 있을 때 왼쪽부터 몇 번째만 가져올지 (빈 세로줄 기준으로 자름)'),
    flip: z.boolean().optional().describe('좌우 뒤집기. 옆모습 그림이 왼쪽을 보고 있으면 true → 오른쪽 보기로 통일')
  }
}, async a => {
  const img = await readImage(a.image);
  const out = R.prepareImage(img.data, img.w, img.h, { size: a.size, height: a.height, removeBackground: a.removeBackground, colorTolerance: a.colorTolerance, maxColors: a.maxColors, pick: a.pick, flip: a.flip }), how = out.how;
  const rig = R.createRig(out.w, out.h, out.px);
  R.autoSplit(rig, a.template, { facing: a.facing === 'left' ? -1 : 1 });
  rig.name = a.name;
  saveRig(a.name, rig);
  const warn = facingWarning(rig);
  fs.copyFileSync(a.image, path.join(petDir(a.name), safeName(a.name) + '-source' + path.extname(a.image).toLowerCase()));
  return { content: [text(`${how} → ${out.w}×${out.h}px. 저장: ${rigPath(a.name)}${warn}\n\n${summary(rig)}\n\n왼쪽은 원본, 오른쪽은 부위 색. 위·왼쪽 숫자는 10칸마다의 좌표.`), imageContent(viewImage(rig, 'both'))] };
});

server.registerTool('dotrig_import_sheet', {
  title: '여러 마리 한 장 가져오기',
  description: '진화 단계처럼 여러 마리가 가로로 나란히 그려진 그림 한 장을 마리별 리그(<name>_1, <name>_2 …, 왼쪽부터)로 만듦. 마리마다 도트 격자를 따로 찾되 공통 도트 크기에 맞춰서 크기 비율을 유지. 마리별 좌표 격자 그림을 돌려줌.',
  inputSchema: {
    image: z.string().describe('그림 파일 절대 경로'),
    name: z.string().describe('기본 이름. 결과는 이름_1, 이름_2 …'),
    count: z.number().int().min(1).max(8).optional().describe('마리 수 (기본 3)'),
    templates: z.array(z.enum(Object.keys(R.TEMPLATES))).optional().describe('마리별 템플릿 (왼쪽부터). 하나만 주면 전부 같은 템플릿. 기본 free'),
    facing: z.enum(['right', 'left']).optional(),
    cuts: z.array(z.number().int()).optional().describe('마리끼리 붙어 있을 때 원본 그림 기준 가로 자를 위치(px)'),
    removeBackground: z.boolean().optional(),
    colorTolerance: z.number().int().min(0).max(120).optional().describe('비슷한 색 합치기 정도 (기본 24, 0이면 안 합침). 깔끔한 정수배 도트면 자동으로 안 합침'),
    maxColors: z.number().int().min(4).max(256).optional().describe('최대 색 수. 도트 격자가 없는 큰 그림은 자동으로 32색 고품질 축소'),
    size: z.number().int().min(16).max(192).optional().describe('도트 격자가 없는 큰 그림일 때 가장 큰 마리의 키(px). 기본 64. 나머지는 같은 비율'),
    flip: z.boolean().optional().describe('좌우 뒤집기 (왼쪽을 보는 그림을 오른쪽 보기로)')
  }
}, async a => {
  const img = await readImage(a.image), n = a.count || 3;
  const pieces = R.prepareSheet(img.data, img.w, img.h, { count: a.cuts ? undefined : n, cuts: a.cuts, removeBackground: a.removeBackground, colorTolerance: a.colorTolerance, maxColors: a.maxColors, size: a.size });
  const tpls = a.templates && a.templates.length ? a.templates : ['free'];
  const content = [], lines = [];
  pieces.forEach((q, i) => {
    const nm = `${a.name}_${i + 1}`, rig = R.createRig(q.w, q.h, q.px);
    if (a.flip) R.flipRig(rig);
    R.autoSplit(rig, tpls[Math.min(i, tpls.length - 1)], { facing: a.facing === 'left' ? -1 : 1 });
    rig.name = nm; saveRig(nm, rig);
    lines.push(`${nm}: ${q.w - 4}×${q.h - 4}px · ${q.how}${a.flip ? ' · 좌우 뒤집음' : ''}${facingWarning(rig)}`);
    content.push(text(summary(rig)), imageContent(viewImage(rig, 'both', 560)));
  });
  fs.copyFileSync(a.image, path.join(petDir(`${a.name}_1`), safeName(a.name) + '-sheet-source' + path.extname(a.image).toLowerCase()));
  return { content: [text(`${pieces.length}마리로 나눴어요 (왼쪽부터):\n${lines.join('\n')}\n\n같은 칸 크기로 구우려면 dotrig_bake의 cell을 가장 큰 마리에 맞춰 모두 같게 주세요.`), ...content] };
});

server.registerTool('dotrig_view', {
  title: '리그 보기',
  description: '리그를 좌표 격자 그림과 부위 목록(색·역할·부모·범위·관절)·주요 색으로 보여 줌. 부위를 고치기 전후에 확인용.',
  inputSchema: {
    name: z.string(),
    mode: z.enum(['both', 'parts', 'original']).optional().describe('기본 both (원본 + 부위 색)'),
    maxSide: z.number().int().min(300).max(1400).optional().describe('그림 한 판의 최대 크기(px), 기본 760. 세부를 보려면 키움')
  }
}, async a => {
  const rig = loadRig(a.name);
  return { content: [text(summary(rig)), imageContent(viewImage(rig, a.mode || 'both', a.maxSide))] };
});

const ruleSchema = z.object({
  part: z.string().describe("칠할 부위 이름. 없으면 새로 만듦. '-'이면 조건에 맞는 픽셀을 지움(갇힌 배경 등)"),
  rect: z.array(z.number().int()).length(4).optional().describe('[x0, y0, x1, y1] 양끝 포함 사각형'),
  colors: z.array(z.string()).optional().describe("이 색들과 비슷한 픽셀만 (예: ['#41c0d1'])"),
  tolerance: z.number().int().min(0).max(200).optional().describe('색 허용 오차 (RGB 차이 합, 기본 40)'),
  from: z.string().optional().describe('지금 이 부위에 속한 픽셀만'),
  seed: z.array(z.number().int()).length(2).optional().describe('[x, y]에서 이어진 같은 색 영역만'),
  role: z.enum(ROLE_ENUM).optional(),
  side: z.enum(['', 'L', 'R']).optional(),
  group: z.enum(['', 'front', 'back']).optional(),
  parent: z.string().optional().describe("부모 부위 이름, ''이면 뿌리"),
  z: z.number().int().optional().describe('그리는 순서 (클수록 앞)')
});

server.registerTool('dotrig_assign', {
  title: '부위 칠하기',
  description: '규칙을 순서대로 적용해 픽셀을 부위에 넣음. 규칙마다 rect/colors/from/seed 조건을 조합(모두 만족하는 불투명 픽셀). 없는 부위는 role 등으로 새로 만들고, 있는 부위는 준 속성만 바꿈. 끝나면 외곽선 정리 후 결과 그림을 돌려줌.',
  inputSchema: {
    name: z.string(),
    rules: z.array(ruleSchema).min(1),
    fixOutline: z.boolean().optional().describe('검은 외곽선을 이웃 부위에 붙이기 (기본 true)'),
    dropEmpty: z.boolean().optional().describe('픽셀이 하나도 안 남은 부위 지우기 (기본 true)')
  }
}, async a => {
  const rig = loadRig(a.name), log = [];
  for (const r of a.rules) {
    const erase = r.part === '-';
    let i = erase ? -1 : findPart(rig, r.part);
    if (!erase && i < 0) { i = R.addPart(rig, { name: r.part, role: r.role || 'extra' }); log.push(`새 부위 "${r.part}"`); }
    if (!erase) applyProps(rig, rig.parts[i], r);
    const from = r.from != null ? findPart(rig, r.from) : null;
    if (r.from != null && from < 0) throw new Error(`from 부위 "${r.from}"가 없어요`);
    const cols = (r.colors || []).map(hex), tol = r.tolerance == null ? 40 : r.tolerance;
    const seed = r.seed ? floodSet(rig, r.seed[0], r.seed[1], tol) : null;
    let n = 0;
    for (let y = 0; y < rig.h; y++) for (let x = 0; x < rig.w; x++) {
      const k = y * rig.w + x, p = k * 4;
      if (rig.px[p + 3] <= 16) continue;
      if (r.rect && (x < r.rect[0] || y < r.rect[1] || x > r.rect[2] || y > r.rect[3])) continue;
      if (from != null && rig.mask[k] !== from) continue;
      if (seed && !seed.has(k)) continue;
      if (cols.length && !cols.some(c => near([rig.px[p], rig.px[p + 1], rig.px[p + 2]], c, tol))) continue;
      if (erase) { rig.px[p + 3] = 0; rig.mask[k] = -1; n++; }
      else if (rig.mask[k] !== i) { rig.mask[k] = i; n++; }
    }
    log.push(`${erase ? '지움' : r.part}: ${n}px`);
  }
  if (a.fixOutline !== false) log.push(`외곽선 정리 ${fixOutline(rig)}px`);
  R.touch(rig);
  if (a.dropEmpty !== false) {
    const bb = R.bboxes(rig);
    for (let i = rig.parts.length - 1; i >= 0; i--) if (!bb[i] && rig.parts.length > 1) { log.push(`빈 부위 "${rig.parts[i].name}" 삭제`); R.removePart(rig, i); }
  }
  R.refreshPivots(rig); saveRig(a.name, rig);
  return { content: [text(log.join(' · ') + '\n\n' + summary(rig)), imageContent(viewImage(rig, 'parts'))] };
});

server.registerTool('dotrig_part', {
  title: '부위 속성 바꾸기',
  description: '부위 하나의 이름·역할·좌우·앞뒤·부모·z·관절을 바꾸거나, 다른 부위로 합치거나(mergeInto), 지움(remove: 픽셀은 부모로 감).',
  inputSchema: {
    name: z.string(), part: z.string(),
    rename: z.string().optional(),
    role: z.enum(ROLE_ENUM).optional(), side: z.enum(['', 'L', 'R']).optional(), group: z.enum(['', 'front', 'back']).optional(),
    parent: z.string().optional(), z: z.number().int().optional(),
    pivot: z.union([z.literal('auto'), z.array(z.number()).length(2)]).optional().describe("[x, y] 또는 'auto'"),
    mergeInto: z.string().optional(), remove: z.boolean().optional()
  }
}, async a => {
  const rig = loadRig(a.name), i = findPart(rig, a.part);
  if (i < 0) throw new Error(`"${a.part}" 부위가 없어요`);
  if (a.mergeInto) {
    const j = findPart(rig, a.mergeInto); if (j < 0) throw new Error(`"${a.mergeInto}" 부위가 없어요`);
    for (let k = 0; k < rig.mask.length; k++) if (rig.mask[k] === i) rig.mask[k] = j;
    R.touch(rig); R.removePart(rig, i);
  } else if (a.remove) R.removePart(rig, i);
  else { applyProps(rig, rig.parts[i], a); if (a.rename) rig.parts[i].name = a.rename; R.touch(rig); }
  R.refreshPivots(rig); saveRig(a.name, rig);
  return { content: [text(summary(rig)), imageContent(viewImage(rig, 'parts'))] };
});

const STYLE_ONE = z.enum(['whole', 'parts', 'float', 'hop', 'still']);
const bakeOpts = {
  amp: z.number().int().min(1).max(3).optional().describe('움직임 크기 배수 (기본 1)'),
  rot: z.enum(['clean', 'nearest']).optional().describe('회전 방식 (기본 clean=RotSprite)'),
  fill: z.boolean().optional().describe('움직여서 생긴 구멍 메우기 (기본 true)'),
  style: z.union([STYLE_ONE, z.record(z.string(), STYLE_ONE)]).optional()
    .describe("움직임 종류. whole(기본)=늘이기·기울이기, float=위아래로 둥실(떠 있는 몬스터), hop=통통 튀며 걷기(사람형·작은 몬스터), still=몸은 그대로(잠은 Zzz만, 로봇·탈것), parts=팔·날개를 크게. 동작별로 {\"default\":\"float\",\"sleep\":\"still\"}처럼 섞기 가능. 없는 조합(예: hop의 잠)은 whole"),
  fixedBottom: z.number().int().min(0).max(64).optional().describe('그림 맨 아래 N줄은 움직이지 않음 (웅덩이·파도·금화 더미·구름 받침 같은 바닥 소품). 몸은 소품 위를 기준으로 움직임'),
  flip: z.boolean().optional().describe('결과를 좌우로 뒤집기 (sheet.json의 facing도 바뀜)'),
  zzz: z.boolean().optional().describe('잠 동작에 머리 위 z z Z 표시 (기본 true)')
};

server.registerTool('dotrig_preview', {
  title: '동작 미리보기',
  description: '동작들을 구워서 프레임을 줄마다 늘어놓은 그림으로 보여 줌 (파일은 안 만듦).',
  inputSchema: { name: z.string(), actions: z.array(z.enum(Object.keys(R.ACTIONS))).optional().describe('비우면 전부'), ...bakeOpts }
}, async a => {
  const rig = loadRig(a.name), keys = a.actions || Object.keys(R.ACTIONS);
  const list = keys.map(k => R.bake(rig, k, a));
  return { content: [text('줄 순서: ' + list.map(l => `${l.name}(${l.frames.length}프레임·${l.ms}ms)`).join(', ')), imageContent(framesStrip(list, 1100))] };
});

const sheetOpts = {
  actions: z.array(z.enum(Object.keys(R.ACTIONS))).optional(),
  scale: z.number().int().min(1).max(8).optional().describe('시트 확대 배율 (기본 1, 게임에서 CSS로 키울 거면 1)'),
  cell: z.array(z.number().int().min(8).max(512)).length(2).optional().describe('[가로, 세로] 모든 프레임을 같은 크기 칸에 넣음(발 = 칸 바닥 가운데). 진화 단계끼리 같은 칸을 쓰면 편함. 안 들어가면 필요한 최소 크기를 알려 줌'),
  footMargin: z.number().int().min(0).max(32).optional().describe('cell을 쓸 때 발 아래 남길 칸 수 (기본 2)'),
  format: z.enum(['webp', 'png', 'both']).optional().describe('시트 이미지 형식 (기본 webp, 무손실이라 색 그대로 + PNG보다 훨씬 작음)'),
  gif: z.boolean().optional().describe('미리보기 GIF도 만들기 (기본 true)'),
  ...bakeOpts
};
const kb = n => n < 1024 ? n + 'B' : (n / 1024).toFixed(1) + 'KB';

server.registerTool('dotrig_bake', {
  title: '시트 굽기',
  description: '동작을 구워서 펫 폴더에 <이름>-sheet.webp(또는 png, 동작마다 한 줄), <이름>-sheet.json(게임용 정보), <이름>-preview.gif를 저장. 이번 설정은 리그에 기억돼서 다음 굽기·폴더째 굽기에 그대로 쓰임(준 값만 바뀜).',
  inputSchema: { name: z.string(), ...sheetOpts }
}, async a => {
  const { name, ...o } = a, r = await bakeToFiles(name, o);
  return { content: [text(`저장했어요:\n${r.files.map((f, i) => `${f} (${kb(r.bytes[i])})`).join('\n')}\n\n기억한 설정: ${JSON.stringify(r.settings)}\n\n${JSON.stringify(r.sheet.meta)}`), imageContent(framesStrip(r.baked.list, 1100))] };
});

server.registerTool('dotrig_bake_all', {
  title: '폴더째 굽기',
  description: '저장 폴더의 펫(또는 names로 고른 펫)을 한 번에 구움. 펫마다 지난번 굽기 설정을 그대로 쓰고, 여기서 준 값만 모든 펫에 덮어씀(예: format만 webp로). 실패한 펫은 이유와 함께 알려 줌.',
  inputSchema: {
    names: z.array(z.string()).optional().describe('굽을 펫 이름들. 비우면 전부'),
    prefix: z.string().optional().describe('이 글자로 시작하는 펫만 (예: fox_ → fox_1, fox_2, fox_3)'),
    ...sheetOpts
  }
}, async a => {
  const { names, prefix, ...o } = a;
  let list = names && names.length ? names : listPets();
  if (prefix) list = list.filter(n => n.startsWith(prefix));
  const lines = []; let ok = 0, total = 0;
  for (const n of list) {
    try { const r = await bakeToFiles(n, o); ok++; const si = Math.max(0, r.files.findIndex(f => f.endsWith(r.sheet.meta.image))), sz = r.bytes[si]; total += sz; lines.push(`✓ ${n} — ${r.sheet.meta.frameWidth}×${r.sheet.meta.frameHeight} 칸, ${path.basename(r.files[si])} ${kb(sz)}`); }
    catch (e) { lines.push(`✗ ${n} — ${e.message}`); }
  }
  return { content: [text(`${list.length}마리 중 ${ok}마리 구움 (시트 합계 ${kb(total)})\n${lines.join('\n')}`)] };
});

server.registerTool('dotrig_list', {
  title: '목록',
  description: '저장된 펫 리그 목록과 쓸 수 있는 템플릿·역할·동작을 보여 줌.',
  inputSchema: {}
}, async () => {
  const pets = listPets().map(n => { try { const b = loadRig(n).bake; return b ? `${n} (${b.style ? JSON.stringify(b.style) : 'whole'}${b.cell ? ' ' + b.cell.join('×') : ''})` : n; } catch (e) { return n; } });
  return { content: [text(
    `저장 폴더: ${HOME}\n펫: ${pets.length ? pets.join(', ') : '(없음)'}\n` +
    `템플릿: ${Object.entries(R.TEMPLATES).map(([k, t]) => `${k}(${t.name})`).join(', ')}\n` +
    `역할: ${Object.entries(R.ROLES).map(([k, n]) => `${k}(${n})`).join(', ')}\n` +
    `동작: ${Object.entries(R.ACTIONS).map(([k, t]) => `${k}(${t.name})`).join(', ')}\n움직임 종류: whole, parts, float(둥실), hop(통통), still(가만히·Zzz)`)] };
});

(async () => {
  fs.mkdirSync(HOME, { recursive: true });
  await server.connect(new StdioServerTransport());
})().catch(e => { console.error(e); process.exit(1); });

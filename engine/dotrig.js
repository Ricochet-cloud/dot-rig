/*!
 * DotRig engine v2 — 픽셀 캐릭터 리깅·애니메이션 굽기
 * DOM 없이 동작: 브라우저(window.DotRig)와 Node(require) 양쪽에서 사용.
 *
 * 리그 = 원본 픽셀 + 부위 마스크 + 부위 목록(역할·부모·관절·앞뒤 순서)
 * 동작 = 역할(머리·꼬리·다리…)에 붙는 절차식 포즈 → 몸 구조가 달라도 같은 동작 재사용
 * 회전 = Scale2x 3번(8배)으로 키운 뒤 샘플링하는 RotSprite 방식
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DotRig = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TAU = Math.PI * 2;
  const HI = 8; // RotSprite 업스케일 배율 (Scale2x × 3)

  const ROLES = {
    body: '몸통', head: '머리', ear: '귀', tail: '꼬리',
    arm: '팔 (위)', forearm: '팔 (아래)', leg: '다리 (위)', shin: '다리 (아래)',
    wing: '날개', eye: '눈 (감기)', extra: '장식 (고정)'
  };
  const COLORS = ['#ffb000', '#ff4f6d', '#2fb5ff', '#7a6bff', '#22c48a', '#e070ff', '#ff8a3d', '#00c2c7', '#b7d433', '#ff6fb5', '#5f8cff', '#c9a227'];

  const TEMPLATES = {
    quadruped: { name: '네발 (옆모습)', view: 'side' },
    biped: { name: '사람형 (정면)', view: 'front' },
    bird: { name: '새 (옆모습)', view: 'side' },
    slime: { name: '슬라임', view: 'front' },
    free: { name: '자유 (통째로 시작)', view: 'front' }
  };

  /* ---------- 리그 기본 ---------- */
  function createRig(w, h, px) {
    return {
      format: 'dotrig', version: 2, w, h,
      px: new Uint8ClampedArray(px || w * h * 4),
      mask: new Int16Array(w * h).fill(-1),
      parts: [], template: 'free', view: 'front', facing: 1,
      _rev: 1, _seq: 0
    };
  }
  const opaque = (rig, x, y) => rig.px[(y * rig.w + x) * 4 + 3] > 16;

  function addPart(rig, props) {
    const i = rig.parts.length;
    // 이름은 겹치지 않게 (MCP 등에서 이름으로 부위를 찾음)
    let nm = props.name || ROLES[props.role] || '부위';
    if (rig.parts.some(q => q.name === nm)) { let k = 2; while (rig.parts.some(q => q.name === nm + ' ' + k)) k++; nm = nm + ' ' + k; }
    props = Object.assign({}, props, { name: nm });
    rig.parts.push(Object.assign({
      id: 'p' + (++rig._seq), name: ROLES[props.role] || '부위', role: 'extra', side: '', group: '',
      parent: null, pivot: { x: 0, y: 0 }, pivotAuto: true, z: 0, color: freeColor(rig)
    }, props));
    touch(rig);
    return i;
  }

  // 다른 부위와 겹치지 않는 표시 색
  function freeColor(rig) {
    const used = new Set(rig.parts.map(p => p.color));
    const c = COLORS.find(c => !used.has(c));
    if (c) return c;
    const hue = (rig.parts.length * 137.5) % 360, f = n => { const k = (n + hue / 30) % 12, a = 0.85 * Math.min(0.55, 1 - 0.55); return Math.round(255 * (0.55 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return '#' + [f(0), f(8), f(4)].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  function removePart(rig, i) {
    const p = rig.parts[i];
    if (!p) return;
    let to = p.parent ? rig.parts.findIndex(q => q.id === p.parent) : rig.parts.findIndex((q, k) => k !== i && q.role === 'body');
    if (to < 0) to = rig.parts.findIndex((q, k) => k !== i);
    for (const q of rig.parts) if (q.parent === p.id) q.parent = p.parent;
    for (let k = 0; k < rig.mask.length; k++) {
      const m = rig.mask[k];
      if (m === i) rig.mask[k] = to < 0 ? -1 : (to > i ? to - 1 : to);
      else if (m > i) rig.mask[k] = m - 1;
    }
    rig.parts.splice(i, 1);
    touch(rig);
  }

  function touch(rig) { rig._rev = (rig._rev || 0) + 1; }

  function bboxes(rig) {
    if (rig._bbRev === rig._rev) return rig._bb;
    const bb = rig.parts.map(() => null);
    for (let y = 0; y < rig.h; y++) for (let x = 0; x < rig.w; x++) {
      const m = rig.mask[y * rig.w + x];
      if (m < 0 || !opaque(rig, x, y)) continue;
      const b = bb[m] || (bb[m] = { x0: x, x1: x, y0: y, y1: y, n: 0 });
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y; b.n++;
    }
    rig._bb = bb; rig._bbRev = rig._rev;
    return bb;
  }

  function contentBox(rig) {
    let x0 = rig.w, x1 = -1, y0 = rig.h, y1 = -1;
    for (let y = 0; y < rig.h; y++) for (let x = 0; x < rig.w; x++) if (opaque(rig, x, y)) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : { x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /** 역할에 맞는 기본 관절 위치 */
  function defaultPivot(rig, p, b) {
    const cx = (b.x0 + b.x1 + 1) / 2, f = rig.facing, side = rig.view === 'side';
    switch (p.role) {
      case 'body': return { x: cx, y: b.y1 + 1 };
      case 'head': return side ? { x: f > 0 ? b.x0 + 1 : b.x1, y: b.y1 + 1 } : { x: cx, y: b.y1 + 1 };
      case 'tail': return { x: f > 0 ? b.x1 + 1 : b.x0, y: b.y1 + 1 };
      case 'ear': return { x: cx, y: b.y1 + 1 };
      case 'wing': return side ? { x: f > 0 ? b.x1 : b.x0 + 1, y: b.y0 + 0.5 } : { x: cx, y: b.y0 + 0.5 };
      case 'extra': return { x: cx, y: (b.y0 + b.y1 + 1) / 2 };
      default: return { x: cx, y: b.y0 + 0.5 }; // 팔·다리: 위쪽 가운데
    }
  }
  /**
   * 부모(다리처럼 부모가 없으면 몸통)와 맞닿은 픽셀들의 가운데 = 실제 이음새(목, 꼬리 뿌리, 팔꿈치 …).
   * 맞닿은 곳이 없으면 null.
   */
  function contactPoint(rig, i) {
    const p = rig.parts[i];
    let j = p.parent ? rig.parts.findIndex(q => q.id === p.parent) : rig.parts.findIndex(q => q.role === 'body');
    if (j < 0 || j === i) return null;
    const { w, h, mask } = rig; let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x; if (mask[k] !== i) continue;
      if ((x > 0 && mask[k - 1] === j) || (x < w - 1 && mask[k + 1] === j) || (y > 0 && mask[k - w] === j) || (y < h - 1 && mask[k + w] === j)) {
        // 맞닿은 칸과 부모 칸 사이 경계에 점을 둠
        sx += x + 0.5; sy += y + 0.5; n++;
      }
    }
    return n ? { x: Math.round(sx / n * 2) / 2, y: Math.round(sy / n * 2) / 2 } : null;
  }
  function refreshPivots(rig) {
    const bb = bboxes(rig);
    rig.parts.forEach((p, i) => {
      if (!p.pivotAuto || !bb[i]) return;
      // 머리·귀·꼬리·날개·팔다리 아래 마디는 부모와 이어진 곳이 관절. 팔·다리 윗마디는 위쪽 가운데(어깨·골반)가 더 자연스러움.
      const c = ['head', 'ear', 'tail', 'wing', 'forearm', 'shin'].includes(p.role) ? contactPoint(rig, i) : null;
      p.pivot = c || defaultPivot(rig, p, bb[i]);
    });
  }

  /* ---------- 자동 나누기 ---------- */
  function runsInRow(rig, y, x0, x1, test) {
    const out = []; let s = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      const o = x <= x1 && test(x, y);
      if (o && s < 0) s = x;
      if (!o && s >= 0) { out.push({ s, e: x - 1 }); s = -1; }
    }
    return out;
  }
  // rows ≥ yTop 영역에서 4방향 연결 덩어리
  function components(rig, test) {
    const { w, h } = rig, seen = new Uint8Array(w * h), out = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (seen[k] || !test(x, y)) continue;
      const pts = [], st = [k]; seen[k] = 1;
      while (st.length) {
        const c = st.pop(), cx = c % w, cy = (c / w) | 0; pts.push(c);
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nk = ny * w + nx;
          if (!seen[nk] && test(nx, ny)) { seen[nk] = 1; st.push(nk); }
        }
      }
      let sx = 0, y0 = h, y1 = 0;
      for (const c of pts) { sx += c % w; const yy = (c / w) | 0; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
      out.push({ pts, cx: sx / pts.length, y0, y1 });
    }
    return out;
  }
  const median = a => a.slice().sort((p, q) => p - q)[a.length >> 1];

  function autoSplit(rig, template, opts) {
    opts = opts || {};
    if (opts.facing) rig.facing = opts.facing;
    rig.template = template; rig.view = (TEMPLATES[template] || TEMPLATES.free).view;
    rig.parts = []; rig.mask.fill(-1); rig._seq = 0;
    const cb = contentBox(rig), f = rig.facing;
    const body = addPart(rig, { role: 'body', name: '몸통', z: 0 });
    if (!cb) return rig;
    const op = (x, y) => opaque(rig, x, y);
    for (let y = 0; y < rig.h; y++) for (let x = 0; x < rig.w; x++) if (op(x, y)) rig.mask[y * rig.w + x] = body;
    if (template === 'slime' || template === 'free') { refreshPivots(rig); return rig; }

    const { x0, x1, y0, y1 } = cb, W = cb.w, H = cb.h;
    const set = (pts, i) => { for (const c of pts) rig.mask[c] = i; };
    const fx = x => f > 0 ? x : x0 + x1 - x; // 오른쪽 보기 기준 좌표로 변환

    // 다리 영역: 아래에서 위로 덩어리가 2개 이상인 줄
    let legTop = y1 + 1;
    for (let y = y1; y >= y0 + H * 0.45; y--) { if (runsInRow(rig, y, x0, x1, op).length >= 2) legTop = y; else break; }
    if (y1 + 1 - legTop < 2) legTop = y1 + 1;
    const upperH = legTop - y0;

    // 다리 (+무릎 2단)
    let legs = legTop <= y1 ? components(rig, (x, y) => y >= legTop && op(x, y)).filter(c => c.pts.length >= 2).sort((a, b) => a.cx - b.cx) : [];
    // 옆모습에서 앞다리 두 개(뒷다리 두 개)가 붙어서 한 덩어리로 잡히는 경우: 발 쪽(다리 영역 아래 절반)의 세로 빈틈으로 다시 나눔
    if (legs.length && template !== 'biped') {
      const footTop = legTop + Math.floor((y1 + 1 - legTop) / 2), cols = [];
      for (let x = x0; x <= x1; x++) { let has = false; for (let y = footTop; y <= y1 && !has; y++) has = op(x, y); cols.push(has); }
      const runs = []; let s0 = -1;
      cols.concat([false]).forEach((has, i) => { if (has && s0 < 0) s0 = i; if (!has && s0 >= 0) { runs.push([x0 + s0, x0 + i - 1]); s0 = -1; } });
      if (runs.length > legs.length) {
        const all = legs.flatMap(c => c.pts), groups = runs.map(() => []);
        for (const k of all) {
          const x = k % rig.w; let best = 0, bd = 1e9;
          runs.forEach((r, gi) => { const dd = x < r[0] ? r[0] - x : x > r[1] ? x - r[1] : 0; if (dd < bd) { bd = dd; best = gi; } });
          groups[best].push(k);
        }
        legs = groups.filter(g => g.length >= 2).map(pts => ({ pts, cx: pts.reduce((a, k) => a + k % rig.w, 0) / pts.length }));
      }
    }
    const addLimb = (pts, role, lower, props) => {
      const ys = pts.map(c => (c / rig.w) | 0), top = Math.min(...ys), bot = Math.max(...ys), hh = bot - top + 1;
      const i = addPart(rig, Object.assign({ role }, props));
      if (hh >= 6) {
        const cut = top + Math.round(hh / 2);
        set(pts.filter(c => ((c / rig.w) | 0) < cut), i);
        const j = addPart(rig, Object.assign({}, props, { role: lower, name: props.name + ' 아래', parent: rig.parts[i].id }));
        set(pts.filter(c => ((c / rig.w) | 0) >= cut), j);
      } else set(pts, i);
      return i;
    };

    if (template === 'biped') {
      legs.forEach((c, k) => {
        const L = k < legs.length / 2;
        addLimb(c.pts, 'leg', 'shin', { name: L ? '왼다리' : '오른다리', side: L ? 'L' : 'R', z: -1 });
      });
      const hy = y0 + Math.round(upperH * 0.45);
      const head = addPart(rig, { role: 'head', name: '머리', z: 2, parent: rig.parts[body].id });
      for (let y = y0; y < hy; y++) for (let x = x0; x <= x1; x++) if (op(x, y)) rig.mask[y * rig.w + x] = head;
      // 팔: 몸통 기둥 바깥쪽
      const cx = (x0 + x1 + 1) / 2, Ls = [], Rs = [];
      for (let y = hy; y < legTop; y++) {
        const rs = runsInRow(rig, y, x0, x1, op);
        if (rs.length >= 3) { const r = rs.find(r => r.s <= cx && r.e + 1 >= cx) || rs[rs.length >> 1]; Ls.push(r.s); Rs.push(r.e); }
      }
      if (Ls.length) {
        const bL = median(Ls), bR = median(Rs), aL = [], aR = [];
        for (let y = hy; y < legTop; y++) for (let x = x0; x <= x1; x++) {
          if (!op(x, y)) continue;
          if (x < bL) aL.push(y * rig.w + x); else if (x > bR) aR.push(y * rig.w + x);
        }
        if (aL.length) addLimb(aL, 'arm', 'forearm', { name: '왼팔', side: 'L', z: 1, parent: rig.parts[body].id });
        if (aR.length) addLimb(aR, 'arm', 'forearm', { name: '오른팔', side: 'R', z: 1, parent: rig.parts[body].id });
      }
    } else {
      // 옆모습(네발·새): 다리 = 뒤/앞 그룹
      const midX = (x0 + x1 + 1) / 2;
      const back = legs.filter(c => fx(c.cx) < midX), front = legs.filter(c => fx(c.cx) >= midX);
      const putGroup = (arr, group, label) => arr.sort((a, b) => fx(a.cx) - fx(b.cx)).forEach((c, k) => {
        const side = k % 2 ? 'R' : 'L';
        addLimb(c.pts, 'leg', 'shin', { name: label + (arr.length > 1 ? (side === 'L' ? ' 1' : ' 2') : ''), side, group, z: side === 'R' ? -2 : -1 });
      });
      if (template === 'bird') putGroup(legs, '', '다리');
      else { putGroup(back, 'back', '뒷다리'); putGroup(front, 'front', '앞다리'); }

      // 머리: 보는 쪽 위
      const hx = template === 'bird' ? 0.55 : 0.62, hyR = template === 'bird' ? 0.55 : 0.6;
      const headPts = [];
      for (let y = y0; y < y0 + upperH * hyR; y++) for (let x = x0; x <= x1; x++)
        if (op(x, y) && fx(x) >= x0 + W * hx && rig.mask[y * rig.w + x] === body) headPts.push(y * rig.w + x);
      if (headPts.length) {
        const head = addPart(rig, { role: 'head', name: '머리', z: 2, parent: rig.parts[body].id });
        set(headPts, head);
        // 귀: 머리 맨 위에서 덩어리가 2개 이상인 줄
        if (template === 'quadruped') {
          const hb = bboxes(rig)[head], inHead = (x, y) => rig.mask[y * rig.w + x] === head;
          let earBot = -1;
          for (let y = hb.y0; y <= hb.y0 + (hb.y1 - hb.y0) * 0.4; y++) { if (runsInRow(rig, y, hb.x0, hb.x1, inHead).length >= 2) earBot = y; else break; }
          if (earBot >= 0) {
            components(rig, (x, y) => y <= earBot && inHead(x, y)).sort((a, b) => fx(a.cx) - fx(b.cx)).forEach((c, k) => {
              const e = addPart(rig, { role: 'ear', name: k ? '귀 2' : '귀 1', side: k ? 'R' : 'L', z: k ? 1 : 3, parent: rig.parts[head].id });
              set(c.pts, e);
            });
          }
        }
      }
      // 꼬리: 반대쪽 위
      const tailPts = [];
      const tw = template === 'bird' ? 0.2 : 0.15, th = template === 'bird' ? 0.85 : 0.45;
      for (let y = y0; y < y0 + upperH * th; y++) for (let x = x0; x <= x1; x++)
        if (op(x, y) && fx(x) < x0 + W * tw && rig.mask[y * rig.w + x] === body) tailPts.push(y * rig.w + x);
      if (tailPts.length) set(tailPts, addPart(rig, { role: 'tail', name: '꼬리', z: -1, parent: rig.parts[body].id }));
    }
    touch(rig);
    refreshPivots(rig);
    return rig;
  }

  /* ---------- 동작 (역할 기반, t ∈ [0,1)) ---------- */
  const S = Math.sin, C = Math.cos;
  const ACTIONS = {
    idle: {
      name: '대기', frames: 6, ms: 170, fn(p, q, t, c) {
        switch (p.role) {
          case 'body': {
            // 숨쉬기: 부위를 움직이지 않고 발을 기준으로 몸 전체를 살짝 늘였다 줄임 (틈이 안 생김)
            const k = 0.5 - 0.5 * C(TAU * t);
            if (c.slime) { c.G.sy = 1 - 1.5 * c.breath * k; c.G.sx = 1 + 1.5 * c.breath * k; }
            else { c.G.sy = 1 + c.breath * k; c.G.sx = 1 - 0.4 * c.breath * k; }
            break;
          }
          case 'tail': q.r = c.f * 10 * S(TAU * t); break;
          case 'ear': q.r = t >= 0.5 && t < 0.67 ? -c.sd * 12 : 0; break;
          case 'wing': q.r = c.sd * 6 * S(TAU * t); break;
          case 'eye': q.close = t >= 0.8 ? 1 : 0; break; // 마지막 프레임에 깜빡
        }
      }
    },
    walk: {
      name: '걷기', frames: 8, ms: 100, fn(p, q, t, c) {
        const s = S(TAU * (t + c.ph));
        if (c.whole && !c.slime) {
          // 통째로: 다리만 움직이고, 몸 전체는 발 기준으로 좌우로 기우뚱 + 걸음마다 살짝 들썩
          switch (p.role) {
            case 'body': c.G.kx = S(TAU * t) * 1.5 * c.a / c.h; c.G.y = -Math.round(c.a * (0.5 - 0.5 * C(2 * TAU * t))); break;
            case 'leg': if (c.small) q.y = s > 0.3 ? -c.a : 0; else q.r = -c.f * 20 * s; break;
            case 'shin': if (!c.small) q.r = c.f * 24 * Math.max(0, S(TAU * (t + c.ph + 0.25))); break;
            case 'tail': q.r = c.f * 8 * S(2 * TAU * t); break;
          }
          return;
        }
        switch (p.role) {
          case 'body':
            if (c.slime) { c.G.y = -Math.round(2 * c.A * Math.max(0, S(TAU * t))); q.sy = 1 - 0.12 * C(TAU * t); q.sx = 2 - q.sy; }
            else q.y = Math.round(c.a * (0.5 - 0.5 * C(2 * TAU * t))); break;
          case 'leg': if (c.small) q.y = s > 0.3 ? -c.a : 0; else q.r = -c.f * 24 * s; break;
          case 'shin': if (!c.small) q.r = c.f * 30 * Math.max(0, S(TAU * (t + c.ph + 0.25))); break;
          case 'arm': if (c.small) q.y = s > 0.3 ? c.a : 0; else q.r = c.f * 20 * s; break;
          case 'forearm': if (!c.small) q.r = -c.f * 18 * Math.max(0, s); break;
          case 'tail': q.r = c.f * 12 * S(2 * TAU * t); break;
          case 'ear': q.r = -c.sd * 5 * S(2 * TAU * t); break;
          case 'wing': q.r = c.sd * 10 * S(2 * TAU * t); break;
        }
      }
    },
    happy: {
      name: '신남 (점프)', frames: 8, ms: 90, fn(p, q, t, c) {
        const j = Math.max(0, S(TAU * t)), land = t >= 0.5 ? S(TAU * (t - 0.5)) : 0;
        if (c.whole) {
          // 통째로: 쪼그림 → 늘어나며 점프 → 꼭대기 → 떨어짐 → 착지 납작 → 복귀
          const K = [[0, 0, 0], [0, -1, 0.6], [-0.5, 0.8, -0.4], [-1, 0.3, -0.2], [-1, 0, 0], [-0.5, 0.5, -0.3], [0, -1.1, 0.7], [0, -0.3, 0.2]];
          const k = K[Math.floor(t * K.length + 1e-6) % K.length], sq = Math.min(0.12, Math.max(0.04, 6 / c.h));
          switch (p.role) {
            case 'body': c.G.y = Math.round(3 * c.A * k[0]); c.G.sy = 1 + sq * k[1]; c.G.sx = 1 + sq * k[2]; break;
            case 'tail': q.r = c.f * 15 * S(2 * TAU * t); break;
            case 'ear': q.r = -c.sd * 6 * j; break;
            case 'wing': q.r = c.sd * 8 * S(2 * TAU * t); break;
          }
          return;
        }
        switch (p.role) {
          case 'body': c.G.y = -Math.round(3 * c.A * j); q.sy = 1 - 0.14 * land; q.sx = 1 + 0.12 * land; break;
          case 'arm': q.r = c.sd * 45 * j; break;
          case 'leg': if (!c.small) q.r = -c.f * 14 * j; break;
          case 'tail': q.r = c.f * 25 * S(3 * TAU * t); break;
          case 'ear': q.r = -c.sd * 10 * S(2 * TAU * t); break;
          case 'wing': q.r = c.sd * 35 * S(2 * TAU * t); break;
        }
      }
    },
    sleep: {
      name: '잠', frames: 4, ms: 380, fn(p, q, t, c) {
        switch (p.role) {
          case 'body': { const k = 0.5 - 0.5 * C(TAU * t); c.G.sy = 1 + 1.6 * c.breath * k; c.G.sx = 1 - 0.6 * c.breath * k; break; }
          case 'head': if (c.side) q.r = c.f * (10 + 2 * S(TAU * t)); break;
          case 'ear': q.r = c.sd * 10; break;
          case 'tail': q.r = c.f * 6; break;
          case 'eye': q.close = 1; break;
        }
      }
    },
    eat: {
      name: '먹기', frames: 6, ms: 120, fn(p, q, t, c) {
        const d = 0.5 - 0.5 * C(2 * TAU * t);
        switch (p.role) {
          case 'body': if (c.slime) { q.sy = 1 - 0.1 * d; q.sx = 1 + 0.08 * d; } break;
          case 'head': if (c.side) q.r = c.f * (6 + 14 * d); q.y = Math.round(c.a * d); break;
          case 'tail': q.r = c.f * 14 * S(TAU * t); break;
        }
      }
    },
    pet: {
      name: '쓰다듬기 반응', frames: 6, ms: 110, fn(p, q, t, c) {
        const a = Math.abs(S(TAU * t));
        switch (p.role) {
          case 'body': q.sy = 1 - 0.08 * a; q.sx = 1 + 0.06 * a; break;
          case 'head': if (c.side) q.r = -c.f * 8 * S(TAU * t); else if (c.big) q.r = 10 * S(TAU * t); else q.x = Math.round(c.a * S(TAU * t)); break;
          case 'ear': q.r = -c.sd * 14 * a; break;
          case 'tail': q.r = c.f * 30 * S(3 * TAU * t); break;
          case 'wing': q.r = c.sd * 15 * a; break;
          case 'eye': q.close = a > 0.3 ? 1 : 0; break;
        }
      }
    }
  };

  function phaseOf(rig, p) {
    const R = p.side === 'R' ? 0.5 : 0;
    if (p.role === 'arm' || p.role === 'forearm') return (R + 0.5) % 1;
    if (rig.template === 'quadruped' || p.group) return (R + (p.group === 'back' ? 0.5 : 0)) % 1;
    return R;
  }

  function poseAt(rig, key, t, A, style) {
    const act = ACTIONS[key], bb = bboxes(rig), G = { x: 0, y: 0, sx: 1, sy: 1, kx: 0 };
    const st = typeof style === 'object' && style ? (style[key] || 'whole') : (style || 'whole');
    const cbx = contentBox(rig), breath = Math.min(0.07, Math.max(0.015, 1.6 / (cbx ? cbx.h : rig.h)));
    const byId = Object.fromEntries(rig.parts.map((p, i) => [p.id, i]));
    const P = rig.parts.map(() => ({ x: 0, y: 0, r: 0, sx: 1, sy: 1, close: 0 }));
    rig.parts.forEach((p, i) => {
      // 팔·다리 아래 마디는 윗마디 크기로 판단
      let ref = i;
      if ((p.role === 'shin' || p.role === 'forearm') && p.parent && byId[p.parent] != null) ref = byId[p.parent];
      const b = bb[ref], refRole = rig.parts[ref].role;
      const small = !b || (b.y1 - b.y0 + 1) < 8 || (rig.view === 'front' && (refRole === 'leg' || refRole === 'arm'));
      act.fn(p, P[i], t, {
        A, a: Math.max(1, Math.round(A / 2)), breath, whole: st === 'whole', h: cbx ? cbx.h : rig.h, G, f: rig.facing, big: !!(bb[i] && bb[i].y1 - bb[i].y0 + 1 >= 16), sd: p.side === 'R' ? -1 : 1, ph: phaseOf(rig, p), small,
        side: rig.view === 'side', slime: rig.template === 'slime'
      });
      // 긴 날개·꼬리·귀는 끝이 너무 많이 휘둘리지 않게 각도를 줄임 (끝 이동량 기준)
      if (b && p.role !== 'head' && p.role !== 'body') {
        const len = Math.max(b.x1 - b.x0, b.y1 - b.y0) + 1;
        P[i].r *= Math.min(1, (p.role === 'wing' || p.role === 'tail' || p.role === 'ear' ? 32 : 40) / len);
      }
    });
    return { G, P };
  }

  /* ---------- 행렬 ---------- */
  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
  ];
  function localM(pv, q) {
    const r = q.r * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    const a = c * q.sx, b = s * q.sx, cc = -s * q.sy, d = c * q.sy;
    return [a, b, cc, d, pv.x + q.x - (a * pv.x + cc * pv.y), pv.y + q.y - (b * pv.x + d * pv.y)];
  }
  function inv(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  }

  /* ---------- RotSprite: Scale2x ×3 ---------- */
  function scale2x(src, w, h) {
    const out = new Int32Array(w * h * 4), W2 = w * 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const P = src[y * w + x];
      const A = y > 0 ? src[(y - 1) * w + x] : P, B = x < w - 1 ? src[y * w + x + 1] : P;
      const Cc = x > 0 ? src[y * w + x - 1] : P, D = y < h - 1 ? src[(y + 1) * w + x] : P;
      const o = (y * 2) * W2 + x * 2;
      out[o] = (Cc === A && Cc !== D && A !== B) ? A : P;
      out[o + 1] = (A === B && A !== Cc && B !== D) ? B : P;
      out[o + W2] = (D === Cc && D !== B && Cc !== A) ? Cc : P;
      out[o + W2 + 1] = (B === D && B !== A && D !== Cc) ? D : P;
    }
    return out;
  }
  function hiRes(rig) {
    if (rig._hiRev === rig._rev) return rig._hi;
    const { w, h } = rig, keys = new Int32Array(w * h), map = new Map(), pal = [null];
    for (let k = 0; k < w * h; k++) {
      const m = rig.mask[k], a = rig.px[k * 4 + 3];
      if (m < 0 || a <= 16) continue;
      const id = rig.px[k * 4] + ',' + rig.px[k * 4 + 1] + ',' + rig.px[k * 4 + 2] + ',' + a + ',' + m;
      let v = map.get(id);
      if (!v) { v = pal.length; map.set(id, v); pal.push({ r: rig.px[k * 4], g: rig.px[k * 4 + 1], b: rig.px[k * 4 + 2], a, m }); }
      keys[k] = v;
    }
    let cur = keys, cw = w, ch = h;
    for (let i = 0; i < 3; i++) { cur = scale2x(cur, cw, ch); cw *= 2; ch *= 2; }
    rig._hi = { keys: cur, w: cw, h: ch, pal }; rig._hiRev = rig._rev;
    return rig._hi;
  }

  /* ---------- 굽기 ---------- */
  function padOf(rig) { return Math.max(4, Math.ceil(Math.max(rig.w, rig.h) * 0.3)); }
  function ampOf(rig, mul) { const cb = contentBox(rig); return Math.max(1, Math.round((cb ? cb.h : rig.h) / 32)) * (mul || 1); }

  function renderPose(rig, pose, opts) {
    opts = opts || {};
    const pad = padOf(rig), OW = rig.w + pad * 2, OH = rig.h + pad * 2;
    const out = new Uint8ClampedArray(OW * OH * 4), bb = bboxes(rig);
    const clean = opts.rot !== 'nearest', hi = clean ? hiRes(rig) : null;
    const byId = Object.fromEntries(rig.parts.map((p, i) => [p.id, i]));
    // 자식은 부모의 이동·회전만 물려받고 늘이기·누르기는 안 받음 (얼굴이 찌그러지지 않게).
    // 대신 부모가 눌리면 자식 관절이 따라 내려가도록 위치만 맞춰 줌.
    const cbx = contentBox(rig), gsx = pose.G.sx || 1, gsy = pose.G.sy || 1;
    // 전체 늘이기·누르기는 발(그림 바닥 가운데)을 기준으로
    const ancX = cbx ? (cbx.x0 + cbx.x1 + 1) / 2 : rig.w / 2, ancY = cbx ? cbx.y1 + 1 : rig.h;
    const gk = pose.G.kx || 0;
    const att = [], world = [], G = [gsx, 0, gk, gsy, pose.G.x + ancX - gsx * ancX - gk * ancY, pose.G.y + ancY - gsy * ancY];
    const attach = (i, depth) => {
      if (att[i]) return att[i];
      const p = rig.parts[i], par = p.parent != null ? byId[p.parent] : undefined;
      if (par == null || par === i || depth > 32) return (att[i] = G);
      const pa = attach(par, depth + 1), pp = rig.parts[par], q = pose.P[par];
      const full = mul(pa, localM(pp.pivot, q)), rigid = mul(pa, localM(pp.pivot, { x: q.x, y: q.y, r: q.r, sx: 1, sy: 1 }));
      const v = p.pivot, ap = m => [m[0] * v.x + m[2] * v.y + m[4], m[1] * v.x + m[3] * v.y + m[5]];
      const a = ap(full), b = ap(rigid);
      return (att[i] = mul([1, 0, 0, 1, Math.round(a[0] - b[0]), Math.round(a[1] - b[1])], rigid));
    };
    const wm = i => world[i] || (world[i] = mul(attach(i, 0), localM(rig.parts[i].pivot, pose.P[i])));
    const put = (X, Y, r, g, b, a) => {
      X += pad; Y += pad;
      if (X < 0 || Y < 0 || X >= OW || Y >= OH) return;
      const t = (Y * OW + X) * 4; out[t] = r; out[t + 1] = g; out[t + 2] = b; out[t + 3] = a;
    };
    const order = rig.parts.map((p, i) => i).sort((a, b) => (rig.parts[a].z - rig.parts[b].z) || (a - b));
    for (const i of order) {
      const b = bb[i]; if (!b) continue;
      const M = wm(i);
      if (pose.P[i].close) { drawClosedEye(rig, i, b, M, put); continue; }
      const ident = Math.abs(M[0] - 1) < 1e-6 && Math.abs(M[3] - 1) < 1e-6 && Math.abs(M[1]) < 1e-6 && Math.abs(M[2]) < 1e-6;
      if (ident) {
        const ox = Math.round(M[4]), oy = Math.round(M[5]);
        for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
          const k = y * rig.w + x;
          if (rig.mask[k] !== i || rig.px[k * 4 + 3] <= 16) continue;
          put(x + ox, y + oy, rig.px[k * 4], rig.px[k * 4 + 1], rig.px[k * 4 + 2], rig.px[k * 4 + 3]);
        }
        continue;
      }
      const I = inv(M);
      let mx = 1e9, Mx = -1e9, my = 1e9, My = -1e9;
      for (const [cx, cy] of [[b.x0, b.y0], [b.x1 + 1, b.y0], [b.x0, b.y1 + 1], [b.x1 + 1, b.y1 + 1]]) {
        const X = M[0] * cx + M[2] * cy + M[4], Y = M[1] * cx + M[3] * cy + M[5];
        mx = Math.min(mx, X); Mx = Math.max(Mx, X); my = Math.min(my, Y); My = Math.max(My, Y);
      }
      for (let Y = Math.floor(my) - 1; Y <= Math.ceil(My); Y++) for (let X = Math.floor(mx) - 1; X <= Math.ceil(Mx); X++) {
        const u = I[0] * (X + 0.5) + I[2] * (Y + 0.5) + I[4], v = I[1] * (X + 0.5) + I[3] * (Y + 0.5) + I[5];
        if (u < 0 || v < 0 || u >= rig.w || v >= rig.h) continue;
        if (clean) {
          const key = hi.keys[Math.floor(v * HI) * hi.w + Math.floor(u * HI)];
          if (!key) continue;
          const c = hi.pal[key]; if (c.m !== i) continue;
          put(X, Y, c.r, c.g, c.b, c.a);
        } else {
          const k = Math.floor(v) * rig.w + Math.floor(u);
          if (rig.mask[k] !== i || rig.px[k * 4 + 3] <= 16) continue;
          put(X, Y, rig.px[k * 4], rig.px[k * 4 + 1], rig.px[k * 4 + 2], rig.px[k * 4 + 3]);
        }
      }
    }
    return { width: OW, height: OH, data: out };
  }

  /**
   * 빈자리 메우기: 부위가 움직여서 생긴 구멍을 주변 색으로 채움.
   * 조건 = 기본자세(같은 전체 이동)에서는 그림이 있던 칸 + 지금은 비었음 + 상하좌우 r칸 안에 모두 그림이 있음(둘러싸인 구멍).
   * 바깥으로 열린 빈칸(진짜 배경)은 건드리지 않음.
   */
  function fillHoles(fr, rest, r) {
    const { width: W, height: H, data: d } = fr, rd = rest.data, todo = [];
    const dark = i => d[i] + d[i + 1] + d[i + 2] < 120;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (d[i + 3] || !rd[i + 3]) continue;
      const found = [];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let k = 1; k <= r; k++) {
          const X = x + dx * k, Y = y + dy * k;
          if (X < 0 || Y < 0 || X >= W || Y >= H) break;
          const j = (Y * W + X) * 4;
          if (d[j + 3]) { found.push(j); break; }
        }
      }
      if (found.length < 4) continue;
      // 외곽선(어두운 색)보다 안쪽 색을 우선, 가장 많이 나온 색
      const pool = found.filter(j => !dark(j)), use = pool.length ? pool : found, cnt = new Map();
      for (const j of use) { const k = d[j] << 16 | d[j + 1] << 8 | d[j + 2]; cnt.set(k, (cnt.get(k) || 0) + 1); }
      let bk = 0, bn = -1; for (const [k, n] of cnt) if (n > bn) { bn = n; bk = k; }
      todo.push(i, bk);
    }
    for (let t = 0; t < todo.length; t += 2) {
      const i = todo[t], k = todo[t + 1];
      d[i] = k >> 16; d[i + 1] = (k >> 8) & 255; d[i + 2] = k & 255; d[i + 3] = 255;
    }
    return todo.length / 2;
  }

  /**
   * 감은 눈: 눈 자리를 주변 피부색으로 덮고, 눈의 가장 어두운 색으로 가로줄 하나를 그림.
   * (따로 그림을 그리지 않아도 잠·쓰다듬기에서 눈이 감김)
   */
  function eyeInfo(rig, i, b) {
    const key = '_eye' + i;
    if (rig[key] && rig[key].rev === rig._rev) return rig[key];
    const { w, h } = rig, cnt = new Map();
    let dark = null, dl = 1e9;
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
      const k = y * w + x; if (rig.mask[k] !== i) continue;
      const l = rig.px[k * 4] + rig.px[k * 4 + 1] + rig.px[k * 4 + 2];
      if (l < dl) { dl = l; dark = [rig.px[k * 4], rig.px[k * 4 + 1], rig.px[k * 4 + 2]]; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = Y * w + X; if (rig.mask[j] === i || rig.mask[j] < 0 || rig.px[j * 4 + 3] <= 16) continue;
        if (rig.px[j * 4] + rig.px[j * 4 + 1] + rig.px[j * 4 + 2] < 120) continue;
        const c = rig.px[j * 4] << 16 | rig.px[j * 4 + 1] << 8 | rig.px[j * 4 + 2];
        cnt.set(c, (cnt.get(c) || 0) + 1);
      }
    }
    let skin = null, n = -1; for (const [c, m] of cnt) if (m > n) { n = m; skin = [c >> 16, (c >> 8) & 255, c & 255]; }
    return (rig[key] = { rev: rig._rev, dark: dark || [0, 0, 0], skin });
  }
  function drawClosedEye(rig, i, b, M, put) {
    const e = eyeInfo(rig, i, b), row = Math.round(b.y0 + (b.y1 - b.y0) * 0.6);
    const tp = (x, y) => [Math.round(M[0] * (x + 0.5) + M[2] * (y + 0.5) + M[4] - 0.5), Math.round(M[1] * (x + 0.5) + M[3] * (y + 0.5) + M[5] - 0.5)];
    const cols = new Set();
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
      if (rig.mask[y * rig.w + x] !== i) continue;
      cols.add(x);
      if (e.skin) { const [X, Y] = tp(x, y); put(X, Y, e.skin[0], e.skin[1], e.skin[2], 255); }
    }
    // 눈 하나(이어진 열)가 3칸보다 좁으면 양옆으로 1칸씩 늘려서 '감은 눈'처럼 보이게
    const xs = [...cols].sort((p, q) => p - q), line = new Set();
    for (let k = 0; k < xs.length;) {
      let j = k; while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
      const ext = xs[j] - xs[k] + 1 < 3 ? 1 : 0;
      for (let x = xs[k] - ext; x <= xs[j] + ext; x++) line.add(x);
      k = j + 1;
    }
    for (const x of line) { const [X, Y] = tp(x, row); put(X, Y, e.dark[0], e.dark[1], e.dark[2], 255); }
  }

  function bake(rig, key, opts) {
    opts = opts || {};
    refreshPivots(rig);
    const act = ACTIONS[key], A = ampOf(rig, opts.amp), n = opts.frames || act.frames;
    const still = rig.parts.map(() => ({ x: 0, y: 0, r: 0, sx: 1, sy: 1 }));
    const frames = [];
    for (let k = 0; k < n; k++) {
      const pose = poseAt(rig, key, k / n, A, opts.style), fr = renderPose(rig, pose, opts);
      if (opts.fill !== false) fillHoles(fr, renderPose(rig, { G: pose.G, P: still }, opts), Math.max(2, A + 1));
      frames.push(fr);
    }
    return { key, name: act.name, frames, ms: Math.round(act.ms / (opts.speed || 1)), loop: true };
  }

  /**
   * opts.cell = [가로, 세로]를 주면 모든 프레임을 같은 크기 칸에 넣음.
   * 발(리그 바닥 가운데)을 칸 바닥에서 opts.footMargin(기본 2)칸 위, 가로 가운데에 맞춤 → 진화 단계끼리 칸이 같아짐.
   * 펫이 칸보다 크면 필요한 최소 크기를 알려 주는 에러.
   */
  function bakeAll(rig, opts) {
    opts = opts || {};
    const keys = opts.actions || Object.keys(ACTIONS);
    const list = keys.map(k => bake(rig, k, opts));
    const pad = padOf(rig), fw = rig.w + pad * 2, fh = rig.h + pad * 2;
    const ax = Math.round(fw / 2), ay = fh - pad;
    if (!opts.cell) return { frameW: fw, frameH: fh, pad, anchor: { x: ax, y: ay }, list };
    const [cw, ch] = opts.cell, fm = opts.footMargin == null ? 2 : opts.footMargin;
    // 모든 프레임에서 그림이 차지하는 범위 (발 기준)
    let l = 1e9, r = -1e9, t = 1e9, btm = -1e9;
    for (const a of list) for (const f of a.frames) for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) if (f.data[(y * fw + x) * 4 + 3]) {
      l = Math.min(l, x - ax); r = Math.max(r, x - ax); t = Math.min(t, y - ay); btm = Math.max(btm, y - ay);
    }
    // 발보다 아래로 내려가는 부분(낫 끝 등)이 있으면 그만큼 발을 올림
    const fmE = Math.max(fm, btm + 1), cax = Math.floor(cw / 2), cay = ch - fmE;
    const fits = cax + l >= 0 && cax + r < cw && cay + t >= 0;
    if (!fits) {
      const needW = 2 * Math.max(-l, r + 1), needH = -t + fmE;
      throw new Error(`칸 ${cw}×${ch}에 안 들어가요. 움직임까지 포함해서 최소 ${needW}×${needH}이 필요해요.`);
    }
    for (const a of list) a.frames = a.frames.map(f => {
      const d = new Uint8ClampedArray(cw * ch * 4);
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
        const s = (y * fw + x) * 4; if (!f.data[s + 3]) continue;
        const X = x - ax + cax, Y = y - ay + cay, o = (Y * cw + X) * 4;
        d[o] = f.data[s]; d[o + 1] = f.data[s + 1]; d[o + 2] = f.data[s + 2]; d[o + 3] = f.data[s + 3];
      }
      return { width: cw, height: ch, data: d };
    });
    return { frameW: cw, frameH: ch, pad: fmE, anchor: { x: cax, y: cay }, list };
  }

  /** 동작별로 한 줄씩 쌓은 스프라이트 시트 + 게임용 메타데이터 */
  function sheet(baked, scale) {
    scale = scale || 1;
    const fw = baked.frameW * scale, fh = baked.frameH * scale;
    const cols = Math.max(...baked.list.map(a => a.frames.length)), rows = baked.list.length;
    const W = fw * cols, H = fh * rows, data = new Uint8ClampedArray(W * H * 4);
    baked.list.forEach((a, row) => a.frames.forEach((fr, col) => {
      for (let y = 0; y < fr.height; y++) for (let x = 0; x < fr.width; x++) {
        const s = (y * fr.width + x) * 4; if (!fr.data[s + 3]) continue;
        for (let yy = 0; yy < scale; yy++) for (let xx = 0; xx < scale; xx++) {
          const t = ((row * fh + y * scale + yy) * W + col * fw + x * scale + xx) * 4;
          data[t] = fr.data[s]; data[t + 1] = fr.data[s + 1]; data[t + 2] = fr.data[s + 2]; data[t + 3] = fr.data[s + 3];
        }
      }
    }));
    const meta = {
      format: 'dotrig-sheet', version: 2, frameWidth: fw, frameHeight: fh, scale,
      anchor: { x: baked.anchor.x * scale, y: baked.anchor.y * scale },
      actions: Object.fromEntries(baked.list.map((a, row) => [a.key, { row, frames: a.frames.length, frameMs: a.ms, loop: a.loop }]))
    };
    return { width: W, height: H, data, meta };
  }

  /* ---------- 가져오기 도우미 ---------- */
  function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
  /** 정수배로 키운 도트 이미지의 배율 찾기 (깔끔한 도트만) */
  function detectScale(d, w, h) {
    let g = 0;
    const same = (i, j) => d[i] === d[j] && d[i + 1] === d[j + 1] && d[i + 2] === d[j + 2] && d[i + 3] === d[j + 3];
    for (let y = 0; y < h; y += Math.max(1, h >> 6)) {
      let run = 1;
      for (let x = 1; x <= w; x++) { if (x < w && same((y * w + x) * 4, (y * w + x - 1) * 4)) run++; else { g = gcd(g, run); run = 1; if (g === 1) return 1; } }
    }
    for (let x = 0; x < w; x += Math.max(1, w >> 6)) {
      let run = 1;
      for (let y = 1; y <= h; y++) { if (y < h && same((y * w + x) * 4, ((y - 1) * w + x) * 4)) run++; else { g = gcd(g, run); run = 1; if (g === 1) return 1; } }
    }
    return g || 1;
  }
  /**
   * AI가 그린 도트풍 이미지의 실제 픽셀 격자(간격·시작점) 찾기.
   * 색 경계가 가장 규칙적으로 걸리는 간격을 고름. 못 찾으면 null.
   */
  function detectGrid(d, w, h, opts) {
    opts = opts || {};
    const edges = (len, other, at) => {
      const s = new Float32Array(len);
      for (let i = 0; i < len - 1; i++) {
        let n = 0;
        for (let j = 0; j < other; j += 2) {
          const a = at(i, j), b = at(i + 1, j);
          if (Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]) + Math.abs(d[a + 3] - d[b + 3]) > 120) n++;
        }
        s[i] = n;
      }
      return s;
    };
    const fit = (s, len) => {
      let mean = 0; for (let i = 0; i < len; i++) mean += s[i]; mean /= len;
      if (!mean) return null;
      // 간격마다 가장 잘 맞는 시작점의 점수
      const pMin = opts.range ? opts.range[0] : Math.max(2.5, Math.min(w, h) / 220), pMax = opts.range ? opts.range[1] : Math.min(48, Math.min(w, h) / 12), list = [];
      for (let p = pMin; p <= pMax; p += 0.02) {
        let b = { score: 0, p, ph: 0 };
        for (let ph = 0; ph < p; ph += 0.25) {
          let sum = 0, n = 0;
          for (let x = ph; x < len - 1; x += p) { sum += s[Math.round(x)]; n++; }
          const score = sum / n / mean;
          if (score > b.score) b = { score, p, ph };
        }
        list.push(b);
      }
      // 점수(경계가 격자선에 몰린 정도)는 진짜 간격의 2배·3배에서도 높게 나오고,
      // 절반 간격에서는 확 떨어짐. 그래서 점수가 충분한 후보 중 경계를 가장 많이 덮는(점수/간격) 것을 고름.
      const near = (q, r) => { let m = 0; for (const b of list) if (Math.abs(b.p - q) <= r && b.score > m) m = b.score; return m; };
      let best = null;
      for (const b of list) {
        if (b.score < (opts.range ? 1.2 : 1.55) || b.score < near(b.p, 0.3)) continue;
        if (!best || b.score / b.p > best.score / best.p) best = b;
      }
      return best;
    };
    const gx = fit(edges(w, h, (x, y) => (y * w + x) * 4), w);
    const gy = fit(edges(h, w, (y, x) => (y * w + x) * 4), h);
    if (!gx || !gy) return null;
    // 가로세로 간격은 거의 같아야 정상
    if (Math.abs(gx.p - gy.p) / Math.max(gx.p, gy.p) > 0.15) return null;
    return { px: gx.p, py: gy.p, ox: gx.ph + 1, oy: gy.ph + 1 };
  }
  /** 찾은 격자 칸마다 가장 많은 색으로 다시 찍기 */
  function gridDownsample(d, w, h, g) {
    const sx = ((g.ox % g.px) + g.px) % g.px, sy = ((g.oy % g.py) + g.py) % g.py;
    const cols = Math.floor((w - sx) / g.px), rows = Math.floor((h - sy) / g.py);
    // 시작점 앞의 자투리 칸도 포함
    const x0 = sx - g.px, y0 = sy - g.py, W = cols + 1, H = rows + 1;
    const out = new Uint8ClampedArray(W * H * 4);
    for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
      const xs = x0 + X * g.px, ys = y0 + Y * g.py;
      const cnt = new Map(); let opq = 0, tot = 0;
      for (let y = Math.ceil(ys + g.py * 0.25); y < ys + g.py * 0.75; y++) for (let x = Math.ceil(xs + g.px * 0.25); x < xs + g.px * 0.75; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4; tot++;
        if (d[i + 3] < 128) continue; opq++;
        const key = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3);
        const e = cnt.get(key); if (e) e.n++; else cnt.set(key, { n: 1, i });
      }
      if (!tot || opq * 2 < tot || !cnt.size) continue;
      let best = null; for (const e of cnt.values()) if (!best || e.n > best.n) best = e;
      const t = (Y * W + X) * 4;
      out[t] = d[best.i]; out[t + 1] = d[best.i + 1]; out[t + 2] = d[best.i + 2]; out[t + 3] = 255;
    }
    return { w: W, h: H, px: out };
  }
  /** 거의 같은 색(AI 그림의 미세한 얼룩)을 하나로 합침. 많이 쓰인 색이 대표색이 됨 */
  function quantize(px, tol) {
    tol = tol == null ? 36 : tol;
    const cnt = new Map();
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] <= 16) continue;
      const k = px[i] << 16 | px[i + 1] << 8 | px[i + 2];
      cnt.set(k, (cnt.get(k) || 0) + 1);
    }
    const pal = [], map = new Map();
    for (const [k] of [...cnt].sort((a, b) => b[1] - a[1])) {
      const r = k >> 16, g = (k >> 8) & 255, b = k & 255;
      let hit = null;
      for (const p of pal) if (Math.abs(p[0] - r) + Math.abs(p[1] - g) + Math.abs(p[2] - b) <= tol) { hit = p; break; }
      if (!hit) { hit = [r, g, b]; pal.push(hit); }
      map.set(k, hit);
    }
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] <= 16) { px[i + 3] = 0; continue; }
      const p = map.get(px[i] << 16 | px[i + 1] << 8 | px[i + 2]);
      px[i] = p[0]; px[i + 1] = p[1]; px[i + 2] = p[2]; px[i + 3] = 255;
    }
    return { px, colors: pal.length };
  }
  /** 투명 여백을 잘라내고 margin 만큼만 남김 */
  function trim(px, w, h, margin) {
    margin = margin == null ? 1 : margin;
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 16) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) return { w, h, px };
    const W = x1 - x0 + 1 + margin * 2, H = y1 - y0 + 1 + margin * 2, out = new Uint8ClampedArray(W * H * 4);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const s = (y * w + x) * 4, t = ((y - y0 + margin) * W + x - x0 + margin) * 4;
      out[t] = px[s]; out[t + 1] = px[s + 1]; out[t + 2] = px[s + 2]; out[t + 3] = px[s + 3];
    }
    return { w: W, h: H, px: out };
  }
  /** 블록마다 가장 많은 색으로 축소 (AI가 그린 '도트풍' 이미지용) */
  function downsample(d, w, h, outW, outH) {
    const out = new Uint8ClampedArray(outW * outH * 4), bx = w / outW, by = h / outH;
    for (let Y = 0; Y < outH; Y++) for (let X = 0; X < outW; X++) {
      const xs = Math.floor(X * bx), xe = Math.max(xs + 1, Math.floor((X + 1) * bx)), ys = Math.floor(Y * by), ye = Math.max(ys + 1, Math.floor((Y + 1) * by));
      // 가장자리 섞인 픽셀은 빼고 블록 안쪽 위주로 셈
      const ix = Math.floor((xe - xs) * 0.2), iy = Math.floor((ye - ys) * 0.2);
      const cnt = new Map(); let opq = 0, tot = 0;
      for (let y = ys + iy; y < ye - iy; y++) for (let x = xs + ix; x < xe - ix; x++) {
        const i = (y * w + x) * 4; tot++;
        if (d[i + 3] < 128) continue; opq++;
        const key = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3);
        const e = cnt.get(key); if (e) e.n++; else cnt.set(key, { n: 1, i });
      }
      if (opq * 2 < tot || !cnt.size) continue;
      let best = null; for (const e of cnt.values()) if (!best || e.n > best.n) best = e;
      const t = (Y * outW + X) * 4;
      out[t] = d[best.i]; out[t + 1] = d[best.i + 1]; out[t + 2] = d[best.i + 2]; out[t + 3] = 255;
    }
    return out;
  }
  /** 테두리에서 이어진 배경색 지우기 */
  function removeBackground(d, w, h, tol) {
    tol = tol == null ? 40 : tol;
    const border = [];
    for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
    const cnt = new Map();
    for (const k of border) { if (d[k * 4 + 3] < 16) continue; const key = (d[k * 4] >> 4) << 8 | (d[k * 4 + 1] >> 4) << 4 | (d[k * 4 + 2] >> 4); cnt.set(key, (cnt.get(key) || 0) + 1); }
    if (!cnt.size) return d;
    let bk = 0, bn = -1; for (const [k, n] of cnt) if (n > bn) { bn = n; bk = k; }
    let ref = null; for (const k of border) { const key = (d[k * 4] >> 4) << 8 | (d[k * 4 + 1] >> 4) << 4 | (d[k * 4 + 2] >> 4); if (key === bk) { ref = [d[k * 4], d[k * 4 + 1], d[k * 4 + 2]]; break; } }
    const near = k => d[k * 4 + 3] < 16 || Math.abs(d[k * 4] - ref[0]) + Math.abs(d[k * 4 + 1] - ref[1]) + Math.abs(d[k * 4 + 2] - ref[2]) <= tol;
    const seen = new Uint8Array(w * h), st = border.filter(near);
    for (const k of st) seen[k] = 1;
    while (st.length) {
      const k = st.pop(); d[k * 4 + 3] = 0;
      const x = k % w, y = (k / w) | 0;
      for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1])
        if (n >= 0 && !seen[n] && near(n)) { seen[n] = 1; st.push(n); }
    }
    return d;
  }

  /**
   * 그림 → 리그용 픽셀 (편집기·MCP 공용).
   * size: 긴 쪽 픽셀 수 직접 지정(0/없음 = 자동). 자동이면 정수배 도트 → 원래 크기, 큰 AI 그림 → 도트 칸 찾기, 실패하면 64px.
   */
  function prepareImage(d, w, h, opts) {
    opts = opts || {};
    let out, how, g = null, clean = false;
    const s = detectScale(d, w, h), fit = n => { const k = n / Math.max(w, h); const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)); return { w: W, h: H, px: downsample(d, w, h, W, H) }; };
    if (opts.size) { out = fit(opts.size); how = `긴 쪽 ${opts.size}px로 줄였어요`; }
    else if (s > 1) { out = { w: Math.floor(w / s), h: Math.floor(h / s) }; out.px = downsample(d, w, h, out.w, out.h); how = `${s}배로 키운 도트라 원래 크기로 줄였어요`; clean = true; }
    else if (Math.max(w, h) > 160 && (g = detectGrid(d, w, h))) { out = gridDownsample(d, w, h, g); how = `그림 속 도트 한 칸(약 ${g.px.toFixed(1)}px)을 찾아 칸마다 한 픽셀로 다시 찍었어요`; }
    else if (Math.max(w, h) > 160) { out = fit(64); how = '도트 칸을 못 찾아서 64px로 줄였어요'; }
    else { out = { w, h, px: new Uint8ClampedArray(d) }; how = '원본 크기 그대로예요'; }
    if (!clean && (out.w !== w || out.h !== h) && opts.colorTolerance !== 0) quantize(out.px, opts.colorTolerance == null ? 24 : opts.colorTolerance);
    // 칸을 절반 크기로 잘못 찾았으면 결과가 다시 정수배 도트가 됨 → 한 번 더 줄임
    if (g) {
      const s2 = detectScale(out.px, out.w, out.h);
      if (s2 > 1) { const W = Math.floor(out.w / s2), H = Math.floor(out.h / s2); out = { w: W, h: H, px: downsample(out.px, out.w, out.h, W, H) }; how += ` (${s2}배로 한 번 더 정리)`; }
    }
    if (opts.removeBackground !== false) removeBackground(out.px, out.w, out.h, 40);
    out = trim(out.px, out.w, out.h, 2);
    // 진화 단계별 크기: 그림 자체의 높이(여백 제외)를 opts.height px로 맞춤
    if (opts.height && Math.abs(out.h - 4 - opts.height) > 0) {
      const k = opts.height / (out.h - 4), W = Math.max(1, Math.round((out.w - 4) * k));
      const inner = trim(out.px, out.w, out.h, 0), px = downsample(inner.px, inner.w, inner.h, W, opts.height);
      out = trim(px, W, opts.height, 2);
      how += ` → 키 ${opts.height}px로 맞춤`;
    }
    return { w: out.w, h: out.h, px: out.px, how };
  }

  /**
   * 한 장에 여러 마리(예: 진화 3단계)가 가로로 놓인 그림을 나눔.
   * 빈 세로줄로 덩어리를 찾고, 좁은 틈(gap 칸 미만)은 같은 몬스터로 묶음(낫·검 같은 떨어진 장식).
   * count를 주면 가장 좁은 틈부터 합쳐 그 수로 맞춤. cuts(가로 좌표들)를 주면 그 위치에서 자름.
   * 결과: [{ x0, x1, w, h, px }] 왼쪽부터 — 같은 도트 격자라 크기 비율이 그대로 유지됨.
   */
  function splitSheet(px, w, h, opts) {
    opts = opts || {};
    const colHas = x => { for (let y = 0; y < h; y++) if (px[(y * w + x) * 4 + 3] > 16) return true; return false; };
    let ranges = [];
    if (opts.cuts && opts.cuts.length) {
      const c = [0, ...opts.cuts.slice().sort((a, b) => a - b), w];
      for (let i = 0; i < c.length - 1; i++) ranges.push([c[i], c[i + 1] - 1]);
    } else {
      let s = -1;
      for (let x = 0; x <= w; x++) {
        const has = x < w && colHas(x);
        if (has && s < 0) s = x;
        if (!has && s >= 0) { ranges.push([s, x - 1]); s = -1; }
      }
      const gapMin = opts.gap == null ? Math.max(3, Math.round(w / 60)) : opts.gap;
      for (let i = 0; i < ranges.length - 1;) {
        if (ranges[i + 1][0] - ranges[i][1] - 1 < gapMin) { ranges[i][1] = ranges[i + 1][1]; ranges.splice(i + 1, 1); } else i++;
      }
      // 아주 작은 부스러기(점 몇 개)는 가까운 쪽에 붙임
      const area = r => { let n = 0; for (let x = r[0]; x <= r[1]; x++) for (let y = 0; y < h; y++) if (px[(y * w + x) * 4 + 3] > 16) n++; return n; };
      for (let i = 0; i < ranges.length && ranges.length > 1;) {
        if (area(ranges[i]) < 12) { const j = i === 0 ? 1 : i - 1; ranges[j] = [Math.min(ranges[i][0], ranges[j][0]), Math.max(ranges[i][1], ranges[j][1])]; ranges.splice(i, 1); } else i++;
      }
      if (opts.count) {
        while (ranges.length > opts.count) {
          let k = 0, best = 1e9;
          for (let i = 0; i < ranges.length - 1; i++) { const g = ranges[i + 1][0] - ranges[i][1]; if (g < best) { best = g; k = i; } }
          ranges[k][1] = ranges[k + 1][1]; ranges.splice(k + 1, 1);
        }
        if (ranges.length < opts.count) throw new Error(`몬스터를 ${ranges.length}마리밖에 못 찾았어요 (${opts.count}마리 필요). 서로 붙어 있으면 cuts로 자를 위치를 알려 주세요.`);
      }
    }
    return ranges.map(([x0, x1]) => {
      const W = x1 - x0 + 1, out = new Uint8ClampedArray(W * h * 4);
      for (let y = 0; y < h; y++) for (let x = x0; x <= x1; x++) {
        const s = (y * w + x) * 4, t = (y * W + x - x0) * 4;
        out[t] = px[s]; out[t + 1] = px[s + 1]; out[t + 2] = px[s + 2]; out[t + 3] = px[s + 3];
      }
      const tr = trim(out, W, h, 2);
      // 바닥선 정보: 원래 그림에서 발(맨 아래 픽셀) 높이
      let bottom = -1; for (let y = h - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < W; x++) if (out[(y * W + x) * 4 + 3] > 16) { bottom = y; break; }
      return { x0, x1, bottom, w: tr.w, h: tr.h, px: tr.px };
    });
  }

  /**
   * 여러 마리가 그려진 그림 한 장 → 마리별 도트 픽셀.
   * AI 그림은 마리마다 도트 크기가 조금씩 다르게(또는 2배로) 잡히므로,
   * 가장 작은 도트 크기를 공통 기준으로 삼고 마리마다 그 근처에서 격자를 다시 찾음 → 진화 단계 크기 비율이 유지됨.
   */
  function prepareSheet(d, w, h, opts) {
    opts = opts || {};
    const raw = new Uint8ClampedArray(d);
    if (opts.removeBackground !== false) removeBackground(raw, w, h, 40);
    const pieces = splitSheet(raw, w, h, { count: opts.count, cuts: opts.cuts, gap: opts.gap == null ? Math.max(12, Math.round(w / 100)) : opts.gap });
    // 깔끔한 정수배 도트(모든 마리)면 격자 찾기 없이 그 배율로 줄이고 색은 그대로 둠
    const inner = pieces.map(q => trim(q.px, q.w, q.h, 0)), scales = inner.map(q => detectScale(q.px, q.w, q.h));
    if (scales.every(v => v > 1)) {
      const S0 = scales.reduce(gcd);
      if (S0 > 1) return inner.map((q, i) => { const W = Math.round(q.w / S0), H = Math.round(q.h / S0), t = trim(downsample(q.px, q.w, q.h, W, H), W, H, 2); return { w: t.w, h: t.h, px: t.px, how: `${i + 1}번: ${S0}배 도트를 원래 크기로` }; });
    }
    const grids = pieces.map(q => detectGrid(q.px, q.w, q.h));
    const pitches = grids.filter(Boolean).map(g => (g.px + g.py) / 2);
    let how;
    if (!pitches.length) {
      // 격자를 못 찾으면 가장 큰 마리를 64px로 맞추는 같은 비율로 모두 축소
      const k = 64 / Math.max(...pieces.map(q => q.h));
      how = '도트 칸을 못 찾아서 같은 비율로 줄였어요';
      return pieces.map(q => { const W = Math.max(1, Math.round(q.w * k)), H = Math.max(1, Math.round(q.h * k)), px = downsample(q.px, q.w, q.h, W, H); if (opts.colorTolerance !== 0) quantize(px, opts.colorTolerance == null ? 24 : opts.colorTolerance); const t = trim(px, W, H, 2); return { w: t.w, h: t.h, px: t.px, how }; });
    }
    const P = opts.pitch || Math.min(...pitches);
    return pieces.map((q, i) => {
      const g = detectGrid(q.px, q.w, q.h, { range: [P * 0.85, P * 1.15] }) || { px: P, py: P, ox: 0, oy: 0 };
      const r = gridDownsample(q.px, q.w, q.h, g);
      if (opts.colorTolerance !== 0) quantize(r.px, opts.colorTolerance == null ? 24 : opts.colorTolerance);
      const t = trim(r.px, r.w, r.h, 2);
      return { w: t.w, h: t.h, px: t.px, how: `${i + 1}번: 도트 한 칸 약 ${g.px.toFixed(1)}px (공통 기준 ${P.toFixed(1)}px)` };
    });
  }

  /* ---------- 저장 / 불러오기 ---------- */
  const toB64 = bytes => {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const fromB64 = str => {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(str, 'base64'));
    const s = atob(str), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u;
  };
  function serialize(rig) {
    return JSON.stringify({
      format: 'dotrig', version: 2, w: rig.w, h: rig.h, template: rig.template, view: rig.view, facing: rig.facing, seq: rig._seq,
      parts: rig.parts, px: toB64(new Uint8Array(rig.px.buffer)), mask: toB64(new Uint8Array(rig.mask.buffer))
    });
  }
  function deserialize(text) {
    const o = typeof text === 'string' ? JSON.parse(text) : text;
    if (o.format !== 'dotrig') throw new Error('dotrig 리그 파일이 아니에요');
    const rig = createRig(o.w, o.h, fromB64(o.px));
    const m = fromB64(o.mask); rig.mask = new Int16Array(m.buffer.slice(m.byteOffset, m.byteOffset + m.byteLength));
    Object.assign(rig, { template: o.template, view: o.view, facing: o.facing || 1, parts: o.parts, _seq: o.seq || o.parts.length });
    touch(rig);
    return rig;
  }

  return {
    version: '2.0.0', ROLES, COLORS, TEMPLATES, ACTIONS,
    createRig, addPart, removePart, touch, bboxes, contentBox, defaultPivot, refreshPivots, autoSplit,
    poseAt, renderPose, fillHoles, bake, bakeAll, sheet,
    detectScale, detectGrid, gridDownsample, downsample, removeBackground, trim, quantize, prepareImage, splitSheet, prepareSheet, serialize, deserialize
  };
});

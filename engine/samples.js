/* 편집기·테스트용 샘플 도안 (문자 한 개 = 픽셀 한 개) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DotRigSamples = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const S = {
    cat: {
      name: '고양이', template: 'quadruped', facing: 1,
      pal: { o: '#3a2a35', c: '#f0a35e', w: '#fff3e0', k: '#2b2140', p: '#e8838f' },
      rows: [
        '.................o....o.',
        '................oco..oco',
        '..o.............occoocco',
        '.oco............occcccco',
        '.oco............ockcckco',
        '.oco.ooooooooooooccpccco',
        '..ocoocccccccccccowwwwo.',
        '...occccccccccccccooooo.',
        '...occcccccccccccco.....',
        '...ocwwwwwwwwwwwcco.....',
        '...occwwwwwwwwwwcco.....',
        '....ooooooooooooooo.....',
        '.....cc.cc...cc.cc......',
        '.....cc.cc...cc.cc......',
        '.....cc.cc...cc.cc......',
        '.....ww.ww...ww.ww......'
      ]
    },
    human: {
      name: '사람', template: 'biped', facing: 1,
      pal: { h: '#5a3a2e', s: '#f2c39b', k: '#2b2140', m: '#c8606a', b: '#4d7cc7', p: '#3b3b58', f: '#1f1d26' },
      rows: ['....hhhhhhhh....', '...hhhhhhhhhh...', '...hssssssssh...', '...hssssssssh...', '...hskssssksh...', '...hssssssssh...', '....sssmmsss....', '.....ssssss.....', '......ssss......', '...bbbbbbbbbb...', '..bbbbbbbbbbbb..', '..bb.bbbbbb.bb..', '..bb.bbbbbb.bb..', '..bb.bbbbbb.bb..', '..ss.bbbbbb.ss..', '..ss.pppppp.ss..', '.....pppppp.....', '.....pppppp.....', '.....pp..pp.....', '.....pp..pp.....', '.....pp..pp.....', '.....pp..pp.....', '....fff..fff....', '....fff..fff....']
    },
    slime: {
      name: '슬라임', template: 'slime', facing: 1,
      pal: { o: '#1d5c4a', g: '#5fd6a4', l: '#b8f5d8', k: '#173b30' },
      rows: [
        '.......oooooo.......',
        '.....ooggggggoo.....',
        '....oglggggggggo....',
        '...ogllgggggggggo...',
        '..oggllggggggggggo..',
        '..oggggggggggggggo..',
        '.ogggggkggggkgggggo.',
        '.ogggggkggggkgggggo.',
        '.oggggggggggggggggo.',
        'oggggggggggggggggggo',
        'oggggggggggggggggggo',
        'oggggggggggggggggggo',
        '.oggggggggggggggggo.',
        '..oooooooooooooooo..'
      ]
    }
  };
  function toPixels(s) {
    const h = s.rows.length, w = Math.max(...s.rows.map(r => r.length)), px = new Uint8ClampedArray(w * h * 4);
    s.rows.forEach((r, y) => [...r].forEach((ch, x) => {
      const c = s.pal[ch]; if (!c) return;
      const v = parseInt(c.slice(1), 16), i = (y * w + x) * 4;
      px[i] = v >> 16; px[i + 1] = (v >> 8) & 255; px[i + 2] = v & 255; px[i + 3] = 255;
    }));
    return { w, h, px };
  }
  return { list: S, toPixels };
});

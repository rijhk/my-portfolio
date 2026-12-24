/* ============================================================================
 * 潮蚀回廊 · TIDE CORRIDOR — 界面层（v2.0）
 * 只负责「看」与「摸」：四屏切换、canvas 棋盘、面板、弹窗、存档、音效
 * 规则全部在 js/engine.js；本文件不修改任何战斗数值
 * ========================================================================== */
(function () {
  'use strict';

  const D = window.TC_DATA, E = window.TC_ENGINE, CFG = D.CONFIG;
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  const TAU = Math.PI * 2;
  const clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  const lerp = function (a, b, t) { return a + (b - a) * t; };

  const SAVE_KEY = 'tide_corridor_v2_save';
  const game = E.createEngine({ rng: Math.random });

  const FC = { white: '#E4DCC8', salt: '#E0A94F', lamp: '#64C7CE', heretic: '#B07CD6' };
  const FLAG_GLYPH = { blind: '熄', repair: '补', horn: '号', tide: '退' };
  const FLAG_GLYPH_BADGE = { blind: '熄', repair: '补', horn: '号', tide: '退' };
  const FEATURE_NOTE = {
    swarm: '成群：幼体潮下的混在波次里，血薄但跑得快，单体输出不够会漏人。',
    mirror: '同构：潮下的会照着你场上人口最多的职业成形——你带什么，它们就变成什么。',
    ranged: '远岸的矛：每波有一半是掷矛手，站在远处投矛，别让防线断档。',
  };
  const STAR_NOTE = '★★★ 三星：生命 ×2.6，攻击 ×2.4';

  const ui = {
    screen: 'scr-title',
    sel: null,            // { src:'bench'|'board'|'equip', idx|tile }
    modal: null,          // { kind, data }
    confirmCb: null,
    tideT: 0, tideOn: false,
    prepT: 0,
    battleAcc: 0,
    resultDelay: 0, resultShown: false,
    battleRef: null,      // 已渲染战斗面板对应的 battle 对象
    seenLog: 0, liveT: 0,
    lastFlooded: null,
    hoverTile: -1,
    bannerTimer: 0,
  };

  function st() { return game.state; }
  function min(a, b) { return a < b ? a : b; }
  function max(a, b) { return a > b ? a : b; }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  /* ==========================================================================
   * 音效：全部用 WebAudio 现场合成，不加载任何音频文件
   * ======================================================================== */
  const Sfx = (function () {
    let ac = null, master = null, noiseBuf = null, ambStarted = false, enabled = true, ambGain = null;

    function ensure() {
      if (ac) { if (ac.state === 'suspended') { try { ac.resume(); } catch (e) {} } return true; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try {
        ac = new AC();
        master = ac.createGain(); master.gain.value = enabled ? 0.55 : 0; master.connect(ac.destination);
        const len = Math.floor(ac.sampleRate * 2);
        noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
        const d = noiseBuf.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = clamp(last * 3.2, -1, 1); }
      } catch (e) { ac = null; return false; }
      startAmb();
      return true;
    }

    function startAmb() {
      if (ambStarted || !ac) return;
      ambStarted = true;
      try {
        const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
        const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 340; lp.Q.value = 0.6;
        const g = ac.createGain(); g.gain.value = 0.075; ambGain = g;
        const lfo = ac.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.12;
        const lg = ac.createGain(); lg.gain.value = 0.035; lfo.connect(lg); lg.connect(g.gain);
        const lfo2 = ac.createOscillator(); lfo2.frequency.value = 0.085;
        const lg2 = ac.createGain(); lg2.gain.value = 140; lfo2.connect(lg2); lg2.connect(lp.frequency);
        src.connect(lp); lp.connect(g); g.connect(master);
        src.start(0); lfo.start(0); lfo2.start(0);
      } catch (e) {}
    }

    function tone(freq, dur, type, vol, when, slideTo) {
      if (!ac) return;
      const t0 = ac.currentTime + (when || 0);
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(master);
      o.start(t0); o.stop(t0 + dur + 0.04);
    }

    function noise(dur, vol, f0, f1, type, when, q) {
      if (!ac || !noiseBuf) return;
      const t0 = ac.currentTime + (when || 0);
      const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
      const f = ac.createBiquadFilter(); f.type = type || 'lowpass'; f.Q.value = q || 0.9;
      f.frequency.setValueAtTime(f0, t0);
      if (f1) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t0 + dur);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.04, dur * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f); f.connect(g); g.connect(master);
      s.start(t0, Math.random()); s.stop(t0 + dur + 0.06);
    }

    function arp(notes, step, dur, type, vol) {
      notes.forEach(function (f, i) { tone(f, dur, type || 'triangle', vol || 0.11, i * step); });
    }

    const K = {
      click: function () { tone(540, 0.06, 'triangle', 0.1); },
      open: function () { tone(392, 0.08, 'sine', 0.1); tone(587, 0.1, 'sine', 0.08, 0.05); },
      buy: function () { tone(740, 0.07, 'square', 0.05); tone(988, 0.11, 'square', 0.05, 0.06); },
      sell: function () { tone(620, 0.1, 'triangle', 0.1, 0, 360); },
      refresh: function () { noise(0.26, 0.1, 2600, 600, 'bandpass', 0, 1.2); },
      place: function () { noise(0.09, 0.26, 260, 90, 'lowpass'); tone(96, 0.09, 'sine', 0.2); },
      star: function () { arp([523, 659, 784, 1047], 0.07, 0.22, 'triangle', 0.12); },
      hit: function () { noise(0.07, 0.16, 900, 200, 'lowpass'); tone(140, 0.06, 'square', 0.045); },
      bell: function () { tone(660, 0.9, 'sine', 0.15); tone(990, 0.6, 'sine', 0.05, 0.01); tone(1320, 0.35, 'sine', 0.025, 0.02); },
      leak: function () { noise(0.32, 0.3, 420, 80, 'lowpass'); tone(72, 0.36, 'sine', 0.28, 0, 44); },
      tide: function () { noise(1.5, 0.34, 170, 1000, 'bandpass', 0, 0.7); noise(1.7, 0.22, 1100, 150, 'bandpass', 0.3, 0.7); tone(58, 1.2, 'sine', 0.16, 0, 40); },
      win: function () { arp([392, 523, 659, 784, 1047], 0.11, 0.5, 'triangle', 0.11); },
      lose: function () { arp([294, 247, 196, 147], 0.17, 0.6, 'sine', 0.13); noise(1.2, 0.2, 500, 80, 'lowpass', 0.1); },
      fail: function () { tone(190, 0.16, 'sawtooth', 0.05, 0, 120); },
    };

    return {
      unlock: function () { if (enabled) ensure(); },
      setEnabled: function (b) { enabled = !!b; if (b) ensure(); if (master) master.gain.value = b ? 0.55 : 0; },
      isEnabled: function () { return enabled; },
      play: function (kind, soundOn) {
        if (soundOn === false || !enabled) return;
        if (!ensure()) return;
        const fn = K[kind]; if (fn) { try { fn(); } catch (e) {} }
      },
    };
  })();

  /* ==========================================================================
   * 小工具：toast / 提示条
   * ======================================================================== */
  let toastTimer = 0;
  function toast(msg, bad) {
    const el = $('#toast'); if (!el || !msg) return;
    el.textContent = msg;
    el.classList.toggle('bad', !!bad);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  function starDots(n) {
    let s = '';
    for (let i = 0; i < n; i++) s += '<i class="s' + n + '"></i>';
    return s;
  }

  /* ==========================================================================
   * 存档
   * ======================================================================== */
  function readSave() {
    try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); return (s && s.v === 2) ? s : null; } catch (e) { return null; }
  }
  function writeSave(snap) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(snap)); } catch (e) {} }

  /** 只在「关卡开始（潮水刚退到本关位置）」时存档：读档后从本关开头继续 */
  function checkpoint() {
    const s = st();
    if (s.phase !== 'tide' && s.phase !== 'ending') return;
    const snap = game.serialize();
    if (s.phase === 'tide') snap.carry = clamp(s.gold - CFG.startGold, 0, CFG.carryCap);
    snap.savedAt = Date.now();
    writeSave(snap);
  }
  function saveSound() {
    const snap = readSave();
    if (snap) { snap.sound = Sfx.isEnabled(); writeSave(snap); }
  }

  /* ==========================================================================
   * 屏幕切换
   * ======================================================================== */
  function showScreen(id) {
    ui.screen = id;
    $$('.screen').forEach(function (s) { s.classList.toggle('active', s.id === id); });
  }

  function refreshTitle() {
    const sv = readSave();
    const btn = $('#btn-continue');
    if (sv && sv.done && sv.done.length) {
      btn.classList.remove('hidden');
      btn.textContent = sv.done.indexOf(20) >= 0 ? '继续航行 · 终幕' : '继续航行 · 第 ' + (sv.level || 1) + ' 关';
      $('#btn-new').textContent = '重新开始';
    } else {
      btn.classList.add('hidden');
      $('#btn-new').textContent = '新的航行';
    }
  }

  /* ==========================================================================
   * 回廊图
   * ======================================================================== */
  function renderMap() {
    const s = st();
    const done = s.done, fl = s.flawless;
    $('#map-progress').textContent = '已通过 ' + done.size + ' / 20 关 · 无伤 ' + fl.size + ' 关';
    const hasEnding = done.has(20);
    $('#map-gold').innerHTML = hasEnding ? '<button class="btn primary" data-act="to-ending">终 幕 →</button>' : '';

    let next = 0;
    for (let n = 1; n <= 20; n++) { if (!done.has(n) && n <= s.maxUnlocked) { next = n; break; } }

    const cn = ['第 一 章', '第 二 章', '第 三 章', '第 四 章'];
    let html = '';
    D.CHAPTERS.forEach(function (ch, ci) {
      let nodes = '';
      for (let k = 0; k < 5; k++) {
        const lv = D.LEVELS[ci * 5 + k];
        const locked = lv.n > s.maxUnlocked;
        const isDone = done.has(lv.n);
        const cls = ['node'];
        if (lv.boss) cls.push('boss');
        if (isDone) cls.push('done');
        if (done.has(lv.n) && fl.has(lv.n)) cls.push('flawless');
        if (locked) cls.push('locked');
        if (lv.n === next) cls.push('cur');
        let mark = '未解锁';
        if (isDone) mark = fl.has(lv.n) ? '✦ 无伤' : '✓ 已过';
        else if (!locked) mark = lv.n === next ? '可挑战' : '可重打';
        nodes += '<button class="' + cls.join(' ') + '" ' + (locked ? 'disabled' : 'data-act="enter-level" data-n="' + lv.n + '"') + '>' +
          '<span class="node-no">' + pad2(lv.n) + '</span>' +
          '<span class="node-body"><span class="node-title">' + lv.title + '</span>' +
          '<span class="node-meta">' + lv.tiles + ' 石板 · 人口 ' + lv.pop + ' · ' + lv.waves.length + ' 波' + (lv.boss ? ' · 关底' : '') + '</span></span>' +
          '<span class="node-mark">' + mark + '</span></button>';
      }
      html += '<section class="chap"><div class="chap-bg" style="background-image:url(\'' + ch.bg + '\')"></div>' +
        '<div class="chap-head"><div class="chap-no">' + cn[ci] + '</div><div class="chap-name">' + ch.name + '</div><div class="chap-poem">' + ch.poem + '</div></div>' +
        '<div class="chap-nodes">' + nodes + '</div></section>';
    });
    $('#map-chapters').innerHTML = html;
  }

  /* ==========================================================================
   * 结局
   * ======================================================================== */
  const ENDING_TEXT = {
    lamp: '你把锚灯从铁钩上摘下来，递给身边那个最年轻的人。他接过去的时候手抖了一下，灯焰晃了晃，没有灭。你留在最后五块石板上，听着潮水一寸一寸地涨上来。你记住了它们的顺序：先是靠海的那一列，然后是第二列。',
    sell: '你把剩下的五个名字写在盐纸上，卖给了渡口出价最高的人。买主付了钱，把纸折好，放进盔甲的内衬里，像放一张旧船票。你数了数盐币，比来时多了很多。你没有回头。',
    write: '你借着一夜的灯，把二十关里所有被潮水收走的名字抄了一遍：石板、渡口、还有那些站在石板上又退回待渡棚的人。纸不够，你写在衣襟上。潮水再来的时候，你带着它们一起走进雾里。',
    enter: '你脱掉盔甲，走进水里，像走进一扇没有门的屋子。水没有你想的那么冷。你听见岸上有人念你的名字，念得很慢，像在等你想起来。你想起来了。你回来了——只是换了一个方向。',
  };

  function renderEnding() {
    const s = st();
    const grid = $('#ending-grid');
    grid.innerHTML = D.ENDINGS.map(function (e) {
      return '<button class="ecard ' + (s.endingChoice === e.key ? 'sel' : '') + '" data-act="pick-ending" data-key="' + e.key + '">' +
        '<div class="eact">' + e.act + '</div><div class="efac">' + e.faction + '</div><p>' + e.deed + '。</p></button>';
    }).join('');
    const epi = $('#ending-epi');
    if (!s.endingChoice) {
      epi.innerHTML = '二十关走完，最后五块石板还在。你清点了名字：灯还亮着，盐币也还剩一些。<br>接下来怎么做，没有人替你决定——<b>选一个结局，把这段航行收尾。</b>';
      return;
    }
    const e = D.ENDINGS.filter(function (x) { return x.key === s.endingChoice; })[0];
    epi.innerHTML = '……' + ENDING_TEXT[e.key] + '<br><br><b>「' + e.line + '」</b> —— ' + e.faction + ' · ' + e.act +
      '<br><span style="color:rgba(232,226,212,.45);font-size:.86em">通关 ' + s.done.size + '/20 关 · 无伤 ' + s.flawless.size + ' 关 · 这一周目到此结束</span>';
  }

  /* ==========================================================================
   * Canvas 棋盘：水、石板、潮位、灯笼、棋子、敌人、飘字
   * ======================================================================== */
  const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",Georgia,serif';
  const cv = document.getElementById('board');
  const ctx = cv.getContext('2d');
  const ART = {};
  ['squire', 'merc', 'archer', 'monk', 'assassin', 'guixu'].forEach(function (a) {
    const im = new Image(); im.src = 'assets/chars/head_' + a + '.jpg'; ART[a] = im;
  });
  const EQ_IMG = {};
  D.EQUIPS.forEach(function (e) { const im = new Image(); im.src = e.img; EQ_IMG[e.id] = im; });

  let W = 0, H = 0, DPR = 1, GEO = null, NOW = 0;

  /* 潮水吞格顺序的名次（用于海啸动画逐个下沉） */
  const FLOOD_RANK = {};
  E.FLOOD_ORDER.forEach(function (idx, k) { FLOOD_RANK[idx] = k; });

  /* 每块石板的裂纹（固定随机，不随帧变化） */
  const TILE_DECOR = (function () {
    let a = 20261224;
    function r() { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
    const out = [];
    for (let i = 0; i < E.CELLS; i++) {
      const cracks = [];
      const n = 1 + Math.floor(r() * 2.99);
      for (let k = 0; k < n; k++) {
        let u = (r() - 0.5) * 1.1, v = (r() - 0.5) * 1.0;
        let ang = r() * TAU;
        const pts = [[u, v]];
        const steps = 2 + Math.floor(r() * 2);
        for (let j = 0; j < steps; j++) {
          ang += (r() - 0.5) * 1.3;
          const len = 0.16 + r() * 0.2;
          u = clamp(u + Math.cos(ang) * len, -0.72, 0.72);
          v = clamp(v + Math.sin(ang) * len * 1.05, -0.7, 0.7);
          pts.push([u, v]);
        }
        cracks.push(pts);
      }
      out.push(cracks);
    }
    return out;
  })();

  function resizeCanvas() {
    const host = $('#stage'); if (!host) return;
    const r = host.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) return;
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = Math.round(r.width); H = Math.round(r.height);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const dx = W / 10.05;
    const topPad = clamp(H * 0.118, 42, 94), botPad = clamp(H * 0.075, 24, 60);
    const dy = (H - topPad - botPad) / E.ROWS;
    GEO = {
      dx: dx, dy: dy,
      x0: 1.56 * dx, y0: topPad + dy * 0.5,
      rx: dx * 0.445, ry: Math.min(dy * 0.415, dx * 0.50),
    };
  }

  function SX(x) { return GEO.x0 + x * GEO.dx; }
  function SY(row) { return GEO.y0 + row * GEO.dy; }
  function shoreCol() {
    const s = st(); let shore = 0;
    for (let i = 0; i < E.CELLS; i++) { if (s.flooded.has(i)) continue; const c = i % E.COLS; if (c > shore) shore = c; }
    return shore;
  }

  function hexPath(cx, cy, rx, ry) {
    ctx.beginPath();
    ctx.moveTo(cx + rx, cy);
    ctx.lineTo(cx + rx * 0.5, cy + ry);
    ctx.lineTo(cx - rx * 0.5, cy + ry);
    ctx.lineTo(cx - rx, cy);
    ctx.lineTo(cx - rx * 0.5, cy - ry);
    ctx.lineTo(cx + rx * 0.5, cy - ry);
    ctx.closePath();
  }

  /* ---------------------------------------------------------------- 水 */
  function drawWater(t) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0B262E'); g.addColorStop(0.45, '#0D2F37'); g.addColorStop(1, '#06171C');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 15; i++) {
      const baseY = (i + 0.5) / 15 * H + Math.sin(t * 0.32 + i * 1.7) * 7;
      const amp = 5 + (i % 3) * 3.2, k = 0.0075 + (i % 4) * 0.0013, sp = 0.42 + (i % 5) * 0.1;
      ctx.beginPath();
      for (let x = -24; x <= W + 24; x += 20) {
        const y = baseY + Math.sin(x * k + t * sp + i) * amp + Math.sin(x * k * 2.3 - t * sp * 0.7 + i * 2) * amp * 0.35;
        if (x === -24) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(140,220,228,0.065)' : 'rgba(70,150,165,0.055)';
      ctx.lineWidth = i % 3 === 0 ? 1.7 : 1;
      ctx.stroke();
    }
    ctx.restore();
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.28, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,6,8,0.7)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }

  /* -------------------------------------------------------------- 灯笼 */
  function drawLantern(t, lampR) {
    const lx = SX(-1.02), ly = SY(1.5) - GEO.dy * 0.04;
    const glow = 0.35 + 0.65 * lampR;
    const fl = 0.88 + 0.12 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1.2) + (lampR < 0.4 ? 0.14 * Math.sin(t * 13) : 0);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const hr = GEO.dx * (0.72 + 0.5 * lampR) * fl;
    const hg = ctx.createRadialGradient(lx, ly, 0, lx, ly, hr);
    hg.addColorStop(0, 'rgba(255,216,144,' + (0.6 * glow) + ')');
    hg.addColorStop(0.38, 'rgba(240,150,70,' + (0.26 * glow) + ')');
    hg.addColorStop(1, 'rgba(240,150,70,0)');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(lx, ly, hr, 0, TAU); ctx.fill();
    ctx.restore();

    const bw = Math.max(18, GEO.dx * 0.30);
    // 木杆与底座
    ctx.save();
    ctx.strokeStyle = '#3D2B1D'; ctx.lineWidth = Math.max(3, GEO.dx * 0.05); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(lx, ly + bw * 0.55); ctx.lineTo(lx, ly + GEO.dy * 0.92); ctx.stroke();
    ctx.fillStyle = '#2A1D13';
    ctx.beginPath(); ctx.ellipse(lx, ly + GEO.dy * 0.92, bw * 0.5, bw * 0.16, 0, 0, TAU); ctx.fill();
    // 灯罩
    ctx.beginPath();
    ctx.moveTo(lx - bw * 0.40, ly - bw * 0.48); ctx.lineTo(lx + bw * 0.40, ly - bw * 0.48);
    ctx.lineTo(lx + bw * 0.54, ly + bw * 0.50); ctx.lineTo(lx - bw * 0.54, ly + bw * 0.50); ctx.closePath();
    const lg = ctx.createLinearGradient(lx, ly - bw * 0.5, lx, ly + bw * 0.5);
    const ga = 0.4 + 0.6 * lampR;
    lg.addColorStop(0, 'rgba(255,220,140,' + ga + ')'); lg.addColorStop(1, 'rgba(206,98,38,' + ga + ')');
    ctx.fillStyle = lg; ctx.fill();
    ctx.strokeStyle = '#22130A'; ctx.lineWidth = 2; ctx.stroke();
    // 顶盖
    ctx.beginPath(); ctx.moveTo(lx - bw * 0.58, ly - bw * 0.48); ctx.lineTo(lx, ly - bw * 0.86); ctx.lineTo(lx + bw * 0.58, ly - bw * 0.48); ctx.closePath();
    ctx.fillStyle = '#2B1A0F'; ctx.fill();
    // 灯芯
    ctx.beginPath(); ctx.ellipse(lx, ly + bw * 0.08, bw * 0.15, bw * 0.27 * fl, 0, 0, TAU);
    ctx.fillStyle = 'rgba(255,246,220,' + (0.45 + 0.55 * lampR) + ')'; ctx.fill();
    ctx.restore();
  }

  /* -------------------------------------------------------------- 石板 */
  function drawTileRing(cx, cy, color, lw, alpha) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    hexPath(cx, cy, GEO.rx * 1.045, GEO.ry * 1.05);
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.shadowColor = color; ctx.shadowBlur = 12; ctx.stroke();
    ctx.restore();
  }

  function drawDryTile(idx, col, row, cx, cy, t, shore, selected) {
    const rx = GEO.rx, ry = GEO.ry;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.58)'; ctx.shadowBlur = Math.max(7, GEO.dx * 0.11); ctx.shadowOffsetY = Math.max(3, GEO.dy * 0.035);
    hexPath(cx, cy, rx, ry);
    const g = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
    g.addColorStop(0, '#6E7570'); g.addColorStop(0.36, '#525F5E'); g.addColorStop(0.74, '#3A494D'); g.addColorStop(1, '#28373C');
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();

    // 上表面倒角
    hexPath(cx, cy - ry * 0.05, rx * 0.84, ry * 0.78);
    ctx.strokeStyle = 'rgba(232,226,212,0.15)'; ctx.lineWidth = 1.2; ctx.stroke();

    // 裂纹
    const cracks = TILE_DECOR[idx];
    ctx.save();
    ctx.strokeStyle = 'rgba(8,16,18,0.36)'; ctx.lineWidth = 1.1; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (let k = 0; k < cracks.length; k++) {
      const pts = cracks[k];
      ctx.beginPath();
      for (let j = 0; j < pts.length; j++) {
        const x = cx + pts[j][0] * rx * 0.8, y = cy + pts[j][1] * ry * 0.8;
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 轮廓与顶部受光
    hexPath(cx, cy, rx, ry);
    ctx.strokeStyle = 'rgba(6,14,16,0.62)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - rx * 0.5, cy - ry + 1.2); ctx.lineTo(cx + rx * 0.5, cy - ry + 1.2);
    ctx.strokeStyle = 'rgba(255,240,220,0.20)'; ctx.lineWidth = 1.4; ctx.stroke();

    // 靠海一侧的浪光
    if (col === shore && shore < E.COLS - 1) {
      const a = 0.36 + 0.22 * Math.sin(t * 2.1 + row * 1.4 + col);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(cx + rx * 0.5, cy - ry); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx + rx * 0.5, cy + ry);
      ctx.strokeStyle = 'rgba(150,226,232,' + a + ')'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(120,212,222,0.8)'; ctx.shadowBlur = 9; ctx.stroke();
      ctx.restore();
    }
    if (selected) drawTileRing(cx, cy, 'rgba(255,178,92,0.95)', 3, 0.8 + 0.2 * Math.sin(t * 5));
  }

  function drawFloodedTile(idx, col, row, cx, cy, t, sink) {
    const rx = GEO.rx, ry = GEO.ry;
    ctx.save();
    // 睡在水下的石板：只剩轮廓与暗影
    hexPath(cx, cy + 2, rx, ry);
    ctx.fillStyle = 'rgba(6,22,28,' + (0.68 * sink) + ')'; ctx.fill();
    ctx.strokeStyle = 'rgba(84,168,180,' + (0.1 + 0.16 * sink) + ')'; ctx.lineWidth = 1.4; ctx.stroke();
    hexPath(cx, cy, rx * 0.9, ry * 0.86);
    ctx.strokeStyle = 'rgba(60,120,130,' + (0.10 * sink) + ')'; ctx.lineWidth = 1; ctx.stroke();
    // 涟漪
    for (let k = 0; k < 2; k++) {
      const ph = ((t * 0.3 + idx * 0.137 + k * 0.5) % 1);
      ctx.beginPath(); ctx.ellipse(cx, cy, rx * (0.18 + 0.74 * ph), ry * (0.18 + 0.74 * ph), 0, 0, TAU);
      ctx.strokeStyle = 'rgba(140,220,228,' + ((1 - ph) * 0.17 * sink) + ')'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    if (sink < 1) {
      hexPath(cx, cy, rx, ry);
      ctx.fillStyle = 'rgba(232,226,212,' + (0.34 * (1 - sink)) + ')'; ctx.fill();
      const pr = sink;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx * (0.25 + 1.2 * pr), ry * (0.25 + 1.2 * pr), 0, 0, TAU);
      ctx.strokeStyle = 'rgba(220,246,250,' + (0.75 * (1 - pr)) + ')'; ctx.lineWidth = 2.4; ctx.stroke();
    }
    ctx.restore();
  }

  function drawTiles(t, lampR) {
    const s = st();
    const shore = shoreCol();
    const elapsed = ui.tideOn ? (CFG.tideSeconds - ui.tideT) : 99;
    const selTile = (ui.sel && ui.sel.src === 'board') ? ui.sel.tile : -1;
    const placing = s.phase === 'prep' && ui.sel && (ui.sel.src === 'bench' || ui.sel.src === 'board');
    for (let idx = 0; idx < E.CELLS; idx++) {
      const col = idx % E.COLS, row = (idx / E.COLS) | 0, cx = SX(col), cy = SY(row);
      if (s.flooded.has(idx)) {
        let sink = 1;
        if (ui.tideOn && ui.tideNew && ui.tideNew.has(idx)) {
          const rank = FLOOD_RANK[idx] - ui.tideRank0;
          sink = clamp((elapsed - 0.1 - rank * 0.05) / 0.5, 0, 1);
        }
        drawFloodedTile(idx, col, row, cx, cy, t, sink);
      } else {
        drawDryTile(idx, col, row, cx, cy, t, shore, idx === selTile);
        if (placing) {
          if (idx === selTile) drawTileRing(cx, cy, 'rgba(255,178,92,0.95)', 3, 0.7 + 0.3 * Math.sin(t * 5));
          else drawTileRing(cx, cy, 'rgba(140,230,236,0.8)', 2, 0.3 + 0.22 * Math.sin(t * 3.4 + idx * 0.7));
        }
      }
    }
  }

  function drawShoreFoam(t) {
    const shore = shoreCol();
    if (shore >= E.COLS - 1) return;
    const fx = SX(shore + 0.5);
    ctx.save();
    ctx.lineCap = 'round';
    for (let row = 0; row < E.ROWS; row++) {
      const cy = SY(row);
      const top = cy - GEO.ry * 0.88, bot = cy + GEO.ry * 0.88;
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let y = top; y <= bot; y += 5) {
          const x = fx + Math.sin(y * 0.06 + t * 2.2 + row * 1.3) * 3.2 + (pass ? 6 : 0) + Math.sin(t * 0.9 + row) * 1.6;
          if (y === top) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = pass ? 'rgba(120,205,215,0.20)' : 'rgba(214,244,248,0.34)';
        ctx.lineWidth = pass ? 5 : 1.6;
        ctx.shadowColor = 'rgba(120,210,220,0.7)'; ctx.shadowBlur = pass ? 0 : 6;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawWarmLight(t, lampR) {
    const lx = SX(-1.02), ly = SY(1.5) - GEO.dy * 0.04;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const R = GEO.dx * (3.2 + 2.4 * lampR);
    const g = ctx.createRadialGradient(lx, ly, GEO.dx * 0.1, lx, ly, R);
    g.addColorStop(0, 'rgba(255,170,90,' + (0.26 * lampR) + ')');
    g.addColorStop(0.42, 'rgba(224,136,60,' + (0.10 * lampR) + ')');
    g.addColorStop(1, 'rgba(224,136,60,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /* -------------------------------------------------------------- 敌人 */
  function drawEnemy(e, t) {
    const cx = SX(e.x), cy = SY(e.row);
    const isBoss = !!e.boss;
    let r = GEO.dx * 0.27 * clamp((e.radius || 19) / 19, 0.72, 1.45);
    if (isBoss) r = GEO.dx * 0.54;
    if (e.type === 'swarm') r *= 0.8;
    const bob = Math.sin(t * 3.2 + e.row * 1.7 + e.x * 0.9) * (isBoss ? 1.2 : 2.0);
    const by = cy + bob;

    // 接触阴影与入水涟漪
    const inWater = e.x > shoreCol() + 0.42;
    ctx.save();
    ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.86, r * 1.02, r * 0.33, 0, 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
    if (inWater) {
      const ph = ((t * 0.75 + e.row * 0.31 + e.x * 0.2) % 1);
      ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.8, r * (0.85 + 0.55 * ph), r * (0.28 + 0.18 * ph), 0, 0, TAU);
      ctx.strokeStyle = 'rgba(140,220,228,' + ((1 - ph) * 0.32) + ')'; ctx.lineWidth = 1.4; ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(cx, by);
    if (e.stunT > 0) ctx.rotate(Math.sin(t * 22 + e.x) * 0.05);
    else ctx.rotate(Math.sin(t * 2.4 + e.x * 1.3) * 0.05);

    const bg = ctx.createLinearGradient(0, -r, 0, r);
    if (isBoss) { bg.addColorStop(0, '#40291F'); bg.addColorStop(0.5, '#261A18'); bg.addColorStop(1, '#120C0E'); }
    else { bg.addColorStop(0, '#2A4850'); bg.addColorStop(0.55, '#152B31'); bg.addColorStop(1, '#0A181D'); }
    ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.94, 0, 0, TAU);
    ctx.fillStyle = bg; ctx.fill();
    ctx.lineWidth = isBoss ? 2.4 : 1.5;
    ctx.strokeStyle = isBoss ? 'rgba(255,150,80,0.65)' : (e.slowT > 0 ? 'rgba(130,210,255,0.8)' : 'rgba(96,190,198,0.55)');
    ctx.stroke();

    const eye = function (x, y, rr, col, blur) {
      ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = blur || 8;
      ctx.beginPath(); ctx.ellipse(x, y, rr, rr * 0.72, -0.2, 0, TAU); ctx.fillStyle = col; ctx.fill(); ctx.restore();
    };
    const EYE = 'rgba(255,158,74,0.95)';

    if (isBoss) {
      // 王冠
      ctx.fillStyle = '#5A3620'; ctx.strokeStyle = '#F0A052'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI * 0.5 + (i - 2) * 0.42;
        const px = Math.cos(a) * r * 1.04, py = Math.sin(a) * r * 1.04 - r * 0.16;
        ctx.lineTo(px - r * 0.13, py + r * 0.22); ctx.lineTo(px, py - r * 0.26); ctx.lineTo(px + r * 0.13, py + r * 0.22);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // 核心
      const pul = 0.82 + 0.18 * Math.sin(t * 3.4);
      const cg = ctx.createRadialGradient(-r * 0.16, 0, 1, -r * 0.16, 0, r * 0.5 * pul);
      cg.addColorStop(0, 'rgba(255,236,190,0.95)'); cg.addColorStop(0.35, 'rgba(255,150,70,0.85)'); cg.addColorStop(1, 'rgba(200,70,30,0)');
      ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(-r * 0.16, 0, r * 0.5 * pul, 0, TAU); ctx.fill();
      eye(-r * 0.44, -r * 0.06, r * 0.07, EYE, 10); eye(-r * 0.02, -r * 0.06, r * 0.07, EYE, 10);
      // 浮空符文环
      ctx.strokeStyle = 'rgba(240,150,80,0.5)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        const a0 = t * 0.9 + k * TAU / 3;
        ctx.beginPath(); ctx.ellipse(0, r * 0.62, r * 1.22, r * 0.34, 0, a0, a0 + 1.0); ctx.stroke();
      }
    } else if (e.type === 'ranger' || e.type === 'eranger') {
      ctx.strokeStyle = '#C9A26A'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(r * 0.55, -r * 1.1); ctx.lineTo(-r * 1.3, r * 0.05); ctx.stroke();
      ctx.fillStyle = '#E8DCC0'; ctx.beginPath(); ctx.moveTo(-r * 1.5, r * 0.14); ctx.lineTo(-r * 1.12, -r * 0.08); ctx.lineTo(-r * 1.22, r * 0.26); ctx.closePath(); ctx.fill();
      eye(-r * 0.46, -r * 0.12, r * 0.14, EYE); eye(-r * 0.08, -r * 0.12, r * 0.14, EYE);
    } else if (e.type === 'armor') {
      ctx.strokeStyle = 'rgba(152,172,168,0.88)'; ctx.lineWidth = r * 0.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, r * 0.06, r * 1.03, -2.42, -0.72); ctx.stroke();
      ctx.strokeStyle = 'rgba(60,80,84,0.9)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(0, r * 0.06, r * 0.86, -2.42, -0.72); ctx.stroke();
      eye(-r * 0.5, 0, r * 0.13, EYE); eye(-r * 0.14, 0, r * 0.13, EYE);
    } else if (e.type === 'swarm') {
      eye(-r * 0.42, -r * 0.08, r * 0.13, EYE); eye(-r * 0.08, -r * 0.08, r * 0.13, EYE); eye(-r * 0.25, r * 0.24, r * 0.1, EYE, 5);
    } else if (e.type === 'eguard') {
      ctx.fillStyle = '#3D5054'; ctx.strokeStyle = 'rgba(120,205,212,0.7)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-r * 0.72, -r * 0.72); ctx.lineTo(-r * 1.26, -r * 0.42); ctx.lineTo(-r * 1.26, r * 0.5); ctx.lineTo(-r * 0.72, r * 0.74); ctx.closePath(); ctx.fill(); ctx.stroke();
      eye(-r * 0.26, -r * 0.16, r * 0.12, EYE); eye(r * 0.1, -r * 0.16, r * 0.12, EYE);
    } else if (e.type === 'esword') {
      ctx.strokeStyle = '#C8D6D4'; ctx.lineWidth = 2.8; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(r * 0.7, -r * 1.0); ctx.lineTo(-r * 1.28, -r * 0.42); ctx.stroke();
      eye(-r * 0.46, -r * 0.06, r * 0.13, EYE); eye(-r * 0.08, -r * 0.06, r * 0.13, EYE);
    } else if (e.type === 'emage') {
      ctx.fillStyle = '#1B2F3E';
      ctx.beginPath(); ctx.moveTo(-r * 0.1, -r * 1.52); ctx.lineTo(r * 0.86, -r * 0.1); ctx.lineTo(-r * 0.9, -r * 0.1); ctx.closePath(); ctx.fill();
      const og = ctx.createRadialGradient(-r * 0.32, r * 0.12, 1, -r * 0.32, r * 0.12, r * 0.5);
      og.addColorStop(0, 'rgba(210,245,255,0.95)'); og.addColorStop(0.4, 'rgba(100,199,206,0.8)'); og.addColorStop(1, 'rgba(40,120,140,0)');
      ctx.fillStyle = og; ctx.beginPath(); ctx.arc(-r * 0.32, r * 0.12, r * (0.42 + 0.06 * Math.sin(t * 5)), 0, TAU); ctx.fill();
    } else {
      // melee 与其它近战：肩甲 + 两只眼
      ctx.fillStyle = '#1E363D';
      ctx.beginPath(); ctx.moveTo(-r * 0.96, -r * 0.32); ctx.lineTo(-r * 0.62, -r * 0.98); ctx.lineTo(-r * 0.3, -r * 0.62); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(r * 0.96, -r * 0.32); ctx.lineTo(r * 0.62, -r * 0.98); ctx.lineTo(r * 0.3, -r * 0.62); ctx.closePath(); ctx.fill();
      eye(-r * 0.48, -r * 0.1, r * 0.15, EYE); eye(-r * 0.1, -r * 0.1, r * 0.15, EYE);
    }
    ctx.restore();

    // 状态标记
    if (e.stunT > 0) {
      for (let k = 0; k < 3; k++) {
        const a = t * 6 + k * TAU / 3;
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r * 0.55, cy - r * 1.5 + Math.sin(a) * r * 0.16, 2.2, 0, TAU);
        ctx.fillStyle = '#FFE08A'; ctx.fill();
      }
    }
    if (e.burnT > 0) {
      for (let k = 0; k < 3; k++) {
        const a = t * 7 + k * 2.1 + e.x;
        const fx = cx + (k - 1) * r * 0.55, fy = cy + r * 0.7 + Math.sin(a) * 2;
        ctx.beginPath(); ctx.moveTo(fx, fy + 7 + Math.sin(a * 1.3) * 2); ctx.lineTo(fx - 3, fy); ctx.lineTo(fx, fy - 6); ctx.lineTo(fx + 3, fy); ctx.closePath();
        ctx.fillStyle = 'rgba(255,150,60,0.75)'; ctx.fill();
      }
    }

    // 血条与名字
    const bw = isBoss ? Math.max(116, r * 3.1) : Math.max(26, r * 2.1), bh = isBoss ? 6 : 4;
    const bx = cx - bw / 2, byy = cy - r * 1.08 - (isBoss ? 30 : 12);
    if (isBoss) {
      ctx.save();
      ctx.font = '700 ' + Math.round(Math.max(13, r * 0.4)) + 'px ' + SERIF;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 6;
      ctx.fillStyle = '#FFE2B8'; ctx.fillText(e.name, cx, byy - 9);
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.66)'; ctx.fillRect(bx - 1, byy - 1, bw + 2, bh + 2);
    ctx.fillStyle = isBoss ? '#F08A4B' : '#D8553F';
    ctx.fillRect(bx, byy, bw * clamp(e.hp / e.maxhp, 0, 1), bh);
    if (isBoss) {
      ctx.fillStyle = 'rgba(10,10,10,0.7)';
      ctx.fillRect(bx + bw * 0.33, byy, 1.5, bh); ctx.fillRect(bx + bw * 0.66, byy, 1.5, bh);
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); ctx.arc(bx + bw * (0.33 * (k + 1)), byy + bh / 2, 2.4, 0, TAU);
        ctx.fillStyle = e.phase > k ? '#FFD98C' : 'rgba(20,14,10,0.9)'; ctx.fill();
      }
    }
    if (e.markT > 0) {
      const mx = bx + bw + 9, my = byy + bh / 2 + Math.sin(t * 6) * 1.5;
      ctx.save(); ctx.translate(mx, my); ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = '#FFB25C'; ctx.lineWidth = 2; ctx.strokeRect(-4, -4, 8, 8); ctx.restore();
    }
  }

  /* -------------------------------------------------------------- 棋子 */
  function drawFace(img, cx, cy, R) {
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.88, 0, TAU); ctx.clip();
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, cx - R * 0.88, cy - R * 0.88, R * 1.76, R * 1.76);
    } else {
      ctx.fillStyle = '#173840'; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    }
    ctx.restore();
    // 顶部微光
    const gl = ctx.createLinearGradient(cx, cy - R, cx, cy + R);
    gl.addColorStop(0, 'rgba(255,255,255,0.12)'); gl.addColorStop(0.5, 'rgba(0,0,0,0)'); gl.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.88, 0, TAU); ctx.fillStyle = gl; ctx.fill();
  }

  function drawDiamond(x, y, s, color, glow) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(Math.PI / 4);
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 6; }
    ctx.fillStyle = color; ctx.fillRect(-s / 2, -s / 2, s, s);
    ctx.restore();
  }

  function drawUnit(u, col, row, t, mode) {
    const cx = SX(col), cy = SY(row);
    const c = D.CARD_BY_ID[u.id];
    const R = GEO.dx * 0.255;
    const dead = mode === 'battle' && u.alive === false;
    const selected = ui.sel && ui.sel.src === 'board' && ui.sel.tile === row * E.COLS + col;
    const img = ART[c.art];

    ctx.save();
    ctx.beginPath(); ctx.ellipse(cx, cy + R * 0.86, R * 0.96, R * 0.32, 0, 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
    if (dead) {
      ctx.beginPath(); ctx.arc(cx, cy, R * 0.86, 0, TAU); ctx.fillStyle = 'rgba(12,20,22,0.92)'; ctx.fill();
      ctx.strokeStyle = 'rgba(120,128,128,0.5)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.globalAlpha = 0.2; drawFace(img, cx, cy, R); ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(232,226,212,0.5)'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(cx - R * 0.3, cy - R * 0.3); ctx.lineTo(cx + R * 0.3, cy + R * 0.3);
      ctx.moveTo(cx + R * 0.3, cy - R * 0.3); ctx.lineTo(cx - R * 0.3, cy + R * 0.3); ctx.stroke();
      ctx.restore();
      return;
    }
    // 选中光环
    if (selected) {
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.16 + Math.sin(t * 5) * 1.5, 0, TAU);
      ctx.strokeStyle = 'rgba(255,178,92,0.92)'; ctx.lineWidth = 2.5; ctx.shadowColor = 'rgba(255,178,92,0.85)'; ctx.shadowBlur = 14; ctx.stroke(); ctx.shadowBlur = 0;
    }
    // 护盾
    if (mode === 'battle' && u.shield > 0) {
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.1, 0, TAU);
      ctx.strokeStyle = 'rgba(130,225,240,' + (0.55 + 0.25 * Math.sin(t * 5)) + ')'; ctx.lineWidth = 3;
      ctx.shadowColor = 'rgba(130,225,240,0.85)'; ctx.shadowBlur = 10; ctx.stroke(); ctx.shadowBlur = 0;
    }
    // 底盘 + 头像
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fillStyle = '#0D252C'; ctx.fill();
    drawFace(img, cx, cy, R);
    // 阵营环
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.strokeStyle = FC[c.faction]; ctx.lineWidth = Math.max(2, R * 0.115); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, R + Math.max(2, R * 0.115), 0, TAU); ctx.strokeStyle = 'rgba(5,16,20,0.78)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();

    // 星级
    const n = u.star, sw = Math.max(5, R * 0.24);
    for (let i = 0; i < n; i++) {
      const sx = cx - (n - 1) * sw * 0.72 + i * sw * 1.44;
      drawDiamond(sx, cy - R - sw * 0.9, sw, i === n - 1 ? '#FFE9A8' : '#FFB25C', 'rgba(255,178,92,0.9)');
    }
    // 血条（战斗）
    if (mode === 'battle' && u.maxhp > 0) {
      const bw = R * 2.0, bh = Math.max(4, R * 0.16), bx = cx - bw / 2, by = cy + R + 8;
      ctx.fillStyle = 'rgba(0,0,0,0.66)'; ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      const ratio = clamp(u.hp / u.maxhp, 0, 1);
      ctx.fillStyle = ratio > 0.5 ? '#7FD6A0' : ratio > 0.25 ? '#E8B84A' : '#E0604E';
      ctx.fillRect(bx, by, bw * ratio, bh);
      if (u.shield > 0) {
        ctx.fillStyle = 'rgba(130,225,240,0.9)';
        ctx.fillRect(bx, by - 3, bw * clamp(u.shield / (u.maxhp * 0.5), 0, 1), 2);
      }
    }
    // 装备标记
    if (u.equip) {
      const ex = cx + R * 0.72, ey = cy + R * 0.72, es = Math.max(11, R * 0.46);
      ctx.save();
      ctx.beginPath(); ctx.arc(ex, ey, es * 0.62, 0, TAU); ctx.fillStyle = '#07181D'; ctx.fill();
      ctx.strokeStyle = 'rgba(160,230,236,0.9)'; ctx.lineWidth = 1.4; ctx.stroke();
      const im = EQ_IMG[u.equip];
      if (im && im.complete && im.naturalWidth > 0) {
        ctx.beginPath(); ctx.arc(ex, ey, es * 0.5, 0, TAU); ctx.clip();
        ctx.drawImage(im, ex - es * 0.5, ey - es * 0.5, es, es);
      }
      ctx.restore();
    }
  }

  /* -------------------------------------------------------------- 飘字 */
  function drawFx(b) {
    const colors = { dmg: '#FFF3DC', skill: '#FFB25C', buff: '#FFE08A', heal: '#8FE3A8', hurt: '#FF7A6B', leak: '#FF5A4A' };
    for (let i = 0; i < b.fx.length; i++) {
      const f = b.fx[i];
      const a = clamp(1 - f.t / 0.9, 0, 1);
      const isNum = /^[+-]?\d+$/.test(f.txt);
      const big = f.type === 'leak' || f.type === 'skill';
      const size = big ? Math.max(17, GEO.dx * 0.24) : Math.max(13, GEO.dx * 0.175);
      const pop = f.t < 0.1 ? 0.72 + (f.t / 0.1) * 0.4 : 1;
      const x = SX(f.x), y = SY(f.y) - 14 - f.t * 46;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(x, y); ctx.scale(pop, pop);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = isNum ? '700 ' + Math.round(size) + 'px Georgia, "Times New Roman", serif' : '700 ' + Math.round(size * 0.82) + 'px ' + SERIF;
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(2,10,12,0.82)'; ctx.lineJoin = 'round';
      ctx.strokeText(f.txt, 0, 0);
      ctx.fillStyle = colors[f.type] || '#FFF3DC';
      ctx.fillText(f.txt, 0, 0);
      ctx.restore();
    }
  }

  /* ---------------------------------------------------------------- 主绘制 */
  function drawGame(t) {
    if (!GEO) resizeCanvas();
    if (!GEO || !W || !H) return;
    const s = st();
    const inBattle = !!(s.battle && (s.phase === 'battle' || s.phase === 'result'));
    const lampR = inBattle ? clamp(s.battle.lamp / CFG.lampMax, 0, 1) : 1;
    ctx.clearRect(0, 0, W, H);
    drawWater(t);
    drawLantern(t, lampR);
    drawTiles(t, lampR);
    drawShoreFoam(t);
    drawWarmLight(t, lampR);
    if (inBattle) {
      const b = s.battle;
      for (let i = 0; i < b.enemies.length; i++) { const e = b.enemies[i]; if (!e.dead) drawEnemy(e, t); }
      s.board.forEach(function (u, idx) { if (u) drawUnit(u, idx % E.COLS, (idx / E.COLS) | 0, t, 'battle'); });
      drawFx(b);
    } else {
      s.board.forEach(function (u, idx) { if (u) drawUnit(u, idx % E.COLS, (idx / E.COLS) | 0, t, 'prep'); });
    }
  }

  /* ---------------------------------------------------------- 棋子/石板点击 */
  function tileAt(mx, my) {
    if (!GEO) return -1;
    let best = -1, bd = Infinity;
    for (let idx = 0; idx < E.CELLS; idx++) {
      const col = idx % E.COLS, row = (idx / E.COLS) | 0;
      const dx = (mx - SX(col)) / (GEO.rx * 1.06), dy = (my - SY(row)) / (GEO.ry * 1.06);
      const d = dx * dx + dy * dy;
      if (d < 1 && d < bd) { bd = d; best = idx; }
    }
    return best;
  }

  cv.addEventListener('click', function (ev) {
    Sfx.unlock();
    if (ui.modal || ui.screen !== 'scr-game') return;
    const r = cv.getBoundingClientRect();
    const tile = tileAt(ev.clientX - r.left, ev.clientY - r.top);
    if (tile >= 0) handleTileClick(tile);
  });

  /* ==========================================================================
   * 关卡流程
   * ======================================================================== */
  function chapterLabel(ch) {
    return '第 ' + ['一', '二', '三', '四'][ch - 1] + '章 · ' + D.CHAPTERS[ch - 1].name;
  }

  /** 本关新吞的石板（相比上一关结束时）；用于海啸逐个下沉的动画 */
  function computeTideNew() {
    const s = st(), lv = game.level();
    const filled = E.CELLS - lv.tiles;
    const prev = ui.lastFlooded == null ? max(0, filled - 5) : ui.lastFlooded;
    const from = clamp(prev, 0, filled);
    ui.tideNew = new Set(E.FLOOD_ORDER.slice(from, filled));
    ui.tideRank0 = from;
    ui.lastFlooded = s.flooded.size;
  }

  function showTideAnim() {
    const s = st(), lv = game.level();
    const ov = $('#tide-overlay');
    const filled = E.CELLS - lv.tiles;
    $('#tide-text').textContent = '潮水收回了 ' + filled + ' 块石板 · 只剩 ' + lv.tiles + ' 块干石板';
    ov.classList.add('show');
    const wave = $('.tide-wave', ov);
    if (wave) { wave.style.animation = 'none'; void wave.offsetWidth; wave.style.animation = ''; }
    ui.tideOn = true;
    Sfx.play('tide', s.sound);
  }
  function hideTideAnim() {
    ui.tideOn = false;
    const ov = $('#tide-overlay'); if (ov) ov.classList.remove('show');
  }

  /** 当前阶段已是 tide 或刚被 startLevel 重置：开始演出 → 整备 → 选旗 */
  function beginLevelFlow() {
    ui.sel = null; ui.hoverTile = -1;
    closeModal(true);
    const bn0 = $('#banner'); if (bn0) bn0.classList.remove('show');
    ui.resultShown = false; ui.resultDelay = 0;
    ui.battleAcc = 0; ui.liveT = 0; ui.battleRef = null; ui.seenLog = 0;
    ui.prepT = CFG.prepSeconds;
    ui.tideT = CFG.tideSeconds;
    computeTideNew();
    checkpoint();
    showScreen('scr-game');
    resizeCanvas();
    showTideAnim();
    renderAll();
  }

  function finishTide() {
    const s = st();
    hideTideAnim();
    if (s.phase === 'tide') { game.beginPrep(); ui.prepT = CFG.prepSeconds; ui.sel = null; }
    renderAll();
    openModal('flag', { mode: 'free' });
  }

  function enterLevel(n) {
    if (!game.startLevel(n)) { toast('这一关还没有解锁', true); return; }
    ui.lastFlooded = null;
    beginLevelFlow();
  }

  function doRetry() {
    const s = st();
    ui.lastFlooded = s.flooded.size;
    closeModal(true);
    game.retryLevel();
    beginLevelFlow();
  }

  function doNext() {
    const s = st();
    ui.lastFlooded = s.flooded.size;
    closeModal(true);
    const r = game.nextLevel();
    if (r.ending) {
      hideTideAnim();
      checkpoint();
      showScreen('scr-ending');
      renderEnding();
      Sfx.play('bell', s.sound);
      return;
    }
    beginLevelFlow();
  }

  function doContinue() {
    const sv = readSave();
    if (!sv) { refreshTitle(); return; }
    if (!game.loadState(sv)) { toast('存档读取失败', true); return; }
    Sfx.setEnabled(sv.sound !== false);
    if ((sv.done || []).indexOf(20) >= 0) { showScreen('scr-ending'); renderEnding(); return; }
    ui.lastFlooded = null;
    enterLevel(st().level || 1);
  }

  function doNewGame() {
    game.newGame();
    Sfx.setEnabled(st().sound !== false);
    ui.lastFlooded = null;
    enterLevel(1);
  }

  function toMap() {
    closeModal(true);
    hideTideAnim();
    if (st().phase !== 'ending') game.backToMap();
    showScreen('scr-map');
    renderMap();
  }

  function startBattle() {
    const s = st();
    if (s.phase !== 'prep' || ui.modal) return;
    const r = game.startBattle();
    if (!r.ok) { toast(r.msg || '还不能开始战斗', true); Sfx.play('fail', s.sound); return; }
    ui.sel = null; ui.battleAcc = 0; ui.seenLog = 0; ui.liveT = 0; ui.battleRef = null;
    renderAll();
  }

  function showResult() {
    const s = st();
    if (s.phase !== 'result' || ui.resultShown || !s.result) return;
    ui.resultShown = true;
    Sfx.play(s.result.win ? 'win' : 'lose', s.sound);
    renderActionbar();
    openModal('result', null);
  }

  /* ==========================================================================
   * HUD
   * ======================================================================== */
  function setText(el, v) { if (el && el.__v !== v) { el.__v = v; el.textContent = v; } }
  function setW(el, v) { if (el && el.__w !== v) { el.__w = v; el.style.width = v; } }

  function updateHud() {
    const s = st(), lv = game.level();
    let lamp = CFG.lampMax;
    if (s.battle && (s.phase === 'battle' || s.phase === 'result')) lamp = max(0, Math.round(s.battle.lamp));
    const ratio = clamp(lamp / CFG.lampMax, 0, 1);
    setW($('#lamp-fill'), (ratio * 100).toFixed(1) + '%');
    setText($('#lamp-num'), String(lamp));
    const lampBox = $('.hud-lamp');
    if (lampBox) { const low = ratio <= 0.4; if (lampBox.__low !== low) { lampBox.__low = low; lampBox.classList.toggle('low', low); } }
    setText($('#hud-gold'), String(s.gold));
    setText($('#hud-pop'), game.deployedCount() + '/' + game.popLimit());
    const ph = $('#hud-phase');
    const names = { tide: '海啸', prep: '整备', battle: '战斗', result: '结算', ending: '终幕', map: '回廊' };
    setText(ph, names[s.phase] || '');
    const pc = 'chip phase ' + s.phase;
    if (ph.__c !== pc) { ph.__c = pc; ph.className = pc; }
    let timeTxt = '0.0';
    if (s.phase === 'tide') timeTxt = max(0, ui.tideT).toFixed(1);
    else if (s.phase === 'prep') timeTxt = max(0, ui.prepT).toFixed(1);
    else if (s.phase === 'battle' && s.battle) timeTxt = max(0, CFG.battleSeconds - s.battle.t).toFixed(1);
    setText($('#hud-time'), timeTxt);
    setText($('#hud-wave'), s.battle ? ('已清 ' + s.battle.wavesCleared + '/' + s.battle.waves.length + ' 波') : ('共 ' + lv.waves.length + ' 波'));
    const sndBtn = $('#btn-sound'); if (sndBtn) { const off = !Sfx.isEnabled(); if (sndBtn.__off !== off) { sndBtn.__off = off; sndBtn.classList.toggle('off', off); } }
    const spdBtn = $('#btn-speed'); if (spdBtn) { const t = (s.speed || 1) + '×'; setText(spdBtn, t); }
    setText($('#hud-ch'), chapterLabel(lv.chapter));
    setText($('#hud-lvno'), '第 ' + lv.n + ' 关');
    setText($('#hud-lvtitle'), lv.title);
  }

  /* ==========================================================================
   * 整备面板
   * ======================================================================== */
  const NICE_ENEMY = { melee: '潮下的', ranger: '掷矛手', armor: '壳甲', swarm: '幼体', eguard: '持盾', esword: '持刃', eranger: '投矛', emage: '吟唱' };

  function selUnit() {
    const s = st(); if (!ui.sel) return null;
    if (ui.sel.src === 'bench') return s.bench[ui.sel.idx] || null;
    if (ui.sel.src === 'board') return s.board[ui.sel.tile] || null;
    return null;
  }

  function topClass() {
    const s = st(); const counts = { guard: 0, sword: 0, ranger: 0, mage: 0 };
    s.board.forEach(function (u) { if (u) counts[D.CARD_BY_ID[u.id].cls]++; });
    let best = null, bc = 0;
    ['guard', 'sword', 'ranger', 'mage'].forEach(function (k) { if (counts[k] > bc) { bc = counts[k]; best = k; } });
    return best;
  }

  function bondHtml(glyph, name, info, tiers) {
    const cnt = info.count, tier = info.tier;
    const cls = tier >= 0 ? 'on' + (tier + 1) : '';
    const showTxt = tier >= 0 ? tiers[tier].text : ('2 人：' + tiers[0].text);
    const tip = name + '：' + tiers.map(function (t) { return t.n + ' 人 → ' + t.text; }).join('；');
    return '<div class="bond ' + cls + '" title="' + tip + '"><span class="bn">' + glyph + '</span>' +
      '<div class="btxt"><b>' + name + '</b><small>' + showTxt + '</small></div>' +
      '<div class="pips">' + [2, 4, 6].map(function (n) { return '<i class="' + (cnt >= n ? 'on' : '') + '"></i>'; }).join('') + '<em>' + cnt + '</em></div></div>';
  }

  function refreshPrep() { renderPrep(); renderActionbar(); renderHint(); updateHud(); }

  function renderPrep() {
    const s = st(), lv = game.level(), el = $('#panel-prep');
    if (!el || s.phase !== 'prep') return;
    const sc = el.scrollTop;

    /* —— 渡口黑市 —— */
    const rates = lv.rateOverride || D.POOL_RATE[lv.chapter - 1];
    const rateTxt = rates.map(function (r, i) { return r > 0 ? D.TIER_CN[i] + ' ' + Math.round(r * 100) + '%' : null; }).filter(Boolean).join(' · ');
    let shop = '';
    s.shop.units.forEach(function (id, i) {
      if (!id) { shop += '<div class="ucard empty">已售</div>'; return; }
      const c = D.CARD_BY_ID[id], cls = D.CLASSES[c.cls];
      const owned = game.itemCount(id);
      const up = owned >= 2 && (owned % 3 === 2);
      const poor = s.gold < CFG.cardCost;
      shop += '<button class="ucard ' + (up ? 'up ' : '') + (poor ? 'poor' : '') + '" data-act="buy-card" data-slot="' + i + '" title="' + c.name + ' · ' + c.skill + '：' + c.skillDesc + '">' +
        '<div class="art" style="background-image:url(\'assets/chars/' + c.art + '.jpg\')">' +
        '<i class="fcbar" style="background:' + FC[c.faction] + '"></i><span class="tier">' + D.TIER_CN[c.tier - 1] + '</span><span class="cost">' + CFG.cardCost + '</span></div>' +
        '<div class="cname">' + c.name + '</div>' +
        '<div class="cmeta" style="color:' + FC[c.faction] + '">' + D.FACTIONS[c.faction].short + ' · ' + cls.name + '</div></button>';
    });
    let eqHtml;
    if (s.shop.equip) {
      const eq = D.EQUIP_BY_ID[s.shop.equip];
      eqHtml = '<button class="eqcard" data-act="buy-equip" title="' + eq.name + '：' + eq.desc + '"><img src="' + eq.img + '" alt=""><span class="eqinfo"><span class="eqn">' + eq.name + '</span><span class="eqd">' + eq.desc + '</span></span><span class="eqc">盐 ' + CFG.equipCost + '</span></button>';
    } else {
      eqHtml = '<div class="eqcard gone"><span class="eqn">装备已被买走</span></div>';
    }
    const rcost = s.refreshFree ? 0 : CFG.refreshCost;
    const refreshBtn = '<button class="btn refresh" data-act="refresh" ' + (s.gold >= rcost ? '' : 'disabled') + '>换一批<small>' + (rcost === 0 ? '本关首次免费' : '盐 ' + rcost) + '</small></button>';

    /* —— 待渡棚 —— */
    let bench = '';
    s.bench.forEach(function (u, i) {
      const isSel = ui.sel && ui.sel.src === 'bench' && ui.sel.idx === i;
      if (!u) { bench += '<div class="slot empty" data-act="bench" data-idx="' + i + '"></div>'; return; }
      const c = D.CARD_BY_ID[u.id];
      bench += '<button class="slot filled ' + (isSel ? 'sel' : '') + '" data-act="bench" data-idx="' + i + '" title="' + c.name + '">' +
        '<span class="face" style="background-image:url(\'assets/chars/head_' + c.art + '.jpg\');border-color:' + FC[c.faction] + '"></span>' +
        '<span class="stars">' + starDots(u.star) + '</span>' + (u.equip ? '<i class="eqdot"></i>' : '') +
        '<span class="nm">' + c.name + '</span></button>';
    });

    /* —— 装备栏 —— */
    let bag = '';
    s.equips.forEach(function (eid, i) {
      const eq = D.EQUIP_BY_ID[eid];
      const isSel = ui.sel && ui.sel.src === 'equip' && ui.sel.idx === i;
      bag += '<button class="eitem ' + (isSel ? 'sel' : '') + '" data-act="equip-bag" data-idx="' + i + '" title="' + eq.name + ' · ' + eq.desc + '"><img src="' + eq.img + '" alt=""></button>';
    });
    if (!bag) bag = '<span class="bagempty">还没有装备 · 每关渡口随机摆出一件，2 盐币</span>';

    /* —— 同誓 —— */
    const bd = game.bonds();
    const fOrder = ['white', 'salt', 'lamp', 'heretic'], cOrder = ['guard', 'sword', 'ranger', 'mage'];
    let bonds = '<div class="bonds">';
    for (let i = 0; i < 4; i++) {
      const fk = fOrder[i], ck = cOrder[i];
      bonds += bondHtml(D.FACTIONS[fk].short, D.FACTIONS[fk].name, bd.factions[fk], D.FACTIONS[fk].tiers);
      bonds += bondHtml(D.CLASSES[ck].glyph, D.CLASSES[ck].name, bd.classes[ck], D.CLASSES[ck].tiers);
    }
    bonds += '</div>';

    /* —— 敌情 —— */
    const waves = game.enemyPreview();
    let waveHtml = '';
    waves.forEach(function (w, wi) {
      const parts = Object.keys(w.summary).map(function (k) {
        if (k === 'boss') return '<span class="lk">' + (lv.boss ? D.BOSSES[lv.boss].name : '关底') + ' ×' + w.summary[k] + '</span>';
        return (NICE_ENEMY[k] || k) + ' ×' + w.summary[k];
      }).join(' · ');
      waveHtml += '<div class="wavechip"><b>第 ' + (wi + 1) + ' 波</b>' + parts + '</div>';
    });
    let notes = '';
    if (lv.boss) {
      const bs = D.BOSSES[lv.boss];
      notes += '<div class="bossnote"><b>' + bs.name + '</b>' + bs.note + '</div>';
      if (lv.boss === 'faceless') {
        const top = topClass();
        notes += '<div class="featnote">你场上人口最多的职业：<b>' + (top ? D.CLASSES[top].name : '（还没有人上阵）') + '</b> —— 它会复制这个职业的打法。</div>';
      }
    }
    if (lv.feature && FEATURE_NOTE[lv.feature]) notes += '<div class="featnote">' + FEATURE_NOTE[lv.feature] + '</div>';
    if (lv.surge) notes += '<div class="featnote" style="border-color:#E0604E;background:rgba(224,96,78,.08)">海啸警报：战斗第 ' + lv.surge.at + ' 秒，潮水会再收回 ' + lv.surge.tiles + ' 块石板（上面的人退回待渡棚）。</div>';
    if (lv.rateOverride) notes += '<div class="featnote">黑市变阵：本关卡池概率为 ' + rateTxt + '。</div>';

    /* —— 旗语 —— */
    const fl = D.FLAG_BY_ID[s.flag];
    const flagHtml = '<div class="flagrow"><span class="flagbadge">' + FLAG_GLYPH[s.flag] + '</span>' +
      '<div class="flaginfo"><b>' + fl.name + '</b><span>' + fl.desc + '</span></div>' +
      '<button class="btn tiny" data-act="open-flag">' + (s.flagChosen ? '换旗 · 盐 ' + CFG.flagSwapCost : '选旗') + '</button></div>';

    el.innerHTML =
      '<div class="sec"><div class="sec-h"><span class="sec-t">渡口黑市</span><span class="sec-n">卡池 ' + rateTxt + '</span></div>' +
        '<div class="shop">' + shop + '</div>' +
        '<div class="shop-row">' + eqHtml + refreshBtn + '</div></div>' +
      '<div class="sec"><div class="sec-h"><span class="sec-t">待渡棚</span><span class="sec-n">点人再点石板让他上阵 · ' + s.bench.filter(Boolean).length + '/8</span></div>' +
        '<div class="bench">' + bench + '</div></div>' +
      '<div class="sec"><div class="sec-h"><span class="sec-t">装备栏</span><span class="sec-n">点装备再点人 · 每人一件</span></div>' +
        '<div class="equipbag">' + bag + '</div></div>' +
      '<div class="sec"><div class="sec-h"><span class="sec-t">同誓</span><span class="sec-n">阵营 2/4/6 · 职业 2/4/6</span></div>' + bonds + '</div>' +
      '<div class="sec"><div class="sec-h"><span class="sec-t">敌情</span><span class="sec-n">' + lv.tiles + ' 块石板 · 灯油 ' + lv.pop + '</span></div>' +
        '<div class="waves">' + waveHtml + '</div>' + notes + '</div>' +
      '<div class="sec"><div class="sec-h"><span class="sec-t">旗语</span><span class="sec-n">战斗内限用一次</span></div>' + flagHtml + '</div>';

    el.scrollTop = sc;
  }

  function detailHtml(u) {
    const s = st();
    const c = D.CARD_BY_ID[u.id];
    const stats = game.stats(u);
    const onBoard = s.board.indexOf(u) >= 0;
    const eq = u.equip ? D.EQUIP_BY_ID[u.equip] : null;
    return '<div class="detail">' +
      '<div class="face" style="background-image:url(\'assets/chars/head_' + c.art + '.jpg\');border-color:' + FC[c.faction] + '"></div>' +
      '<div class="dmain"><div class="dname">' + c.name + '<span class="stars">' + starDots(u.star) + '</span></div>' +
      '<div class="dmeta" style="color:' + FC[c.faction] + '">' + D.FACTIONS[c.faction].name + ' · ' + stats.cls.name + ' · ' + (onBoard ? '在场上' : '待渡棚') + '</div>' +
      '<div class="dstats"><div>生命<b>' + stats.hp + '</b></div><div>攻击<b>' + stats.atk + '</b></div><div>护甲<b>' + stats.armor + '</b></div><div>攻速<b>' + stats.aspd.toFixed(2) + '</b></div></div></div></div>' +
      '<div class="dskill"><b>' + c.skill + '</b>' + c.skillDesc + '</div>' +
      (eq ? '<div class="dskill" style="border-color:rgba(100,199,206,.6)"><b style="color:#A9E6EA">装备 · ' + eq.name + '</b>' + eq.desc + '</div>' : '') +
      '<div class="drow">' +
        '<button class="btn danger" data-act="sell">卖出 +' + E.sellPrice(u.star) + '</button>' +
        (onBoard ? '<button class="btn" data-act="to-bench">收回待渡棚</button>' : '') +
        (eq ? '<button class="btn" data-act="unequip">卸下装备</button>' : '') +
        '<button class="btn ghost" data-act="deselect">取消</button>' +
      '</div>';
  }

  function renderActionbar() {
    const s = st(), el = $('#actionbar');
    if (!el) return;
    if (s.phase === 'tide') { el.innerHTML = '<button class="startbtn" disabled>海啸过境中…</button>'; return; }
    if (s.phase === 'prep') {
      let html = '';
      const u = selUnit();
      if (u) html += detailHtml(u);
      else if (ui.sel && ui.sel.src === 'equip' && s.equips[ui.sel.idx]) {
        const eq = D.EQUIP_BY_ID[s.equips[ui.sel.idx]];
        html += '<div class="eqdetail"><img src="' + eq.img + '" alt=""><div><b>' + eq.name + '</b><span>' + eq.desc + ' · 点一个人给他装上</span></div><button class="btn ghost" data-act="deselect">取消</button></div>';
      }
      html += '<button class="startbtn ' + (ui.prepT <= 10 ? 'urgent' : '') + '" data-act="start-battle">开始战斗<small id="start-sub">' + Math.ceil(ui.prepT) + ' 秒后自动开始</small></button>';
      el.innerHTML = html;
      return;
    }
    if (s.phase === 'battle' || s.phase === 'result') {
      const fl = D.FLAG_BY_ID[s.flag];
      const used = s.flagUsed;
      el.innerHTML = '<button class="flagbtn ' + (used ? 'used' : '') + '" data-act="use-flag"><span class="flagbadge" style="width:26px;height:26px;font-size:13px">' + FLAG_GLYPH[s.flag] + '</span>' +
        (used ? '旗语已用过 · ' + fl.name : '吹响旗语 · ' + fl.name) +
        (used ? '' : '<small style="font-family:var(--sans);font-size:11px;letter-spacing:0;opacity:.72">本关限一次</small>') + '</button>';
    }
  }

  function tickPrepSub() {
    const el = $('#start-sub'); if (!el) return;
    setText(el, Math.ceil(ui.prepT) + ' 秒后自动开始');
    const btn = el.parentElement;
    if (btn) { const ur = ui.prepT <= 10; if (btn.__ur !== ur) { btn.__ur = ur; btn.classList.toggle('urgent', ur); } }
  }

  /* ==========================================================================
   * 战斗面板
   * ======================================================================== */
  function renderBattlePanel() {
    const s = st(), b = s.battle, el = $('#panel-battle');
    if (!b || !el) return;
    const lv = game.level(), n = b.waves.length;
    let chips = '';
    for (let i = 0; i < n; i++) chips += '<span class="wchip">第 ' + (i + 1) + ' 波</span>';
    let extra = '';
    if (lv.boss) extra = '<div class="bossnote"><b>' + D.BOSSES[lv.boss].name + '</b>' + D.BOSSES[lv.boss].note + '</div>';
    el.innerHTML =
      '<div class="sec"><div class="sec-h"><span class="sec-t">战斗</span><span class="sec-n">' + lv.title + ' · 共 ' + n + ' 波</span></div>' +
        '<div class="bp-top"><span>潮汐窗口</span><span><b id="bp-time">0.0</b> / ' + CFG.battleSeconds + 's</span></div>' +
        '<div class="bp-bar" id="bp-bar"><i id="bp-fill"></i></div>' +
        '<div class="bp-wavechips" id="bp-wavechips">' + chips + '</div>' +
        '<div class="bp-sub" id="bp-sum" style="margin-top:0;border-top:0;padding-top:0"></div></div>' +
      '<div class="sec"><div class="sec-h"><span class="sec-t">战报</span><span class="sec-n" id="bp-kills"></span></div>' +
        '<div class="bp-log" id="bp-log"></div></div>' + extra;
    ui.battleRef = b; ui.seenLog = 0; ui.liveT = 0; ui.battleRef = b;
    el.scrollTop = 0;
    updateBattleLive();
  }

  function updateBattleLive() {
    const s = st(), b = s.battle;
    if (!b || ui.battleRef !== b) return;
    const fill = $('#bp-fill'); if (!fill) return;
    const time = clamp(b.t, 0, CFG.battleSeconds);
    setText($('#bp-time'), time.toFixed(1));
    setText($('#bp-sum'), '剩余 ' + max(0, CFG.battleSeconds - time).toFixed(1) + ' 秒 · 击杀 ' + b.kills + ' · 漏过 ' + b.leaks + (b.hornT > 0 ? ' · 号角 ' + b.hornT.toFixed(1) + 's' : ''));
    setW(fill, (time / CFG.battleSeconds * 100).toFixed(1) + '%');
    const bar = $('#bp-bar'); if (bar) { const dg = time > CFG.battleSeconds - 8; if (bar.__d !== dg) { bar.__d = dg; bar.classList.toggle('danger', dg); } }
    $$('#bp-wavechips .wchip').forEach(function (c, i) {
      const w = b.waves[i];
      const cls = 'wchip' + (w.cleared ? ' done' : (i === b.waveIdx - 1 ? ' now' : ''));
      const txt = '第 ' + (i + 1) + ' 波' + (w.cleared ? ' ✓' : (i === b.waveIdx - 1 ? ' 进行中' : ''));
      if (c.__c !== cls) { c.__c = cls; c.className = cls; }
      c.textContent = txt;
    });
    setText($('#bp-kills'), '击杀 ' + b.kills + ' · 漏过 ' + b.leaks);

    /* 战报：最近 9 条，新的在上 */
    const lastTxt = b.log.length ? b.log[b.log.length - 1].text + b.log.length : '';
    const log = $('#bp-log');
    if (log && log.__k !== lastTxt) {
      log.__k = lastTxt;
      const start = Math.max(0, b.log.length - 9);
      let lh = '';
      for (let i = b.log.length - 1; i >= start; i--) {
        const g = b.log[i];
        lh += '<div class="lg ' + (g.big ? 'big' : '') + '"><span class="lt">' + (g.t != null ? g.t.toFixed(0) + 's' : '') + '</span><span>' + g.text + '</span></div>';
      }
      log.innerHTML = lh;
    }
    /* 新出现的大事件 → 顶部横幅 */
    if (b.log.length > ui.seenLog) {
      for (let i = ui.seenLog; i < b.log.length; i++) {
        const g = b.log[i];
        if (g.big && g.t != null) showBanner(g.text, '');
      }
      ui.seenLog = b.log.length;
    }
    const fb = $('.flagbtn'); if (fb) { const used = s.flagUsed; if (fb.__u !== used) { fb.__u = used; fb.classList.toggle('used', used); } }
  }

  /* ==========================================================================
   * 顶部横幅 / 舞台提示
   * ======================================================================== */
  function showBanner(title, sub, bad) {
    const el = $('#banner'); if (!el || !title) return;
    el.className = 'banner' + (bad ? ' bad' : '');
    el.innerHTML = '<b>' + title + '</b>' + (sub ? '<span>' + sub + '</span>' : '');
    void el.offsetWidth;
    el.classList.add('show');
  }

  function renderHint() {
    const s = st(), el = $('#stage-hint'); if (!el) return;
    let txt = '', warn = false;
    const sel = ui.sel;
    if (s.phase === 'tide') txt = '潮水正在收回石板…';
    else if (s.phase === 'prep') {
      if (sel && sel.src === 'bench') { const u = s.bench[sel.idx]; if (u) txt = '已选中「' + D.CARD_BY_ID[u.id].name + '」— 点一块发亮的干石板让他上阵（再点他一次取消）'; }
      else if (sel && sel.src === 'board') { const u = s.board[sel.tile]; if (u) txt = '已选中「' + D.CARD_BY_ID[u.id].name + '」— 点另一块石板换位 · 点待渡棚收回 · 或看下方卖出'; }
      else if (sel && sel.src === 'equip') { const eqid = s.equips[sel.idx]; if (eqid) txt = '已选中装备「' + D.EQUIP_BY_ID[eqid].name + '」— 再点一个人给他装上'; }
      else if (game.deployedCount() === 0) { txt = '先买一张卡（3 盐币），点待渡棚里的他，再点一块干石板让他上阵'; warn = true; }
      else if (game.deployedCount() < game.popLimit() && s.bench.some(Boolean)) txt = '待渡棚里还有人 — 灯油还剩 ' + (game.popLimit() - game.deployedCount()) + ' 份，可以再上阵';
      else txt = '点人再点石板可以换位 · 摆好了按「开始战斗」';
    } else if (s.phase === 'battle') {
      const fl = D.FLAG_BY_ID[s.flag];
      txt = s.flagUsed ? '旗语已经用过 · 撑到潮水退去' : '限时 30 秒 · 顶不住就吹响旗语「' + fl.name + '」（本关限一次）';
    } else if (s.phase === 'result') txt = '潮汐窗口结束';
    setText(el, txt);
    const cls = 'stage-hint' + (warn ? ' warn' : '');
    if (el.__cls !== cls) { el.__cls = cls; el.className = cls; }
  }

  function renderAll() {
    if (ui.screen !== 'scr-game') return;
    const s = st();
    updateHud();
    const prep = $('#panel-prep'), bat = $('#panel-battle');
    const isPrep = s.phase === 'prep', isBat = !!(s.battle && (s.phase === 'battle' || s.phase === 'result'));
    prep.classList.toggle('hidden', !isPrep);
    bat.classList.toggle('hidden', !isBat);
    if (isPrep) renderPrep();
    if (isBat) {
      if (ui.battleRef !== s.battle) renderBattlePanel(); else updateBattleLive();
    }
    renderActionbar();
    renderHint();
  }

  /* ==========================================================================
   * 点击交互：石板 / 待渡棚 / 装备栏
   * ======================================================================== */
  function handleTileClick(tile) {
    const s = st();
    if (s.phase !== 'prep' || ui.modal) return;
    const sel = ui.sel;

    if (sel && sel.src === 'bench') {
      if (s.flooded.has(tile)) { toast('这块石板已经被潮收回，站不了人', true); return; }
      const r = game.placeFromBench(sel.idx, tile);
      if (r.ok) { ui.sel = null; Sfx.play('place', s.sound); refreshPrep(); }
      else { toast(r.msg || '放不下', true); Sfx.play('fail', s.sound); }
      return;
    }
    if (sel && sel.src === 'board') {
      if (tile === sel.tile) { ui.sel = null; Sfx.play('click', s.sound); refreshPrep(); return; }
      if (s.flooded.has(tile)) { toast('那块石板已经被潮收回', true); return; }
      const r = game.moveBoard(sel.tile, tile);
      if (r.ok) { ui.sel = null; Sfx.play('place', s.sound); refreshPrep(); }
      return;
    }
    if (sel && sel.src === 'equip') {
      const u2 = s.board[tile];
      if (!u2) { toast('这块石板上没有人', true); return; }
      const eqId = s.equips[sel.idx];
      const r = game.equipItem(sel.idx, u2);
      if (r.ok) { ui.sel = null; Sfx.play('click', s.sound); if (eqId) toast('「' + D.EQUIP_BY_ID[eqId].name + '」装到了 ' + D.CARD_BY_ID[u2.id].name + ' 身上'); refreshPrep(); }
      else toast(r.msg || '', true);
      return;
    }
    if (s.board[tile]) { ui.sel = { src: 'board', tile: tile }; Sfx.play('click', s.sound); refreshPrep(); }
    else if (s.flooded.has(tile)) toast('这块石板已经被潮收回 · 还剩 ' + (E.CELLS - s.flooded.size) + ' 块干石板');
  }

  function handleBench(idx) {
    const s = st();
    if (s.phase !== 'prep' || ui.modal) return;
    const sel = ui.sel, u = s.bench[idx];
    if (sel && sel.src === 'equip') {
      if (!u) { toast('这个位置是空的', true); return; }
      const r = game.equipItem(sel.idx, u);
      if (r.ok) { ui.sel = null; Sfx.play('click', s.sound); refreshPrep(); } else toast(r.msg || '', true);
      return;
    }
    if (sel && sel.src === 'bench') {
      if (sel.idx === idx) { ui.sel = null; Sfx.play('click', s.sound); }
      else { game.swapBench(sel.idx, idx); ui.sel = null; Sfx.play('place', s.sound); }
      refreshPrep(); return;
    }
    if (sel && sel.src === 'board') {
      if (u) { toast('待渡棚这一格有人了，先点一个空位', true); return; }
      const r = game.toBench(sel.tile);
      if (r.ok) { ui.sel = null; Sfx.play('place', s.sound); refreshPrep(); } else toast(r.msg || '', true);
      return;
    }
    if (!u) return;
    ui.sel = { src: 'bench', idx: idx }; Sfx.play('click', s.sound); refreshPrep();
  }

  function handleBag(idx) {
    const s = st();
    if (s.phase !== 'prep' || ui.modal) return;
    const sel = ui.sel, u = selUnit();
    if (sel && (sel.src === 'bench' || sel.src === 'board')) {
      if (!u) { ui.sel = null; refreshPrep(); return; }
      const eqId = s.equips[idx];
      const r = game.equipItem(idx, u);
      if (r.ok) { ui.sel = null; Sfx.play('click', s.sound); if (eqId) toast('「' + D.EQUIP_BY_ID[eqId].name + '」装到了 ' + D.CARD_BY_ID[u.id].name + ' 身上'); refreshPrep(); }
      else toast(r.msg || '', true);
      return;
    }
    ui.sel = (sel && sel.src === 'equip' && sel.idx === idx) ? null : { src: 'equip', idx: idx };
    Sfx.play('click', s.sound); refreshPrep();
  }

  /* ==========================================================================
   * 弹窗
   * ======================================================================== */
  function openModal(kind, data) {
    ui.modal = { kind: kind, data: data || null };
    renderModal();
    const m = $('#modal'); m.classList.remove('hidden'); m.setAttribute('aria-hidden', 'false');
    Sfx.play('open', st().sound);
  }
  function closeModal(silent) {
    ui.modal = null; ui.confirmCb = null;
    const m = $('#modal');
    if (m) { m.classList.add('hidden'); m.setAttribute('aria-hidden', 'true'); m.innerHTML = ''; }
    if (!silent && ui.screen === 'scr-game') { ui.lastTs = 0; renderAll(); }
  }

  function buildFlagModal(swap) {
    const s = st();
    const cards = D.FLAGS.map(function (f, i) {
      const cur = swap && s.flag === f.id;
      return '<button class="fcard ' + (cur ? 'cur' : '') + '" data-act="pick-flag" data-id="' + f.id + '"><span class="kbd">' + (i + 1) + '</span><span class="fg">' + FLAG_GLYPH[f.id] + '</span><h4>' + f.name + '</h4><p>' + f.desc + '</p>' +
        '<span class="fcost">' + (cur ? '当前旗语' : swap ? '换旗 · 盐币 ' + CFG.flagSwapCost : '免费选择') + '</span></button>';
    }).join('');
    return '<div class="modal-card">' + (swap ? '<button class="m-x" data-act="close-modal">×</button>' : '') +
      '<div class="m-k">旗 语 · 四 选 一</div>' +
      '<h3 class="m-t">' + (swap ? '换一面旗' : '这一关，你举哪面旗？') + '</h3>' +
      '<p class="m-sub">' + (swap ? '换旗要花 <b style="color:#FFB25C">' + CFG.flagSwapCost + '</b> 盐币，选好就带到本关结束。战斗中只能吹响一次。' : '每关开始时从四面旗里选一面带进战斗，战斗中限用一次。战斗中想换旗要花 ' + CFG.flagSwapCost + ' 盐币。') + '</p>' +
      '<div class="flag-grid">' + cards + '</div></div>';
  }

  function buildResultModal() {
    const s = st(), res = s.result, b = s.battle, lv = game.level();
    if (!res) return '';
    const win = res.win, last = lv.n >= D.LEVELS.length;
    const title = win ? (res.flawless ? '无伤退潮' : '潮退了') : res.reason || '潮水没过了石板';
    const total = b ? b.waves.length : lv.waves.length;
    const cells =
      '<div class="res-cell ' + (res.lamp >= CFG.lampMax ? 'good' : 'flame') + '"><span>锚灯剩余</span><b>' + res.lamp + '<small>/100</small></b></div>' +
      '<div class="res-cell"><span>守住波次</span><b>' + res.wavesCleared + '<small>/' + total + '</small></b></div>' +
      '<div class="res-cell"><span>击杀</span><b>' + res.kills + '</b></div>' +
      '<div class="res-cell"><span>漏过</span><b>' + res.leaks + '</b></div>';
    let gold = '<div class="res-gold">' +
      '<div class="rg-row"><span>本关起始盐币</span><b>' + res.goldStart + '</b></div>' +
      '<div class="rg-row"><span>守住波次 ' + Math.round(res.goldWave / CFG.waveGold) + ' 波（每波 +' + CFG.waveGold + '）</span><b>+' + res.goldWave + '</b></div>';
    if (win) {
      gold += '<div class="rg-row"><span>通关</span><b>+' + res.goldClear + '</b></div>' +
        '<div class="rg-row"><span>无伤（锚灯未灭）</span><b>' + (res.flawless ? '+' + res.goldFlawless : '—') + '</b></div>' +
        '<div class="rg-row total"><span>战后盐币</span><b>' + res.goldAfter + '</b></div>' +
        '<div class="rg-row"><span>结转到下一关（一半，上限 ' + CFG.carryCap + '）</span><b>' + res.carry + '</b></div>';
    } else {
      gold += '<div class="rg-row total"><span>战后盐币（重试本关时重置为 ' + CFG.startGold + '）</span><b>' + res.goldAfter + '</b></div>';
    }
    gold += '</div>';
    let tip = '';
    if (!win) {
      if (lv.boss === 'colossus') tip = '锈甲巨像的盐壳怕盐誓：带一个盐誓单位（短剑佣兵 / 盐誓剑豪）能剥它的甲，护甲跌破一半会直接碎裂。';
      else if (lv.boss === 'faceless') tip = '无面骑士会复制你人口最多的职业——换个站位，或者少带一个那种职业，它复制到的就更弱。';
      else if (lv.boss === 'choir') tip = '合唱团指挥每 8 秒召出两个小怪——把游侠、术士摆在中间两列，或者吹「号角」抢一波输出。';
      else if (lv.boss === 'throne') tip = '潮下王座每掉三分之一血就吞一块靠海的石板——把最关键的人放在靠岸的石板上。';
      else if (res.lamp <= 0) tip = '漏一个潮下的 −' + CFG.leakLossMelee + ' 锚灯。四条排都要有人挡：守卫站最靠海的石板，游侠和术士站中间两列。';
      else tip = '三十秒结束时比的是双方剩余血量百分比。啃不动关底时，优先保住自己的血线，别让前排白白倒下。';
    } else if (res.lamp < CFG.lampMax) {
      tip = '这一关漏了 ' + res.leaks + ' 个，锚灯剩 ' + res.lamp + '。满锚灯通关能多拿 ' + CFG.flawlessGold + ' 盐币，还能在回廊图上留下「无伤」。';
    } else if (res.flawless) {
      tip = '无伤退潮：' + CFG.flawlessGold + ' 盐币奖励已入账。';
    }
    let btns = '<button class="btn ghost" data-act="to-map">回廊图</button>';
    if (win) btns += '<button class="btn primary" data-act="next-level">' + (last ? '终 幕 →' : '下一关 →') + '</button>';
    else btns += '<button class="btn primary" data-act="retry-level">重试本关</button>';
    return '<div class="modal-card">' +
      '<div class="m-k">' + chapterLabel(lv.chapter) + ' · 第 ' + lv.n + ' 关 · ' + lv.title + '</div>' +
      '<div class="res-hero"><div class="res-title ' + (win ? '' : 'lose') + '">' + (win ? (res.flawless ? '无伤退潮' : '潮退了') : '没守住') + '</div><div class="res-reason">' + (win ? '「' + res.reason + '」' : '「' + res.reason + '」') + '</div></div>' +
      '<div class="res-grid">' + cells + '</div>' + gold +
      (tip ? '<div class="res-tip"><b>提示 · </b>' + tip + '</div>' : '') +
      '<div class="m-btns">' + btns + '</div></div>';
  }

  function buildHelpModal() {
    return '<div class="modal-card"><button class="m-x" data-act="close-modal">×</button>' +
      '<div class="m-k">怎 么 玩</div><h3 class="m-t">潮蚀回廊 · 玩法速览</h3>' +
      '<p class="m-sub">潮水从海那头（画面右侧）往岸上收，一列一列地吞掉六边形石板。你要做的只有一件事：用有限的人和有限的时间，把潮下的挡在石板之外。</p>' +
      '<div class="help">' +
      '<div class="help-sec"><h5>目标</h5><p>守住<b>锚灯</b>（100 点）。每漏过一个潮下的 −10，漏过关底 −20；锚灯归零、或石板上一个人都不剩，就输了。清光所有波次、或撑满 30 秒且剩余血量百分比高于对方，就赢了。</p></div>' +
      '<div class="help-sec"><h5>一关四段</h5><p><b>海啸</b>（潮水先收走石板，上面的人退回待渡棚）→ <b>整备 60 秒</b>（买人、摆位、选旗语）→ <b>战斗 30 秒</b>（按 1/30 秒步进的确定性战斗）→ <b>结算 5 秒</b>（盐币结转）。</p></div>' +
      '<div class="help-sec"><h5>石板与灯油</h5><p>棋盘 7×4 共 28 块。第 1 关有 28 块石板、3 份灯油；到第 20 关只剩 5 块干石板，灯油却有 8 份。灯油（人口）只限制<b>上阵</b>人数，多出来的人留在待渡棚。</p></div>' +
      '<div class="help-sec"><h5>同誓（羁绊）</h5><p>四方旗帜：白垩（护甲）、盐誓（攻击）、修会（技能）、叛教（伤害）；四类职业：守卫（生命）、剑士（攻击）、游侠（攻速）、术士（冷却）。各自按 <b>2 / 4 / 6</b> 人叠三档，同一张卡同时吃阵营与职业两套。</p></div>' +
      '<div class="help-sec"><h5>盐币</h5><p>每关起始 20；每清一波 +4；通关 +6；无伤 +4；剩下的<b>一半</b>（上限 15）结转到下一关。买卡 3、装备 2、换旗 4、换一批 2（每关首次免费）。卖出按 3 / 9 / 27 全价返还。</p></div>' +
      '<div class="help-sec"><h5>升星与伤害</h5><p>三张同名自动升一星，最高三星：生命 ×1.75 / ×2.6，攻击 ×1.6 / ×2.4。伤害 = 攻击 × 100 ÷（100 + 护甲）；「真实伤害」无视护甲。</p></div>' +
      '<div class="help-sec"><h5>旗语</h5><p>整备开始时四选一：熄灭（全场定身 2 秒）、补石（修回 1 块石板 + 全队回复 200）、号角（全队攻速 +30% 持续 5 秒）、退潮（把敌人推退一格）。战斗中<b>限用一次</b>。</p></div>' +
      '<div class="help-sec"><h5>操作</h5><p>点待渡棚的人 → 点发亮的石板让他上阵；点石板上的人 → 点另一块石板换位、点待渡棚收回、或看下方卖出 / 卸下。点装备栏的装备 → 再点一个人装上。快捷键：<kbd>1</kbd>–<kbd>5</kbd> 买卡、<kbd>R</kbd> 换一批、<kbd>F</kbd> 旗语、<kbd>空格</kbd> 开始战斗、<kbd>S</kbd> 卖出、<kbd>Esc</kbd> 取消 / 菜单。</p></div>' +
      '</div><div class="m-btns"><button class="btn primary" data-act="close-modal">知道了</button></div></div>';
  }

  function buildMenuModal() {
    const on = Sfx.isEnabled();
    return '<div class="modal-card narrow"><button class="m-x" data-act="close-modal">×</button>' +
      '<div class="m-k">暂 停</div><h3 class="m-t">潮水停了一瞬</h3>' +
      '<p class="m-sub">整备倒计时与战斗都已暂停。</p>' +
      '<div class="menu-list">' +
        '<button class="btn primary" data-act="close-modal">继续</button>' +
        '<button class="btn" data-act="menu-help">玩法说明</button>' +
        '<button class="btn" data-act="sound">音效：' + (on ? '开' : '关') + '</button>' +
        '<button class="btn" data-act="menu-retry">重新开始本关</button>' +
        '<button class="btn ghost" data-act="to-map">返回回廊图</button>' +
      '</div></div>';
  }

  function buildConfirmModal() {
    const d = (ui.modal && ui.modal.data) || {};
    return '<div class="modal-card narrow"><button class="m-x" data-act="close-modal">×</button>' +
      '<div class="m-k">请 确 认</div><h3 class="m-t">' + (d.title || '确定吗？') + '</h3>' +
      '<p class="m-sub">' + (d.text || '') + '</p>' +
      '<div class="m-btns"><button class="btn ghost" data-act="close-modal">' + (d.cancelText || '再想想') + '</button>' +
      '<button class="btn primary" data-act="confirm-ok">' + (d.okText || '确定') + '</button></div></div>';
  }

  function renderModal() {
    const m = $('#modal');
    if (!ui.modal || !m) return;
    let html = '';
    switch (ui.modal.kind) {
      case 'flag': html = buildFlagModal(ui.modal.data && ui.modal.data.mode === 'swap'); break;
      case 'result': html = buildResultModal(); break;
      case 'help': html = buildHelpModal(); break;
      case 'menu': html = buildMenuModal(); break;
      case 'confirm': html = buildConfirmModal(); break;
    }
    m.innerHTML = html;
  }

  /* ==========================================================================
   * 动作分发
   * ======================================================================== */
  function pickFlagById(id) {
    const s = st();
    if (ui.modal && ui.modal.data && ui.modal.data.mode === 'swap') {
      const r = game.swapFlag(id);
      if (!r.ok) { toast(r.msg || '', true); Sfx.play('fail', s.sound); return; }
      if (r.cost) toast('换旗 · 盐币 −' + r.cost);
    } else {
      game.chooseFlag(id);
    }
    closeModal(true);
    Sfx.play('bell', s.sound);
    renderAll();
  }

  function handleAct(act, el) {
    const s = st();
    switch (act) {
      case 'continue': doContinue(); break;
      case 'new-game': {
        const sv = readSave();
        if (sv && sv.done && sv.done.length) {
          ui.confirmCb = doNewGame;
          ui.modal = { kind: 'confirm', data: { title: '重新开始航行？', text: '现有存档（第 ' + (sv.level || 1) + ' 关）会被覆盖，从第一关重新走一遍。', okText: '重新开始' } };
          renderModal(); $('#modal').classList.remove('hidden'); $('#modal').setAttribute('aria-hidden', 'false');
        } else doNewGame();
        break;
      }
      case 'open-help': openModal('help'); break;
      case 'confirm-ok': { const cb = ui.confirmCb; closeModal(true); if (cb) cb(); break; }
      case 'to-title': closeModal(true); hideTideAnim(); showScreen('scr-title'); refreshTitle(); break;
      case 'to-map': toMap(); break;
      case 'to-ending': showScreen('scr-ending'); renderEnding(); break;
      case 'enter-level': Sfx.play('click', s.sound); enterLevel(+el.dataset.n); break;
      case 'buy-card': {
        const r = game.buyCard(+el.dataset.slot);
        if (r.ok) { ui.sel = null; Sfx.play('buy', s.sound); refreshPrep(); } else { toast(r.msg || '', true); Sfx.play('fail', s.sound); }
        break;
      }
      case 'buy-equip': {
        const r = game.buyEquip();
        if (r.ok) { Sfx.play('buy', s.sound); refreshPrep(); } else { toast(r.msg || '', true); Sfx.play('fail', s.sound); }
        break;
      }
      case 'refresh': {
        if (s.phase !== 'prep') break;
        const r = game.refreshShop();
        if (r.ok) { Sfx.play('refresh', s.sound); refreshPrep(); } else { toast(r.msg || '', true); Sfx.play('fail', s.sound); }
        break;
      }
      case 'bench': handleBench(+el.dataset.idx); break;
      case 'equip-bag': handleBag(+el.dataset.idx); break;
      case 'sell': {
        const u = selUnit(); if (!u) break;
        const r = game.sellUnit(u);
        if (r.ok) { ui.sel = null; toast('卖出 ' + D.CARD_BY_ID[u.id].name + ' · 盐币 +' + r.price); Sfx.play('sell', s.sound); refreshPrep(); }
        else toast(r.msg || '', true);
        break;
      }
      case 'to-bench': {
        if (!ui.sel || ui.sel.src !== 'board') break;
        const r = game.toBench(ui.sel.tile);
        if (r.ok) { ui.sel = null; Sfx.play('place', s.sound); refreshPrep(); } else toast(r.msg || '', true);
        break;
      }
      case 'unequip': {
        const u = selUnit(); if (!u) break;
        const r = game.unequipItem(u);
        if (r.ok) { Sfx.play('click', s.sound); refreshPrep(); } else toast(r.msg || '', true);
        break;
      }
      case 'deselect': ui.sel = null; Sfx.play('click', s.sound); refreshPrep(); break;
      case 'open-flag': openModal('flag', { mode: s.flagChosen ? 'swap' : 'free' }); break;
      case 'pick-flag': pickFlagById(el.dataset.id); break;
      case 'start-battle': startBattle(); break;
      case 'use-flag': {
        const r = game.useFlag();
        if (r.ok) { renderActionbar(); } else toast(r.msg || '', true);
        break;
      }
      case 'speed': s.speed = s.speed === 1 ? 2 : 1; Sfx.play('click', s.sound); updateHud(); break;
      case 'sound': Sfx.setEnabled(!Sfx.isEnabled()); s.sound = Sfx.isEnabled(); saveSound(); updateHud(); if (ui.modal && ui.modal.kind === 'menu') renderModal(); break;
      case 'open-menu': openModal('menu'); break;
      case 'menu-help': openModal('help'); break;
      case 'menu-retry': doRetry(); break;
      case 'close-modal': closeModal(); break;
      case 'next-level': doNext(); break;
      case 'retry-level': doRetry(); break;
      case 'pick-ending': game.setEndingChoice(el.dataset.key); Sfx.play('bell', s.sound); renderEnding(); checkpoint(); break;
    }
  }

  document.addEventListener('click', function (ev) {
    const el = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!el || el.disabled) return;
    Sfx.unlock();
    handleAct(el.dataset.act, el);
  });
  document.addEventListener('pointerdown', function () { Sfx.unlock(); }, { passive: true });

  document.addEventListener('keydown', function (ev) {
    const k = ev.key;
    Sfx.unlock();
    if (ui.modal) {
      if (k === 'Escape') {
        const kind = ui.modal.kind;
        if (kind === 'result') return;
        if (kind === 'flag' && !(ui.modal.data && ui.modal.data.mode === 'swap')) return;
        closeModal(); return;
      }
      if (ui.modal.kind === 'flag' && /^[1-4]$/.test(k)) { const f = D.FLAGS[+k - 1]; if (f) pickFlagById(f.id); }
      return;
    }
    if (ui.screen !== 'scr-game') return;
    const s = st();
    if (k === 'Escape') {
      if (s.phase === 'prep' && ui.sel) { ui.sel = null; refreshPrep(); } else openModal('menu');
      return;
    }
    if (s.phase === 'prep') {
      if (/^[1-5]$/.test(k)) { handleAct('buy-card', { dataset: { slot: String(+k - 1) } }); ev.preventDefault(); }
      else if (k === 'r' || k === 'R') handleAct('refresh', { dataset: {} });
      else if (k === ' ' || k === 'Enter') { ev.preventDefault(); startBattle(); }
      else if (k === 'f' || k === 'F') openModal('flag', { mode: s.flagChosen ? 'swap' : 'free' });
      else if (k === 's' || k === 'S') handleAct('sell', { dataset: {} });
      else if (k === 'b' || k === 'B') handleAct('to-bench', { dataset: {} });
    } else if (s.phase === 'battle') {
      if (k === 'f' || k === 'F' || k === ' ') { ev.preventDefault(); handleAct('use-flag', { dataset: {} }); }
    }
  });

  /* ==========================================================================
   * 引擎事件 → 横幅 / 音效
   * ======================================================================== */
  game.on(function (ev) {
    const s = st();
    if (ev.type === 'sfx') Sfx.play(ev.kind, s.sound);
    else if (ev.type === 'banner') showBanner(ev.title, ev.sub);
    else if (ev.type === 'star') { showBanner(ev.name + ' 升到 ' + ev.star + ' 星', '生命 ×' + D.STAR_MULT.hp[ev.star - 1] + ' · 攻击 ×' + D.STAR_MULT.atk[ev.star - 1]); Sfx.play('star', s.sound); }
    else if (ev.type === 'result') { ui.resultDelay = 0.95; }
  });

  /* ==========================================================================
   * 主循环
   * ======================================================================== */
  function tick(dt) {
    if (ui.screen !== 'scr-game') return;
    const s = st();
    if (ui.modal) return;
    if (s.phase === 'tide') {
      ui.tideT -= dt;
      updateHud();
      if (ui.tideT <= 0) finishTide();
    } else if (s.phase === 'prep') {
      ui.prepT -= dt;
      if (ui.prepT <= 0) {
        ui.prepT = 0;
        if (game.deployedCount() > 0) { startBattle(); return; }
      }
      updateHud();
      tickPrepSub();
    } else if (s.phase === 'battle') {
      ui.battleAcc += dt * (s.speed || 1);
      let steps = 0;
      while (ui.battleAcc >= CFG.stepSeconds && steps < 10 && s.phase === 'battle') {
        game.stepBattle(CFG.stepSeconds);
        ui.battleAcc -= CFG.stepSeconds;
        steps++;
      }
      if (ui.battleAcc > CFG.stepSeconds * 10) ui.battleAcc = 0;
      ui.liveT -= dt;
      if (ui.liveT <= 0) { ui.liveT = 0.1; updateHud(); updateBattleLive(); }
      if (s.phase === 'result' && !ui.resultShown) {
        ui.resultDelay -= dt;
        if (ui.resultDelay <= 0) showResult();
      }
    } else if (s.phase === 'result') {
      if (!ui.resultShown) {
        ui.resultDelay -= dt;
        updateHud();
        if (ui.resultDelay <= 0) showResult();
      }
    }
  }

  let lastTs = 0;
  function frame(ts) {
    const dt = Math.min(0.05, lastTs ? (ts - lastTs) / 1000 : 0.016);
    lastTs = ts; NOW += dt;
    tick(dt);
    if (ui.screen === 'scr-game') drawGame(NOW);
    requestAnimationFrame(frame);
  }

  function init() {
    resizeCanvas();
    window.addEventListener('resize', function () { if (ui.screen === 'scr-game') resizeCanvas(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { if (ui.screen === 'scr-game') resizeCanvas(); }, 250); });
    const m = $('#modal');
    m.addEventListener('click', function (ev) {
      if (ev.target !== m) return;
      const kind = ui.modal && ui.modal.kind;
      if (kind === 'help' || kind === 'confirm' || kind === 'menu' || (kind === 'flag' && ui.modal.data && ui.modal.data.mode === 'swap')) closeModal();
    });
    refreshTitle();
    showScreen('scr-title');
    requestAnimationFrame(frame);
  }

  /* 调试 / 自动化测试入口（不影响游戏逻辑） */
  window.TC_UI = {
    game: game, ui: ui, Sfx: Sfx,
    flow: {
      enterLevel: enterLevel, beginLevelFlow: beginLevelFlow, finishTide: finishTide, doNext: doNext, doRetry: doRetry,
      showResult: showResult, refreshPrep: refreshPrep, renderAll: renderAll, renderMap: renderMap, renderEnding: renderEnding,
      doContinue: doContinue, doNewGame: doNewGame, toMap: toMap, startBattle: startBattle, pickFlagById: pickFlagById,
    },
    tileClientPos: function (idx) {
      const r = cv.getBoundingClientRect();
      return { x: r.left + SX(idx % E.COLS), y: r.top + SY((idx / E.COLS) | 0), w: W, h: H };
    },
  };

  init();

})();

/* ============================================================================
 * 潮蚀回廊 · TIDE CORRIDOR — 规则引擎（纯逻辑，不碰 DOM）
 * 负责：棋盘与潮水、商店与卡池、升星与装备、羁绊加成、确定性战斗模拟、结算与结转
 * 浏览器里挂在 window.TC_ENGINE；Node 里可 require（用于无头自测与数值模拟）
 * ========================================================================== */
(function (root) {
  'use strict';

  const D = root.TC_DATA || (typeof require !== 'undefined' ? require('./data.js') : null);
  const CFG = D.CONFIG;

  const COLS = 7, ROWS = 4, CELLS = COLS * ROWS;

  /* 潮水吞格顺序：从海那头（第 6 列）往岸上（第 0 列）一列列收，同列按排 0→3 */
  const FLOOD_ORDER = (function () {
    const order = [];
    for (let col = COLS - 1; col >= 0; col--) {
      for (let row = 0; row < ROWS; row++) order.push(row * COLS + col);
    }
    return order;
  })();

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function tierOf(count) { return count >= 6 ? 2 : count >= 4 ? 1 : count >= 2 ? 0 : -1; }
  function sellPrice(star) { return [3, 9, 27][star - 1] || 3; }

  function createEngine(options) {
    options = options || {};
    const rng = options.rng || Math.random;
    let listener = null;
    let S = freshState();

    /* ------------------------------------------------------------------ 状态 */
    function freshState() {
      return {
        level: 1, maxUnlocked: 1, gold: CFG.startGold, carry: 0,
        board: new Array(CELLS).fill(null),
        bench: new Array(CFG.benchSize).fill(null),
        equips: [],
        flooded: new Set(),
        shop: { units: [null, null, null, null, null], equip: null },
        refreshFree: true,
        flag: 'blind', flagChosen: false, flagUsed: false,
        nextUid: 1,
        done: new Set(), flawless: new Set(),
        phase: 'map', prepT: CFG.prepSeconds,
        battle: null, result: null, endingChoice: null,
        speed: 1, sound: true,
      };
    }

    function emit(event) { if (listener) listener(event); }

    /* ------------------------------------------------------------ 基础查询 */
    function level() { return D.LEVELS[S.level - 1]; }
    function chapter() { return D.CHAPTERS[Math.ceil(S.level / 5) - 1]; }
    function card(id) { return D.CARD_BY_ID[id]; }
    function deployed() { return S.board.filter(Boolean).length; }
    function popLimit() { return level().pop; }
    function itemCount(id) {
      let n = 0;
      S.board.forEach(function (u) { if (u && u.id === id) n++; });
      S.bench.forEach(function (u) { if (u && u.id === id) n++; });
      return n;
    }

    function makeUnit(id, star) {
      return {
        uid: S.nextUid++, id: id, star: star || 1, equip: null,
        hp: 0, maxhp: 0, alive: true, cd: 0, skcd: 2, shield: 0, atkCount: 0,
      };
    }

    function removeUnitFromSlots(u) {
      const bi = S.bench.indexOf(u);
      if (bi >= 0) { S.bench[bi] = null; return; }
      const ti = S.board.indexOf(u);
      if (ti >= 0) S.board[ti] = null;
    }

    function addEquipToBag(equipId) {
      if (!equipId) return;
      if (S.equips.length < CFG.equipBagSize) S.equips.push(equipId);
      else S.gold += CFG.equipCost; // 装备栏满：自动折成盐币
    }

    /** 把一个人安置到空位：优先待渡棚，其次空的干石板，都没有就折成盐币 */
    function stashUnit(u) {
      const bi = S.bench.indexOf(null);
      if (bi >= 0) { S.bench[bi] = u; return 'bench'; }
      for (let i = 0; i < CELLS; i++) {
        if (!S.board[i] && !S.flooded.has(i)) { S.board[i] = u; return 'board'; }
      }
      S.gold += sellPrice(u.star);
      return 'sold';
    }

    /* -------------------------------------------------------------- 新局/存读 */
    function newGame() {
      S = freshState();
      startLevel(1);
      return S;
    }

    function serialize() {
      return {
        v: 2, level: S.level, maxUnlocked: S.maxUnlocked, gold: S.gold, carry: S.carry,
        board: S.board, bench: S.bench, equips: S.equips.slice(),
        flag: S.flag, nextUid: S.nextUid,
        done: Array.from(S.done), flawless: Array.from(S.flawless),
        sound: S.sound, endingChoice: S.endingChoice,
      };
    }

    function loadState(saved) {
      if (!saved || saved.v !== 2) return false;
      S = freshState();
      S.level = saved.level || 1; S.maxUnlocked = saved.maxUnlocked || 1;
      S.gold = saved.gold || CFG.startGold; S.carry = saved.carry || 0;
      S.board = (saved.board || []).slice(0, CELLS); while (S.board.length < CELLS) S.board.push(null);
      S.bench = (saved.bench || []).slice(0, CFG.benchSize); while (S.bench.length < CFG.benchSize) S.bench.push(null);
      S.equips = (saved.equips || []).slice();
      S.flag = saved.flag || 'blind'; S.nextUid = saved.nextUid || 1;
      S.done = new Set(saved.done || []); S.flawless = new Set(saved.flawless || []);
      S.sound = saved.sound !== false; S.endingChoice = saved.endingChoice || null;
      S.phase = 'map';
      return true;
    }

    /* ------------------------------------------------------------ 关卡与潮水 */
    function startLevel(n) {
      n = n || S.level;
      if (n < 1 || n > D.LEVELS.length) return false;
      if (n > S.maxUnlocked) return false;
      S.level = n;
      S.gold = CFG.startGold + (S.carry || 0);
      S.carry = 0;
      S.phase = 'tide';
      S.battle = null; S.result = null;
      S.flagUsed = false; S.flagChosen = false;
      S.prepT = CFG.prepSeconds; S.refreshFree = true; S.speed = 1;
      S.shop = { units: [null, null, null, null, null], equip: null };
      applyFlood(level());
      for (let i = 0; i < CELLS; i++) {
        const u = S.board[i];
        if (u) { u.alive = true; u.hp = 0; u.maxhp = 0; u.shield = 0; u.cd = 0; u.skcd = 0; }
      }
      return true;
    }

    function applyFlood(lv) {
      const swallowCount = Math.max(0, CELLS - lv.tiles);
      S.flooded = new Set(FLOOD_ORDER.slice(0, swallowCount));
      for (let i = 0; i < CELLS; i++) {
        if (S.flooded.has(i) && S.board[i]) {
          const u = S.board[i];
          S.board[i] = null;
          stashUnit(u);
        }
      }
    }

    /** 战斗中的额外吞格（海啸警报 / 潮下王座）：吞掉还没被淹的、最靠海的若干块 */
    function swallowMore(count) {
      const swallowed = [];
      for (const idx of FLOOD_ORDER) {
        if (swallowed.length >= count) break;
        if (S.flooded.has(idx)) continue;
        S.flooded.add(idx);
        swallowed.push(idx);
        if (S.board[idx]) {
          const u = S.board[idx];
          S.board[idx] = null;
          stashUnit(u);
        }
      }
      return swallowed;
    }

    function beginPrep() {
      if (S.phase !== 'tide') return false;
      S.phase = 'prep';
      S.prepT = CFG.prepSeconds;
      S.refreshFree = true;
      S.flagChosen = false;
      rollShop();
      return true;
    }

    /* ---------------------------------------------------------- 商店与卡池 */
    function rollShop() {
      const chapterIdx = clamp(Math.ceil(S.level / 5) - 1, 0, 3);
      const lv = level();
      const rates = lv.rateOverride || D.POOL_RATE[chapterIdx];
      const maxTier = chapterIdx + 1;
      const picked = [];
      const pickedIds = new Set();
      const counts = {};
      D.CARDS.forEach(function (c) { counts[c.id] = itemCount(c.id); });

      function pickTier() {
        let x = rng(), tier = 0;
        while (tier < 3 && x > rates[tier]) { x -= rates[tier]; tier++; }
        if (!rates[tier]) {
          // 该档没有概率：回退到有概率的最高档
          for (let t = 3; t >= 0; t--) if (rates[t]) { tier = t; break; }
        }
        return tier + 1;
      }

      function pickWeighted(pool) {
        let total = 0;
        const weights = pool.map(function (c) { return counts[c.id] >= 2 ? 1.5 : 1; });
        weights.forEach(function (w) { total += w; });
        let x = rng() * total;
        for (let i = 0; i < pool.length; i++) {
          x -= weights[i];
          if (x <= 0) return pool[i];
        }
        return pool[pool.length - 1];
      }

      for (let slot = 0; slot < 5; slot++) {
        let tier = pickTier();
        if (tier > maxTier) tier = maxTier;
        let pool = D.CARDS.filter(function (c) { return c.tier === tier && !pickedIds.has(c.id); });
        // 该档卡不够（已抽完）：逐档往下找
        for (let t = tier - 1; t >= 1 && pool.length === 0; t--) {
          pool = D.CARDS.filter(function (c) { return c.tier === t && !pickedIds.has(c.id); });
        }
        if (pool.length === 0) pool = D.CARDS.filter(function (c) { return c.tier <= maxTier && !pickedIds.has(c.id); });
        if (pool.length === 0) break;
        const chosen = pickWeighted(pool);
        picked.push(chosen);
        pickedIds.add(chosen.id);
      }

      // 保底：五个卡位里至少三面不同的旗
      function factionsInShop() {
        const set = new Set();
        picked.forEach(function (c) { if (c) set.add(c.faction); });
        return set;
      }
      let guard = 0;
      while (factionsInShop().size < 3 && guard < 20) {
        guard++;
        const have = factionsInShop();
        const missing = Object.keys(D.FACTIONS).filter(function (f) { return !have.has(f); });
        if (!missing.length) break;
        // 找一个重复阵营的卡位换掉
        const factionCount = {};
        picked.forEach(function (c) { if (c) factionCount[c.faction] = (factionCount[c.faction] || 0) + 1; });
        let replaceIdx = -1;
        for (let i = picked.length - 1; i >= 0; i--) {
          if (picked[i] && factionCount[picked[i].faction] > 1) { replaceIdx = i; break; }
        }
        if (replaceIdx < 0) break;
        const targetFaction = missing[0];
        let candidates = D.CARDS.filter(function (c) {
          return c.faction === targetFaction && c.tier <= maxTier && !pickedIds.has(c.id);
        });
        if (!candidates.length) {
          candidates = D.CARDS.filter(function (c) { return c.faction === targetFaction && !pickedIds.has(c.id); });
        }
        if (!candidates.length) continue;
        const replacement = pickWeighted(candidates);
        pickedIds.delete(picked[replaceIdx].id);
        picked[replaceIdx] = replacement;
        pickedIds.add(replacement.id);
      }

      S.shop.units = [0, 1, 2, 3, 4].map(function (i) { return picked[i] ? picked[i].id : null; });
      const equipPick = D.EQUIPS[Math.floor(rng() * D.EQUIPS.length)];
      S.shop.equip = equipPick ? equipPick.id : null;
      return S.shop;
    }

    function refreshShop() {
      if (S.phase !== 'prep') return { ok: false, msg: '只能在整备阶段换一批' };
      const cost = S.refreshFree ? 0 : CFG.refreshCost;
      if (S.gold < cost) return { ok: false, msg: '盐币不够' };
      S.gold -= cost;
      S.refreshFree = false;
      rollShop();
      return { ok: true, cost: cost };
    }

    function buyCard(slot) {
      if (S.phase !== 'prep') return { ok: false, msg: '只能在整备阶段买卡' };
      const id = S.shop.units[slot];
      if (!id) return { ok: false, msg: '这个位置已经空了' };
      if (S.gold < CFG.cardCost) return { ok: false, msg: '盐币不够' };
      const benchIdx = S.bench.indexOf(null);
      if (benchIdx < 0) return { ok: false, msg: '待渡棚满了，先卖一张或上阵' };
      S.gold -= CFG.cardCost;
      S.shop.units[slot] = null;
      const unit = makeUnit(id);
      S.bench[benchIdx] = unit;
      autoStar(id);
      return { ok: true, unit: unit, benchIdx: benchIdx };
    }

    function buyEquip() {
      if (S.phase !== 'prep') return { ok: false, msg: '只能在整备阶段买装备' };
      if (!S.shop.equip) return { ok: false, msg: '这件装备已经离开了' };
      if (S.gold < CFG.equipCost) return { ok: false, msg: '盐币不够' };
      if (S.equips.length >= CFG.equipBagSize) return { ok: false, msg: '装备栏满了' };
      S.gold -= CFG.equipCost;
      S.equips.push(S.shop.equip);
      S.shop.equip = null;
      return { ok: true };
    }

    /** 三张同名升一档，最高三星；被合并单位身上的装备转移到保留者或装备栏 */
    function autoStar(id) {
      let upgraded = true;
      while (upgraded) {
        upgraded = false;
        for (let star = 1; star <= 2; star++) {
          const all = [];
          S.board.forEach(function (u) { if (u && u.id === id && u.star === star) all.push(u); });
          S.bench.forEach(function (u) { if (u && u.id === id && u.star === star) all.push(u); });
          if (all.length >= 3) {
            const keep = all.filter(function (u) { return u.equip; })[0] || all[0];
            const others = all.filter(function (u) { return u !== keep; }).slice(0, 2);
            const extraEquips = [];
            others.forEach(function (u) {
              if (u.equip) extraEquips.push(u.equip);
              removeUnitFromSlots(u);
            });
            if (!keep.equip && extraEquips.length) keep.equip = extraEquips.shift();
            extraEquips.forEach(addEquipToBag);
            keep.star = star + 1;
            emit({ type: 'star', name: card(id).name, star: keep.star, unit: keep });
            upgraded = true;
            break;
          }
        }
      }
    }

    function sellUnit(u) {
      if (!u) return { ok: false };
      if (S.phase !== 'prep') return { ok: false, msg: '战斗中不能卖卡' };
      const idx = S.bench.indexOf(u) >= 0 ? S.bench.indexOf(u) : S.board.indexOf(u);
      if (idx < 0) return { ok: false };
      removeUnitFromSlots(u);
      const price = sellPrice(u.star);
      S.gold += price;
      if (u.equip) { addEquipToBag(u.equip); u.equip = null; }
      return { ok: true, price: price };
    }

    function equipItem(invIdx, u) {
      if (S.phase !== 'prep') return { ok: false, msg: '只能在整备阶段装备' };
      if (invIdx < 0 || invIdx >= S.equips.length) return { ok: false };
      if (!u) return { ok: false, msg: '先选一个人' };
      const nextItem = S.equips[invIdx];
      if (u.equip) S.equips[invIdx] = u.equip;
      else S.equips.splice(invIdx, 1);
      u.equip = nextItem;
      return { ok: true };
    }

    function unequipItem(u) {
      if (!u || !u.equip) return { ok: false };
      if (S.equips.length >= CFG.equipBagSize) return { ok: false, msg: '装备栏满了' };
      S.equips.push(u.equip);
      u.equip = null;
      return { ok: true };
    }

    /* -------------------------------------------------------------- 摆位操作 */
    function placeFromBench(benchIdx, tileIdx) {
      if (S.phase !== 'prep') return { ok: false };
      const u = S.bench[benchIdx];
      if (!u) return { ok: false };
      if (tileIdx < 0 || tileIdx >= CELLS) return { ok: false };
      if (S.flooded.has(tileIdx)) return { ok: false, msg: '这块石板已经被潮收回' };
      const occupied = S.board[tileIdx];
      if (!occupied && deployed() >= popLimit()) {
        return { ok: false, msg: '灯油只够照亮 ' + popLimit() + ' 个人' };
      }
      S.bench[benchIdx] = occupied || null;
      S.board[tileIdx] = u;
      return { ok: true };
    }

    function moveBoard(from, to) {
      if (S.phase !== 'prep') return { ok: false };
      if (from === to || !S.board[from] || S.flooded.has(to)) return { ok: false };
      const a = S.board[from], b2 = S.board[to] || null;
      S.board[to] = a; S.board[from] = b2;
      return { ok: true };
    }

    function toBench(tileIdx) {
      if (S.phase !== 'prep') return { ok: false };
      const u = S.board[tileIdx];
      if (!u) return { ok: false };
      const bi = S.bench.indexOf(null);
      if (bi < 0) return { ok: false, msg: '待渡棚满了' };
      S.board[tileIdx] = null;
      S.bench[bi] = u;
      return { ok: true };
    }

    function swapBench(a, b) {
      if (S.phase !== 'prep') return { ok: false };
      const t = S.bench[a]; S.bench[a] = S.bench[b]; S.bench[b] = t;
      return { ok: true };
    }

    /* -------------------------------------------------------------- 同誓羁绊 */
    function bonds() {
      const factions = { white: { count: 0, tier: -1 }, salt: { count: 0, tier: -1 }, lamp: { count: 0, tier: -1 }, heretic: { count: 0, tier: -1 } };
      const classes = { guard: { count: 0, tier: -1 }, sword: { count: 0, tier: -1 }, ranger: { count: 0, tier: -1 }, mage: { count: 0, tier: -1 } };
      S.board.forEach(function (u) {
        if (!u) return;
        const c = card(u.id);
        factions[c.faction].count++;
        classes[c.cls].count++;
      });
      Object.keys(factions).forEach(function (k) { factions[k].tier = tierOf(factions[k].count); });
      Object.keys(classes).forEach(function (k) { classes[k].tier = tierOf(classes[k].count); });
      return { factions: factions, classes: classes };
    }

    /** 单个单位的最终属性：职业基础 × 星级 + 职业同誓 + 阵营同誓 + 旗手光环 + 装备 */
    function stats(u) {
      const cd = card(u.id);
      const base = D.CLASSES[cd.cls];
      const equip = u.equip ? D.EQUIP_BY_ID[u.equip] : null;
      const b = bonds();
      const tf = b.factions[cd.faction].tier;
      const tc = b.classes[cd.cls].tier;

      let hp = base.hp * D.STAR_MULT.hp[u.star - 1];
      let atk = base.atk * D.STAR_MULT.atk[u.star - 1];
      let armor = base.armor;
      let aspd = base.aspd;
      let range = base.range;
      let skillPower = 1;
      let cdr = 0;

      // 职业同誓：只加成同职业的人
      if (tc >= 0) {
        if (base.effect.hpPct) hp *= 1 + base.effect.hpPct[tc];
        if (base.effect.atkPct) atk *= 1 + base.effect.atkPct[tc];
        if (base.effect.aspdPct) aspd *= 1 + base.effect.aspdPct[tc];
        if (base.effect.cdr) cdr = base.effect.cdr[tc];
      }
      // 阵营同誓：加成同旗帜的人
      if (tf >= 0) {
        const fe = D.FACTIONS[cd.faction].effect;
        if (fe.armor) armor += fe.armor[tf];
        if (fe.hpPct) hp *= 1 + fe.hpPct[tf];
        if (fe.atkPct) atk *= 1 + fe.atkPct[tf];
        if (fe.skillPct) skillPower *= 1 + fe.skillPct[tf];
        if (fe.dmgPct) atk *= 1 + fe.dmgPct[tf];
      }
      // 白垩旗手光环：场上另有旗手时全队护甲 +25
      const hasBannerAura = S.board.some(function (x) { return x && x !== u && x.id === 'banner'; });
      if (hasBannerAura) armor += 25;
      // 装备
      if (equip) {
        if (equip.hp) hp += equip.hp;
        if (equip.atk) atk += equip.atk;
        if (equip.armor) armor += equip.armor;
        if (equip.aspdPct) aspd *= 1 + equip.aspdPct;
        if (equip.pct) { hp *= 1 + equip.pct; atk *= 1 + equip.pct; armor *= 1 + equip.pct; }
      }
      return {
        hp: Math.round(hp), atk: Math.round(atk), armor: Math.round(armor),
        aspd: aspd, range: range, skillPower: skillPower, cdr: cdr,
        tf: tf, tc: tc, card: cd, cls: base,
      };
    }

    /* ------------------------------------------------------------ 敌方波次表 */
    /** 当前最靠海的一块干石板所在的列（潮下的从这里下水） */
    function shorelineCol() {
      let shore = 0;
      for (let i = 0; i < CELLS; i++) {
        if (S.flooded.has(i)) continue;
        const col = i % COLS;
        if (col > shore) shore = col;
      }
      return shore;
    }

    function mirrorEnemyType() {
      const order = ['guard', 'sword', 'ranger', 'mage'];
      const counts = { guard: 0, sword: 0, ranger: 0, mage: 0 };
      S.board.forEach(function (u) { if (u) counts[card(u.id).cls]++; });
      let best = 'melee', bestCount = 0;
      order.forEach(function (cls) { if (counts[cls] > bestCount) { bestCount = counts[cls]; best = cls; } });
      return { guard: 'eguard', sword: 'esword', ranger: 'eranger', mage: 'emage' }[best] || 'melee';
    }

    function topPlayerClass() {
      const order = ['guard', 'sword', 'ranger', 'mage'];
      const counts = { guard: 0, sword: 0, ranger: 0, mage: 0 };
      S.board.forEach(function (u) { if (u) counts[card(u.id).cls]++; });
      let best = null, bestCount = 0;
      order.forEach(function (cls) { if (counts[cls] > bestCount) { bestCount = counts[cls]; best = cls; } });
      return best;
    }

    function buildWavePlan(lv, mirrorTypes) {
      const n = lv.n;
      const waveCount = lv.waves ? lv.waves.length : (lv.boss ? 3 : (n <= 4 ? 2 : 3));
      const baseCount = CFG.enemyBaseCount + Math.floor(n / CFG.enemyCountDivisor);
      const waveTimes = [0.5, 8.5, 16.5];
      const mirrorType = mirrorTypes || mirrorEnemyType();
      // 潮下的从「海那头」下水：起点贴着当前最靠海的干石板，保证走到阵前的时间不随吞格变化
      const shoreCol = shorelineCol();
      const waves = [];

      for (let w = 0; w < waveCount; w++) {
        let count = lv.waves ? lv.waves[w] : Math.round((baseCount + w) * (lv.boss ? CFG.bossWaveFactor : 1));
        count = Math.max(1, count);
        const units = [];
        for (let k = 0; k < count; k++) {
          let type;
          if (lv.feature === 'mirror') {
            type = k % 2 === 0 ? mirrorType : (k % 3 === 0 ? 'ranger' : 'melee');
          } else if (lv.feature === 'ranged') {
            type = k % 2 === 0 ? 'ranger' : (k % 4 === 1 ? 'armor' : 'melee');
          } else if (lv.feature === 'swarm') {
            type = k % 3 === 0 ? 'armor' : (k % 4 === 1 ? 'swarm' : 'melee');
          } else if (n <= 2) {
            type = 'melee';
          } else {
            if (n >= 3 && k % 4 === 0) type = 'armor';
            else if (n >= 2 && k % 3 === 1) type = 'ranger';
            else if (n >= 9 && k % 5 === 2) type = 'armor';
            else if (n >= 12 && k % 5 === 4) type = 'swarm';
            else type = 'melee';
          }
          const row = k % ROWS;
          const x = shoreCol + 0.95 + Math.floor(k / ROWS) * 0.42;
          units.push({ type: type, row: row, x: x });
        }
        waves.push({ index: w, t: waveTimes[w], units: units, spawned: false, cleared: false });
      }

      // Boss 固定在最后一波登场
      if (lv.boss) {
        const boss = D.BOSSES[lv.boss];
        waves[waves.length - 1].units.push({ type: 'boss', bossKey: lv.boss, row: 1, x: shoreCol + 1.05, name: boss.name });
      }
      return waves;
    }

    /** 给整备界面看的敌方预告 */
    function enemyPreview() {
      const lv = level();
      const waves = buildWavePlan(lv);
      return waves.map(function (w) {
        const summary = {};
        w.units.forEach(function (u) {
          const key = u.type === 'boss' ? 'boss' : u.type;
          summary[key] = (summary[key] || 0) + 1;
        });
        return { index: w.index, summary: summary };
      });
    }

    /* -------------------------------------------------------------- 战斗开始 */
    function startBattle() {
      if (S.phase !== 'prep') return { ok: false };
      if (!S.board.some(Boolean)) return { ok: false, msg: '先摆一个人上石板' };
      const lv = level();
      const waves = buildWavePlan(lv);
      const b = {
        t: 0, lamp: CFG.lampMax, waves: waves, waveIdx: 0,
        enemies: [], fx: [], log: [], over: false, win: false,
        hornT: 0, surgeDone: false,
        goldStart: S.gold, goldWave: 0, wavesCleared: 0, kills: 0, leaks: 0,
        bossKey: lv.boss || null,
        mirrorType: lv.feature === 'mirror' ? mirrorEnemyType() : null,
        copyClass: lv.boss === 'faceless' ? topPlayerClass() : null,
        bossNote: '',
      };
      S.phase = 'battle';
      S.battle = b;
      b.log.push({ text: (lv.boss ? D.BOSSES[lv.boss].name : '潮下的') + ' 来了 · 守住锚灯', big: true });

      S.board.forEach(function (u) {
        if (!u) return;
        const st = stats(u);
        u.maxhp = st.hp; u.hp = st.hp; u.alive = true; u.shield = 0;
        u.cd = 0.2 + rng() * 0.4; u.skcd = 1.2 + rng() * 1.8; u.atkCount = 0;
      });
      return { ok: true };
    }

    function battleLog(text, big) {
      const b = S.battle;
      if (!b) return;
      b.log.push({ text: text, big: !!big, t: b.t });
      if (b.log.length > 80) b.log.shift();
    }

    function pushFx(x, y, txt, type) {
      const b = S.battle;
      if (!b) return;
      b.fx.push({ x: x, y: y, txt: txt, type: type, t: 0 });
      if (b.fx.length > 40) b.fx.shift();
    }

    /* ---------------------------------------------------------- 伤害与治疗 */
    function enemyHasMark(e) { return e.markT > 0; }

    /** 对敌人造成伤害；raw 是结算护甲前的伤害。返回是否击杀 */
    function hitEnemy(e, raw, opts) {
      opts = opts || {};
      const b = S.battle;
      if (!e || e.dead) return false;
      let amount = raw;
      if (!opts.trueDmg) amount = amount * 100 / (100 + Math.max(0, e.armor));
      if (enemyHasMark(e)) amount *= 1.3;

      // 锈甲巨像：盐誓单位攻击会剥落盐壳
      if (e.bossKey === 'colossus' && opts.sourceCard && opts.sourceCard.faction === 'salt') {
        if (!opts.trueDmg) amount *= 1.25;
        if (!e.dead) {
          e.armor = Math.max(30, e.armor - 8);
          if (e.armor <= 60 && !e.shellBroken) {
            e.shellBroken = true;
            e.armor = Math.round(e.armor / 2);
            battleLog('锈甲巨像 · 盐壳碎裂，护甲减半', true);
            emit({ type: 'banner', title: '盐壳碎裂', sub: '锈甲巨像的护甲减半了' });
            emit({ type: 'sfx', kind: 'hit' });
          }
        }
      }

      e.hp -= amount;
      if (e.x !== undefined) {
        pushFx(e.x, e.row, Math.round(amount), opts.type || 'dmg');
      }
      if (e.hp <= 0) {
        killEnemy(e);
        return true;
      }
      return false;
    }

    function killEnemy(e) {
      const b = S.battle;
      if (e.dead) return;
      e.dead = true;
      b.kills++;
      if (e.boss) {
        battleLog(e.name + ' 沉回了水里', true);
        emit({ type: 'banner', title: e.name + ' 沉没了', sub: '潮水退了一寸' });
        emit({ type: 'sfx', kind: 'win' });
      } else if (b.kills % 4 === 1) {
        emit({ type: 'sfx', kind: 'hit' });
      }
    }

    function healUnit(u, amount) {
      if (!u || !u.alive) return;
      const before = u.hp;
      u.hp = Math.min(u.maxhp, u.hp + amount);
      if (u.hp > before) {
        const idx = S.board.indexOf(u);
        pushFx(idx % COLS, (idx / COLS) | 0, '+' + Math.round(u.hp - before), 'heal');
      }
    }

    function shieldTeam(amount, except) {
      S.board.forEach(function (u) { if (u && u.alive) u.shield += amount; });
    }

    /* -------------------------------------------------------- 我方普攻与技能 */
    function findTarget(u, st) {
      const b = S.battle;
      const idx = S.board.indexOf(u);
      const col = idx % COLS, row = (idx / COLS) | 0;
      let best = null, bestScore = Infinity;
      if (u.id === 'crossbow') {
        // 巡岸弩手：优先打最远的敌人
        for (const e of b.enemies) {
          if (e.dead) continue;
          if (e.x > -5 && e.x - col <= st.range) return e; // 已有射程内的就先打
          if (e.x > (best ? best.x : -Infinity)) best = e;
        }
        return best;
      }
      for (const e of b.enemies) {
        if (e.dead) continue;
        const d = Math.hypot(e.x - col, e.row - row);
        if (d <= st.range && d < bestScore) { bestScore = d; best = e; }
      }
      return best;
    }

    function unitAttack(u, st) {
      const b = S.battle;
      const target = findTarget(u, st);
      if (!target) return false;
      const cd = st.card;
      const src = { sourceCard: cd };
      switch (cd.id) {
        case 'dual': {
          const killed = hitEnemy(target, st.atk, src);
          if (!killed) hitEnemy(target, st.atk * 0.6, src);
          break;
        }
        case 'merc': {
          hitEnemy(target, st.atk, src);
          target.armor = Math.max(0, target.armor * 0.85);
          break;
        }
        case 'archer': {
          hitEnemy(target, st.atk, src);
          u.atkCount++;
          if (u.atkCount >= 3) {
            u.atkCount = 0;
            for (const o of b.enemies) {
              if (o !== target && !o.dead && Math.abs(o.row - target.row) === 1 && Math.abs(o.x - target.x) <= 1.6) {
                hitEnemy(o, st.atk * 0.5, src);
              }
            }
          }
          break;
        }
        case 'crossbow':
        case 'inquisitor': {
          hitEnemy(target, st.atk, src);
          if (!target.dead) target.markT = 3;
          break;
        }
        case 'guixu': {
          const lowRatio = 1 - u.hp / u.maxhp;
          hitEnemy(target, st.atk * (1 + 0.6 * lowRatio), src);
          break;
        }
        case 'samurai': {
          const killed = hitEnemy(target, st.atk, src);
          if (killed) {
            u.cd = 0;
            u.skcd = 0;
            const i = S.board.indexOf(u);
            pushFx(i % COLS, (i / COLS) | 0, '守约', 'buff');
          }
          break;
        }
        default:
          hitEnemy(target, st.atk, src);
      }
      return true;
    }

    function castSkill(u, st) {
      const b = S.battle;
      const cd = st.card;
      const sp = st.skillPower;
      const cdr = st.cdr;
      const idx = S.board.indexOf(u);
      const col = idx % COLS, row = (idx / COLS) | 0;
      const cool = function (sec) { return sec * (1 - cdr); };

      switch (cd.id) {
        case 'squire': {
          let touched = 0;
          b.enemies.forEach(function (e) {
            if (e.dead) return;
            if (Math.hypot(e.x - col, e.row - row) <= 1.7) { e.stunT = Math.max(e.stunT || 0, 2); touched++; }
          });
          u.shield += 90 * sp;
          if (touched) pushFx(col, row, '举盾', 'buff');
          u.skcd = cool(9);
          return;
        }
        case 'monk': {
          let low = null;
          S.board.forEach(function (x) {
            if (x && x.alive && (!low || x.hp / x.maxhp < low.hp / low.maxhp)) low = x;
          });
          if (low) healUnit(low, 80 * sp);
          u.skcd = cool(6);
          return;
        }
        case 'lancer': {
          let target = null, best = 1.9;
          b.enemies.forEach(function (e) {
            if (e.dead) return;
            const d = Math.hypot(e.x - col, e.row - row);
            if (d <= best) { best = d; target = e; }
          });
          if (!target) { u.skcd = 0.5; return; }
          hitEnemy(target, st.atk * 1.2, { sourceCard: cd });
          if (!target.dead) target.x = Math.min(shorelineCol() + 1.6, target.x + 1.0);
          pushFx(col, row, '冲锋', 'buff');
          u.skcd = cool(8);
          return;
        }
        case 'tidecaster': {
          let any = false;
          b.enemies.forEach(function (e) {
            if (e.dead || e.row !== row) return;
            any = true;
            hitEnemy(e, st.atk * 1.3, { sourceCard: cd });
          });
          if (any) {
            b.fx.push({ x: col, y: row, txt: '水刃', type: 'skill', t: 0, row: row });
            u.skcd = cool(6);
          } else u.skcd = 0.5;
          return;
        }
        case 'assassin': {
          let far = null;
          b.enemies.forEach(function (e) { if (!e.dead && (!far || e.x > far.x)) far = e; });
          if (!far) { u.skcd = 0.5; return; }
          hitEnemy(far, st.atk * 2, { sourceCard: cd, trueDmg: true, type: 'skill' });
          pushFx(far.x, far.row, '背刺', 'skill');
          u.skcd = cool(7);
          return;
        }
        case 'lampbearer': {
          let any = false;
          b.enemies.forEach(function (e) {
            if (e.dead || Math.abs(e.row - row) > 1) return;
            any = true;
            e.slowT = Math.max(e.slowT || 0, 6);
            e.slowF = 0.6;
            e.burnT = Math.max(e.burnT || 0, 4);
            e.burnDps = Math.max(e.burnDps || 0, 26 * sp);
          });
          if (any) pushFx(col, row, '灯域', 'buff');
          u.skcd = any ? cool(9) : 0.5;
          return;
        }
        case 'banner': {
          shieldTeam(60 * sp);
          pushFx(col, row, '举旗', 'buff');
          u.skcd = cool(12);
          return;
        }
        case 'guixu': {
          let any = false;
          const lowRatio = 1 - u.hp / u.maxhp;
          b.enemies.forEach(function (e) {
            if (e.dead) return;
            any = true;
            hitEnemy(e, st.atk * 1.2 * (1 + 0.6 * lowRatio), { sourceCard: cd, type: 'skill' });
          });
          if (any) {
            pushFx(col, row, '归墟', 'skill');
            u.skcd = cool(8);
          } else u.skcd = 0.5;
          return;
        }
        case 'inquisitor': {
          let target = null;
          b.enemies.forEach(function (e) {
            if (e.dead || !(e.markT > 0)) return;
            if (!target || e.x > target.x) target = e;
          });
          if (!target) { u.skcd = 0.5; return; }
          hitEnemy(target, st.atk * 1.2, { sourceCard: cd, trueDmg: true, type: 'skill' });
          pushFx(target.x, target.row, '问名', 'skill');
          u.skcd = cool(8);
          return;
        }
        default:
          u.skcd = 999;
      }
    }

    /* -------------------------------------------------------------- 敌方行动 */
    function spawnWave(wave) {
      const b = S.battle;
      const lv = level();
      const hpScale = lv.scale || 1;
      const atkScale = (1 + (lv.n - 1) * CFG.enemyAtkScalePerLevel) * (1 + (hpScale - 1) * CFG.enemyAtkFromScale);
      wave.units.forEach(function (def) {
        if (def.type === 'boss') {
          const boss = D.BOSSES[def.bossKey];
          const bossHp = Math.round(boss.hp * (CFG.bossHpScale || 1));
          const e = {
            wave: wave.index, type: 'boss', boss: true, bossKey: def.bossKey, name: boss.name,
            row: def.row, x: def.x, hp: bossHp, maxhp: bossHp, atk: Math.round(boss.atk * (1 + (lv.n - 1) * CFG.enemyAtkScalePerLevel) / (1 + (lv.n - 1) * 0.085)), armor: boss.armor,
            speed: boss.speed, range: 1.0, radius: boss.radius, mech: boss.mech,
            dead: false, cd: 0.8, stunT: 0, slowT: 0, slowF: 1, burnT: 0, burnDps: 0, markT: 0,
            summonT: 8, phase: 0, targetArmor: 0,
          };
          // 无面骑士：复制玩家人口最多的职业
          if (boss.mech === 'copyClass') {
            const cls = b.copyClass;
            if (cls === 'guard') { e.armor += 45; e.note = '复制了守卫：护甲 +45'; }
            else if (cls === 'sword') { e.speed *= 1.55; e.atk = Math.round(e.atk * 1.15); e.note = '复制了剑士：移速与攻击提高'; }
            else if (cls === 'ranger') { e.range = 3.6; e.note = '复制了游侠：会在远处投掷'; }
            else if (cls === 'mage') { e.note = '复制了术士：会周期性自愈'; }
            else { e.armor += 20; e.note = '没有可复制的职业：护甲 +20'; }
            b.bossNote = e.note;
            battleLog('无面骑士 · ' + e.note, true);
          }
          b.enemies.push(e);
          return;
        }
        const tpl = D.ENEMIES[def.type] || D.ENEMIES.melee;
        const hp = Math.round(tpl.hp * hpScale);
        b.enemies.push({
          wave: wave.index, type: def.type, row: def.row, x: def.x,
          hp: hp, maxhp: hp, atk: Math.round(tpl.atk * atkScale), armor: tpl.armor,
          speed: tpl.speed, range: tpl.range, radius: tpl.radius, name: tpl.name,
          dead: false, cd: 0.6, stunT: 0, slowT: 0, slowF: 1, burnT: 0, burnDps: 0, markT: 0,
        });
      });
    }

    function enemyAttackBlocker(e, blocker) {
      const b = S.battle;
      const st = stats(blocker);
      let d = e.atk * 100 / (100 + Math.max(0, st.armor));
      if (blocker.shield > 0) {
        const absorbed = Math.min(blocker.shield, d);
        blocker.shield -= absorbed;
        d -= absorbed;
      }
      if (d > 0) blocker.hp -= d;
      const i = S.board.indexOf(blocker);
      pushFx(i % COLS, (i / COLS) | 0, '-' + Math.round(e.atk * 100 / (100 + Math.max(0, st.armor))), 'hurt');
      if (blocker.hp <= 0) {
        blocker.alive = false;
        blocker.hp = 0;
        battleLog(card(blocker.id).name + ' 倒下了');
        emit({ type: 'sfx', kind: 'leak' });
        if (blocker.id === 'heavy') {
          S.board.forEach(function (x) { if (x && x.alive) x.shield += 200; });
          battleLog('断锚重砌 · 全队获得 200 护盾');
          emit({ type: 'banner', title: '锚断了', sub: '全队获得 200 护盾' });
        }
      }
    }

    function stepEnemies(dt) {
      const b = S.battle;
      for (const e of b.enemies) {
        if (e.dead) continue;
        // 持续伤害 / 状态
        if (e.burnT > 0) {
          e.burnT -= dt;
          e.hp -= e.burnDps * dt;
          if (e.hp <= 0) { killEnemy(e); continue; }
        }
        if (e.markT > 0) e.markT = Math.max(0, e.markT - dt);
        if (e.slowT > 0) { e.slowT -= dt; if (e.slowT <= 0) e.slowF = 1; }
        if (e.stunT > 0) { e.stunT -= dt; continue; }

        // Boss 特性
        if (e.boss) {
          if (e.mech === 'summon') {
            e.summonT -= dt;
            if (e.summonT <= 0) {
              e.summonT = 8;
              if (b.enemies.length < 26) {
                const lvNow = level();
                const hpScale = (lvNow.scale || 1) * 0.8;
                const atkScale = (1 + (lvNow.n - 1) * CFG.enemyAtkScalePerLevel) * (1 + ((lvNow.scale || 1) - 1) * CFG.enemyAtkFromScale);
                [0, 2].forEach(function (r2) {
                  const hp = Math.round(110 * hpScale);
                  b.enemies.push({
                    wave: b.waveIdx - 1, type: 'swarm', row: r2, x: shorelineCol() + 0.9 + rng() * 0.3,
                    hp: hp, maxhp: hp, atk: Math.round(16 * atkScale), armor: 4,
                    speed: 0.42, range: 1.0, radius: 15, name: '唱漏的名字',
                    dead: false, cd: 0.5, stunT: 0, slowT: 0, slowF: 1, burnT: 0, burnDps: 0, markT: 0,
                  });
                });
                battleLog('合唱团指挥 唱漏了两个名字');
                emit({ type: 'banner', title: '唱漏的名字', sub: '合唱团指挥召来了两个小怪' });
              }
            }
          }
          if (e.mech === 'phases') {
            const want = e.hp / e.maxhp < 0.33 ? 2 : e.hp / e.maxhp < 0.66 ? 1 : 0;
            while (e.phase < want) {
              e.phase++;
              const swallowed = swallowMore(1);
              if (swallowed.length) {
                const colN = (swallowed[0] % COLS) + 1;
                battleLog('潮下王座 · 第 ' + (e.phase + 1) + ' 段形态，吞掉了靠海的石板', true);
                emit({ type: 'banner', title: '第 ' + (e.phase + 1) + ' 段形态', sub: '潮下王座吞掉了一块石板' });
                emit({ type: 'sfx', kind: 'tide' });
              }
            }
          }
          if (e.mech === 'copyClass' && b.copyClass === 'mage') {
            e.healT = (e.healT || 0) - dt;
            if (e.healT <= 0) { e.healT = 4; e.hp = Math.min(e.maxhp, e.hp + 90); }
          }
        }

        // 找同一排最靠前的我方单位
        let blocker = null, blockerCol = -1;
        S.board.forEach(function (u, i) {
          if (!u || !u.alive) return;
          const r = (i / COLS) | 0, c = i % COLS;
          if (r !== e.row) return;
          if (c <= e.x + 0.2 && c > blockerCol) { blockerCol = c; blocker = u; }
        });

        const stopAt = Math.min(e.range, 1.05);
        const moveSpeed = e.speed * (e.slowT > 0 ? e.slowF : 1);
        if (blocker && (e.x - blockerCol) <= stopAt) {
          e.cd -= dt;
          if (e.cd <= 0) {
            enemyAttackBlocker(e, blocker);
            e.cd = e.range > 1.2 ? 1.5 : 1.1;
          }
        } else {
          e.x -= moveSpeed * dt;
        }

        if (e.x < -0.35) {
          e.dead = true;
          b.leaks++;
          const loss = e.boss ? CFG.leakLossBoss : CFG.leakLossMelee;
          b.lamp = Math.max(0, b.lamp - loss);
          pushFx(0, e.row, '-' + loss, 'leak');
          battleLog((e.boss ? e.name : '一个潮下的') + ' 走进了水里 · 锚灯 -' + loss);
          emit({ type: 'sfx', kind: 'leak' });
          emit({ type: 'banner', title: '有人走进了水里', sub: '锚灯 -' + loss });
          if (b.lamp <= 0) { endBattle(false, '灯灭了'); return; }
        }
      }
    }

    /* ---------------------------------------------------------------- 单步推进 */
    function stepBattle(dt) {
      const b = S.battle;
      if (!b || b.over) return;
      b.t += dt;

      // 波次登场
      if (b.waveIdx < b.waves.length && b.t >= b.waves[b.waveIdx].t) {
        spawnWave(b.waves[b.waveIdx]);
        b.waves[b.waveIdx].spawned = true;
        const w = b.waves[b.waveIdx];
        const hasBoss = w.units.some(function (u) { return u.type === 'boss'; });
        battleLog(hasBoss ? '最后一波 · 关底登场' : '第 ' + (w.index + 1) + ' 波潮下的来了', hasBoss);
        emit({ type: 'sfx', kind: 'bell' });
        b.waveIdx++;
      }

      // 海啸警报关：战斗中再吞 2 格
      const lv = level();
      if (lv.surge && !b.surgeDone && b.t >= lv.surge.at) {
        b.surgeDone = true;
        const swallowed = swallowMore(lv.surge.tiles);
        if (swallowed.length) {
          battleLog('海啸警报 · 潮又收回了 ' + swallowed.length + ' 块石板', true);
          emit({ type: 'banner', title: '海啸警报', sub: '潮又收回了两块石板' });
          emit({ type: 'sfx', kind: 'tide' });
        }
      }

      if (b.hornT > 0) b.hornT -= dt;
      const hornMult = b.hornT > 0 ? 1.3 : 1;

      // 我方行动
      S.board.forEach(function (u) {
        if (!u || !u.alive) return;
        const st = stats(u);
        u.cd -= dt;
        u.skcd -= dt;
        if (u.cd <= 0) {
          if (unitAttack(u, st)) u.cd = 1 / (st.aspd * hornMult);
        }
        if (u.skcd <= 0) castSkill(u, st);
      });

      // 敌方行动
      stepEnemies(dt);
      if (b.over) return;

      // 清理尸体
      if (b.enemies.some(function (e) { return e.dead; })) {
        b.enemies = b.enemies.filter(function (e) { return !e.dead; });
      }

      // 波次清空：+4 盐币并提前拉下一波
      b.waves.forEach(function (w) {
        if (!w.spawned || w.cleared) return;
        const alive = b.enemies.some(function (e) { return e.wave === w.index; });
        if (!alive) {
          w.cleared = true;
          b.wavesCleared++;
          S.gold += CFG.waveGold;
          b.goldWave += CFG.waveGold;
          battleLog('守住了第 ' + (w.index + 1) + ' 波 · 盐币 +' + CFG.waveGold);
          if (b.waveIdx < b.waves.length && b.waves[b.waveIdx].t > b.t + 1.4) {
            b.waves[b.waveIdx].t = b.t + 1.4;
          }
        }
      });

      // 特效寿命
      if (b.fx.length) {
        for (const f of b.fx) f.t += dt;
        b.fx = b.fx.filter(function (f) { return f.t < 0.9; });
      }

      // 结束判定
      if (!S.board.some(function (u) { return u && u.alive; })) {
        endBattle(false, '石板上已经没有人了');
        return;
      }
      const allSpawned = b.waveIdx >= b.waves.length;
      if (allSpawned && b.enemies.length === 0) {
        endBattle(true, '潮退了');
        return;
      }
      if (b.t >= CFG.battleSeconds) {
        let playerRatio = 0, enemyRatio = 0;
        S.board.forEach(function (u) { if (u && u.alive) playerRatio += u.hp / u.maxhp; });
        b.enemies.forEach(function (e) { if (!e.dead) enemyRatio += e.hp / e.maxhp; });
        const win = playerRatio > enemyRatio && b.lamp > 0;
        endBattle(win, win ? '站到了潮水退去' : '一次潮汐的间隙结束了');
      }
    }

    /* ---------------------------------------------------------------- 结算 */
    function endBattle(win, reason) {
      const b = S.battle;
      if (!b || b.over) return S.result;
      b.over = true;
      b.win = win;
      S.phase = 'result';
      const res = {
        level: S.level, win: win, reason: reason,
        lamp: Math.max(0, Math.round(b.lamp)),
        wavesCleared: b.wavesCleared, kills: b.kills, leaks: b.leaks,
        goldStart: b.goldStart, goldWave: b.goldWave, goldClear: 0, goldFlawless: 0,
        goldAfter: S.gold, carry: S.carry, flawless: false, time: b.t, lost: 0,
        bossNote: b.bossNote || '',
      };
      if (win) {
        S.gold += CFG.clearGold; res.goldClear = CFG.clearGold;
        if (b.lamp >= CFG.lampMax) {
          S.gold += CFG.flawlessGold; res.goldFlawless = CFG.flawlessGold; res.flawless = true;
          S.flawless.add(S.level);
        }
        S.done.add(S.level);
        S.maxUnlocked = Math.max(S.maxUnlocked, Math.min(D.LEVELS.length, S.level + 1));
        S.carry = Math.min(CFG.carryCap, Math.floor(S.gold * CFG.carryRate));
        res.carry = S.carry;
      }
      res.goldAfter = S.gold;
      res.lost = S.board.filter(function (u) { return u && !u.alive; }).length;
      // 单位复原（不永久死亡、不掉星）
      S.board.forEach(function (u) {
        if (!u) return;
        u.alive = true; u.shield = 0; u.hp = u.maxhp || 0; u.stunT = 0;
      });
      S.result = res;
      emit({ type: 'result', result: res });
      return res;
    }

    function useFlag() {
      const b = S.battle;
      if (!b || b.over) return { ok: false };
      if (S.flagUsed) return { ok: false, msg: '这一关的旗语已经用过了' };
      const id = S.flag;
      if (id === 'blind') {
        b.enemies.forEach(function (e) { e.stunT = Math.max(e.stunT || 0, 2); });
        battleLog('熄灯 · 潮下的找不到路了', true);
        emit({ type: 'banner', title: '熄灯', sub: '全场敌人 2 秒内无法行动' });
      } else if (id === 'repair') {
        let restored = -1;
        for (let i = FLOOD_ORDER.length - 1; i >= 0; i--) {
          const idx = FLOOD_ORDER[i];
          if (S.flooded.has(idx)) { S.flooded.delete(idx); restored = idx; break; }
        }
        S.board.forEach(function (u) { if (u && u.alive) u.hp = Math.min(u.maxhp, u.hp + 200); });
        battleLog('补石 · 把一块石头的名字念了回来，全队回复 200 生命', true);
        emit({ type: 'banner', title: '补石', sub: '一块石板回来了，全队回复 200' });
      } else if (id === 'horn') {
        b.hornT = 5;
        battleLog('号角 · 点名的调子，全队攻速 +30%', true);
        emit({ type: 'banner', title: '号角', sub: '全队攻速 +30%，持续 5 秒' });
      } else if (id === 'tide') {
        b.enemies.forEach(function (e) { if (!e.dead) e.x = Math.min(shorelineCol() + 1.7, e.x + 1.0); });
        battleLog('退潮 · 潮以为自己还没到，敌人被推退一格', true);
        emit({ type: 'banner', title: '退潮', sub: '所有敌人被推退一格' });
      }
      S.flagUsed = true;
      emit({ type: 'sfx', kind: 'bell' });
      return { ok: true };
    }

    /* ---------------------------------------------------------- 关卡推进与旗语 */
    function chooseFlag(id) {
      if (!D.FLAG_BY_ID[id]) return false;
      S.flag = id;
      S.flagChosen = true;
      return true;
    }

    function swapFlag(id) {
      if (S.phase !== 'prep') return { ok: false, msg: '只能在整备阶段换旗' };
      if (!D.FLAG_BY_ID[id]) return { ok: false };
      if (id === S.flag) return { ok: true, cost: 0 };
      if (S.gold < CFG.flagSwapCost) return { ok: false, msg: '换旗需要 ' + CFG.flagSwapCost + ' 盐币' };
      S.gold -= CFG.flagSwapCost;
      S.flag = id;
      S.flagChosen = true;
      return { ok: true, cost: CFG.flagSwapCost };
    }

    function nextLevel() {
      if (S.level >= D.LEVELS.length) { S.phase = 'ending'; return { ending: true }; }
      S.level++;
      startLevel(S.level);
      return { ending: false };
    }

    function retryLevel() {
      startLevel(S.level);
      return { ok: true };
    }

    function backToMap() { S.phase = 'map'; return true; }

    function setEndingChoice(key) { S.endingChoice = key; return true; }

    /* --------------------------------------------------------------- 对外接口 */
    return {
      get state() { return S; },
      on: function (fn) { listener = fn; },
      reset: function () { S = freshState(); },

      // 流程
      newGame: newGame, startLevel: startLevel, beginPrep: beginPrep, backToMap: backToMap,
      nextLevel: nextLevel, retryLevel: retryLevel, serialize: serialize, loadState: loadState,

      // 商店与整备
      rollShop: rollShop, refreshShop: refreshShop, buyCard: buyCard, buyEquip: buyEquip,
      sellUnit: sellUnit, equipItem: equipItem, unequipItem: unequipItem, autoStar: autoStar,
      placeFromBench: placeFromBench, moveBoard: moveBoard, toBench: toBench, swapBench: swapBench,
      chooseFlag: chooseFlag, swapFlag: swapFlag, setEndingChoice: setEndingChoice,

      // 查询
      level: level, chapter: chapter, bonds: bonds, stats: stats, popLimit: popLimit,
      deployedCount: deployed, enemyPreview: enemyPreview, buildWavePlan: buildWavePlan,
      mirrorEnemyType: mirrorEnemyType, itemCount: itemCount,

      // 战斗
      startBattle: startBattle, stepBattle: stepBattle, useFlag: useFlag, endBattle: endBattle,
      enemyPreviewFor: function (n) { const old = S.level; S.level = n; const r = enemyPreview(); S.level = old; return r; },
    };
  }

  const API = {
    createEngine: createEngine,
    FLOOD_ORDER: FLOOD_ORDER, COLS: COLS, ROWS: ROWS, CELLS: CELLS,
    tierOf: tierOf, sellPrice: sellPrice,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.TC_ENGINE = API;
})(typeof window !== 'undefined' ? window : globalThis);

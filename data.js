/* ============================================================================
 * 潮蚀回廊 · TIDE CORRIDOR — 全量配表（v2.0）
 * 数据与逻辑分离：本文件只放配置，不改规则；js/engine.js 只读这里的数据。
 * 修改数值只需改这里：关卡曲线 / 卡池概率 / 卡牌 / 装备 / 旗语 / 敌人 / 经济。
 * ========================================================================== */
(function (root, factory) {
  const data = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = data;
  root.TC_DATA = data;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /* ---------------- 全局可调参数 ---------------- */
  const CONFIG = {
    startGold: 20,          // 每关初始盐币
    cardCost: 3,            // 单位卡统一 3 盐币
    equipCost: 2,           // 装备 2 盐币
    flagSwapCost: 4,        // 换旗语 4 盐币
    refreshCost: 2,         // 刷新商店 2 盐币（每关首次免费）
    waveGold: 4,            // 每清一波 +4
    clearGold: 6,           // 通关 +6
    flawlessGold: 4,        // 无伤（锚灯满 100）+4
    carryRate: 0.5,         // 跨关结转比例
    carryCap: 15,           // 结转上限
    prepSeconds: 60,        // 整备 60 秒
    battleSeconds: 30,      // 战斗 30 秒
    tideSeconds: 2.6,       // 海啸结算演出时长
    stepSeconds: 1 / 30,    // 确定性步进 1/30 秒
    lampMax: 100,
    leakLossMelee: 10,      // 漏一个 -10
    leakLossBoss: 20,       // 漏 Boss -20
    benchSize: 8,
    equipBagSize: 8,
    enemyAtkScalePerLevel: 0.085, // 敌人攻击成长：1 + (关-1) × 该系数（血量系数写在关卡表）
    bossHpScale: 1,           // 关底血量总倍率（基准值见 BOSSES，乘在这里）
    enemyAtkFromScale: 0.5,   // 敌人攻击随关卡血量系数同涨：×(1 + (系数-1) × 该值)
    enemyBaseCount: 2,        // 未写波次人数时的兜底：每波基础人数
    enemyCountDivisor: 4,     // 未写波次人数时的兜底：每多少关每波多 1 人
    bossWaveFactor: 0.72,     // 未写波次人数时的兜底：Boss 关人数折扣
    targetClearAll: 20,
  };

  /* ---------------- 星级倍率（生命 / 攻击） ---------------- */
  const STAR_MULT = {
    hp: [1, 1.75, 2.6],
    atk: [1, 1.6, 2.4],
  };

  /* ---------------- 四章 ---------------- */
  const CHAPTERS = [
    { n: 1, key: 'ch1', name: '干石板',   bg: 'assets/scenes/ch1.jpg', poem: '先把最前面的那块站住。' },
    { n: 2, key: 'ch2', name: '涨潮',     bg: 'assets/scenes/ch2.jpg', poem: '雾起来的时候，别回头看还剩下几块。' },
    { n: 3, key: 'ch3', name: '沉没回廊', bg: 'assets/scenes/ch3.jpg', poem: '你没有失去他。你只是没有地方放他。' },
    { n: 4, key: 'ch4', name: '归墟',     bg: 'assets/scenes/ch4.jpg', poem: '灯还亮着。这就够了。' },
  ];

  /* ---------------- 二十关（石板 / 人口曲线以策划案表为准） ---------------- */
  // 每关字段：[关, 可用石板, 人口上限, 关卡标题, 说明, 每波人数, 敌人血量系数]
  // 血量系数只放大模板生命；攻击成长见 CONFIG.enemyAtkScalePerLevel
  const LEVEL_ROWS = [
    [1, 28, 3, '空石板',    '只有两波近战。买一张卡，把他放到靠海的石板上。',            [2, 3],       1.00],
    [2, 27, 3, '雾里的矛',  '出现了远程的潮下的，别让它们站在远处白白投矛。',            [2, 3],       1.00],
    [3, 26, 3, '壳甲',      '潮下的开始披壳甲，护甲高，需要更集中的攻击。',              [3, 3],       1.15],
    [4, 25, 4, '第四个人',  '灯油够照亮四个人了。敌人也会多起来。',                      [3, 4],       1.30],
    [5, 24, 4, '锈甲巨像',  '章末：埋着落石机的巨像站了起来。盐誓的破甲能敲裂它的盐壳。', [2, 2, 2],   1.40],
    [6, 23, 5, '涨潮',      '潮水漫到中段。中阶卡进入渡口黑市。',                        [3, 4, 4],    1.55],
    [7, 22, 5, '海啸警报',  '战斗中潮水会再收回两块石板，站在上面的人退回待渡棚。',      [3, 4, 4],    1.65],
    [8, 21, 5, '成群',      '潮下的成群结队，单体输出不够会漏人。',                      [4, 4, 5],    1.75],
    [9, 20, 6, '黑市变阵',  '中阶卡的出现率提高到 40%。六个人，二十块石板。',            [4, 4, 5],    1.85],
    [10, 19, 6, '无面骑士', '章末：它会复制你场上人口最多的职业，并复制那种打法。',      [2, 2, 3],    2.00],
    [11, 17, 6, '大退潮',   '一次收回两块石板。高阶卡加入渡口黑市。',                    [4, 4, 5],    2.10],
    [12, 16, 6, '潮线以上', '高阶卡出现率提高。十六块石板，要开始想谁站后面。',          [4, 4, 5],    2.30],
    [13, 15, 7, '十块半的灯', '十五块石板，七个人。每个位置都开始变得昂贵。',            [4, 5, 5],    2.50],
    [14, 13, 7, '第二次警报', '战斗中潮水会再收回两块石板。把你最信任的人往岸上挪一点。', [4, 4, 5],   2.72],
    [15, 12, 7, '合唱团指挥', '章末：它每 8 秒唱漏两个名字，那些名字会变成小怪。',      [2, 3, 3],    2.90],
    [16, 11, 8, '终局之门',  '终局卡进入卡池。十一个人，八个人，四章最后一程。',        [4, 4, 5],    3.30],
    [17, 9, 8, '同构',      '潮下的会模仿你的阵容成形。你带什么，它就变成什么。',      [4, 4, 5],    3.50],
    [18, 8, 8, '远岸的矛',  '远程压制的关卡。八块石板，八个位置，没有多余的余地。',      [4, 4, 5],    3.75],
    [19, 7, 8, '裁人',      '石板 7，人口 8。第一次必须留一个人站在岸上。',            [4, 4, 4],    3.90],
    [20, 5, 8, '潮下王座',  '章末：三段形态，每段吞掉一块石板。守住最后五块。',        [1, 2, 2],    5.20],
  ];

  const LEVELS = LEVEL_ROWS.map(function (row) {
    const lv = {
      n: row[0], tiles: row[1], pop: row[2], title: row[3], desc: row[4],
      waves: row[5], scale: row[6],
      chapter: Math.ceil(row[0] / 5),
      boss: null,
      rateOverride: null,   // 商店概率覆盖
      surge: null,          // 战斗中海啸：{ at: 秒, tiles: 再吞几格 }
      feature: null,
    };
    if (row[0] === 5) { lv.boss = 'colossus'; }
    if (row[0] === 10) { lv.boss = 'faceless'; }
    if (row[0] === 15) { lv.boss = 'choir'; }
    if (row[0] === 20) { lv.boss = 'throne'; }
    if (row[0] === 7 || row[0] === 14) lv.surge = { at: 13, tiles: 2 };
    if (row[0] === 9) lv.rateOverride = [0.6, 0.4, 0, 0];
    if (row[0] === 12) lv.rateOverride = [0.35, 0.4, 0.25, 0];
    if (row[0] === 17) lv.feature = 'mirror';
    if (row[0] === 18) lv.feature = 'ranged';
    if (row[0] === 8) lv.feature = 'swarm';
    return lv;
  });

  /* ---------------- 四座关底（按 30 秒战斗窗口重算后的血量） ---------------- */
  const BOSSES = {
    colossus: {
      name: '锈甲巨像', hp: 1200, atk: 70, armor: 120, speed: 0.16, radius: 40,
      mech: 'armorBreak',
      note: '盐壳护甲：被盐誓单位攻击会剥落，护甲跌破一半时盐壳碎裂（护甲减半）；盐誓伤害 +25%。',
    },
    faceless: {
      name: '无面骑士', hp: 2800, atk: 95, armor: 55, speed: 0.22, radius: 42,
      mech: 'copyClass',
      note: '复制你场上人口最多的职业：守卫→护甲更高，剑士→攻速更快，游侠→远处投掷，术士→周期性自愈。',
    },
    choir: {
      name: '合唱团指挥', hp: 4000, atk: 80, armor: 40, speed: 0.18, radius: 44,
      mech: 'summon',
      note: '每 8 秒召唤 2 个低血小怪（它唱漏的名字）。',
    },
    throne: {
      name: '潮下王座', hp: 6800, atk: 120, armor: 70, speed: 0.15, radius: 46,
      mech: 'phases',
      note: '三段形态：生命降到 66% 与 33% 时，各吞掉靠海的一块石板，上面的人退回待渡棚。',
    },
  };

  /* ---------------- 四方旗帜（阵营同誓） ---------------- */
  const FACTIONS = {
    white:   { key: 'white',   name: '白垩骑士团', short: '白垩', line: '守到最后一个的人才配穿白',
               tiers: [{ n: 2, text: '护甲 +30' }, { n: 4, text: '护甲 +60' }, { n: 6, text: '护甲 +110，生命 +10%' }],
               effect: { armor: [30, 60, 110], hpPct: [0, 0, 0.10] } },
    salt:    { key: 'salt',    name: '盐誓佣兵',   short: '盐誓', line: '为钱而战，但从不违约',
               tiers: [{ n: 2, text: '攻击 +12%' }, { n: 4, text: '攻击 +26%' }, { n: 6, text: '攻击 +45%' }],
               effect: { atkPct: [0.12, 0.26, 0.45] } },
    lamp:    { key: 'lamp',    name: '灯塔修会',   short: '修会', line: '提着灯的人不能跑',
               tiers: [{ n: 2, text: '技能效果 +18%' }, { n: 4, text: '技能效果 +38%' }, { n: 6, text: '技能效果 +65%' }],
               effect: { skillPct: [0.18, 0.38, 0.65] } },
    heretic: { key: 'heretic', name: '潮下叛教者', short: '叛教', line: '从水里回来的人，盔甲里都是盐',
               tiers: [{ n: 2, text: '伤害 +8%' }, { n: 4, text: '伤害 +18%' }, { n: 6, text: '伤害 +30%' }],
               effect: { dmgPct: [0.08, 0.18, 0.30] } },
  };

  /* ---------------- 四类职业（职业同誓） ---------------- */
  const CLASSES = {
    guard:  { key: 'guard',  name: '守卫', glyph: '守',
              hp: 680, atk: 44, armor: 53, aspd: 0.75, range: 1.3,
              tiers: [{ n: 2, text: '守卫生命 +12%' }, { n: 4, text: '守卫生命 +25%' }, { n: 6, text: '守卫生命 +40%' }],
              effect: { hpPct: [0.12, 0.25, 0.40] } },
    sword:  { key: 'sword',  name: '剑士', glyph: '剑',
              hp: 530, atk: 68, armor: 19, aspd: 1.15, range: 1.3,
              tiers: [{ n: 2, text: '剑士攻击 +12%' }, { n: 4, text: '剑士攻击 +26%' }, { n: 6, text: '剑士攻击 +40%' }],
              effect: { atkPct: [0.12, 0.26, 0.40] } },
    ranger: { key: 'ranger', name: '游侠', glyph: '游',
              hp: 390, atk: 60, armor: 16, aspd: 0.95, range: 3.4,
              tiers: [{ n: 2, text: '游侠攻速 +12%' }, { n: 4, text: '游侠攻速 +26%' }, { n: 6, text: '游侠攻速 +40%' }],
              effect: { aspdPct: [0.12, 0.26, 0.40] } },
    mage:   { key: 'mage',   name: '术士', glyph: '术',
              hp: 430, atk: 50, armor: 18, aspd: 0.82, range: 2.8,
              tiers: [{ n: 2, text: '术士技能冷却 -12%' }, { n: 4, text: '术士技能冷却 -22%' }, { n: 6, text: '术士技能冷却 -35%' }],
              effect: { cdr: [0.12, 0.22, 0.35] } },
  };

  /* ---------------- 十五张单位卡 ---------------- */
  const CARDS = [
    { id: 'squire',     name: '侍从骑士',   tier: 1, faction: 'white',   cls: 'guard',  art: 'squire',   skill: '举盾',  skillDesc: '每 9 秒嘲讽 1 格内敌人 2 秒，并为自己添 90 护盾。', quote: '我站前面。你们数格子。' },
    { id: 'merc',       name: '短剑佣兵',   tier: 1, faction: 'salt',    cls: 'sword',  art: 'merc',     skill: '破甲',  skillDesc: '每次普攻刮掉目标 15% 护甲（永久生效，最低为 0）。', quote: '三天。三天之后我要走。' },
    { id: 'archer',     name: '拾荒弓手',   tier: 1, faction: 'salt',    cls: 'ranger', art: 'archer',   skill: '溅射',  skillDesc: '每第三次攻击，对相邻两排的敌人造成 50% 溅射伤害。', quote: '别浪费，回头我还能捡回来。' },
    { id: 'monk',       name: '提灯修士',   tier: 1, faction: 'lamp',    cls: 'mage',   art: 'monk',     skill: '念名',  skillDesc: '每 6 秒为血量最低的友军回复 80 点生命。', quote: '你叫什么？说慢一点。' },
    { id: 'lancer',     name: '铁面枪骑',   tier: 1, faction: 'white',   cls: 'guard',  art: 'squire',   skill: '冲锋',  skillDesc: '每 8 秒把面前的目标推退一格，并造成 120% 攻击伤害。', quote: '退一格。就一格。' },
    { id: 'dual',       name: '双刃剑士',   tier: 1, faction: 'salt',    cls: 'sword',  art: 'merc',     skill: '双刃',  skillDesc: '普攻连击两次：第一击 100%，第二击 60%。', quote: '一刀是活，一刀是账。' },
    { id: 'crossbow',   name: '巡岸弩手',   tier: 2, faction: 'white',   cls: 'ranger', art: 'archer',   skill: '点名',  skillDesc: '优先攻击最远的敌人，并标记它 3 秒：被标记的敌人受伤 +30%。', quote: '后面那个先死。' },
    { id: 'tidecaster', name: '潮纹术士',   tier: 2, faction: 'lamp',    cls: 'mage',   art: 'monk',     skill: '水刃',  skillDesc: '每 6 秒写出一道直线水刃，对同一排的敌人造成 130% 攻击伤害。', quote: '水也是字，只是写得快。' },
    { id: 'samurai',    name: '盐誓剑豪',   tier: 2, faction: 'salt',    cls: 'sword',  art: 'merc',     skill: '守约',  skillDesc: '击杀敌人后立刻再次行动：普攻与技能冷却清零。', quote: '钱我收了。人我留住。' },
    { id: 'assassin',   name: '潮下刺客',   tier: 2, faction: 'heretic', cls: 'sword',  art: 'assassin', skill: '背刺',  skillDesc: '每 7 秒跃到最远敌人身后，造成 200% 攻击的无视护甲真实伤害。', quote: '我记得你。你已经忘了。' },
    { id: 'heavy',      name: '断锚重骑',   tier: 3, faction: 'white',   cls: 'guard',  art: 'squire',   skill: '断锚',  skillDesc: '阵亡时把背上的锚砸下：全队获得 200 护盾。', quote: '锚断了，人还在。' },
    { id: 'lampbearer', name: '执灯人',     tier: 3, faction: 'lamp',    cls: 'mage',   art: 'monk',     skill: '灯域',  skillDesc: '每 9 秒使两排内的敌人减速 40% 持续 6 秒，并灼烧每秒 26 点。', quote: '灯在这儿。跑什么。' },
    { id: 'banner',     name: '白垩旗手',   tier: 3, faction: 'white',   cls: 'guard',  art: 'squire',   skill: '举旗',  skillDesc: '光环：全队护甲 +25；每 12 秒为全队添 60 护盾。', quote: '旗还在，就还有人回来。' },
    { id: 'inquisitor', name: '叛教审讯官', tier: 4, faction: 'heretic', cls: 'ranger', art: 'assassin', skill: '问名',  skillDesc: '普攻标记目标（受伤 +30%）；每 8 秒对最远的被标记目标追加 120% 攻击的真实伤害。', quote: '再说一遍你的名字。' },
    { id: 'guixu',      name: '归墟骑士',   tier: 4, faction: 'heretic', cls: 'sword',  art: 'guixu',    skill: '归墟',  skillDesc: '每 8 秒全屏斩击，造成 120% 攻击伤害；自身生命越低伤害越高（最高 +60%）。', quote: '我去过那里。那里没有王。' },
  ];

  /* ---------------- 五件装备（单件生效，无合成） ---------------- */
  const EQUIPS = [
    { id: 'arm',    name: '潮纹臂甲', desc: '护甲 +18',            img: 'assets/equips/arm.jpg',    armor: 18 },
    { id: 'bracer', name: '结绳护腕', desc: '攻速 +20%',           img: 'assets/equips/bracer.jpg', aspdPct: 0.20 },
    { id: 'boots',  name: '逆流靴',   desc: '攻击 +12',            img: 'assets/equips/boots.jpg',  atk: 12 },
    { id: 'lamp',   name: '纸灯坠',   desc: '生命 +120',           img: 'assets/equips/lamp.jpg',   hp: 120 },
    { id: 'heart',  name: '锚心',     desc: '攻击、护甲、生命 +10%', img: 'assets/equips/heart.jpg',  pct: 0.10 },
  ];

  /* ---------------- 旗语四式（每关四选一，战斗内限一次） ---------------- */
  const FLAGS = [
    { id: 'blind',  name: '熄灯', desc: '把灯暂时盖住。全场敌人 2 秒内看不见路，也找不到你。' },
    { id: 'repair', name: '补石', desc: '把一块被吞石头的名字重新念一遍：修复 1 块石板，全队回复 200 生命。' },
    { id: 'horn',   name: '号角', desc: '吹一遍点名的调子：全队攻速 +30%，持续 5 秒。' },
    { id: 'tide',   name: '退潮', desc: '旗面往岸上压，潮以为自己还没到：把所有敌人推退一格。' },
  ];

  /* ---------------- 敌人模板 ---------------- */
  const ENEMIES = {
    melee:   { type: 'melee',   name: '潮下的',        hp: 165, atk: 20, armor: 8,  speed: 0.34, range: 1.0, radius: 19 },
    ranger:  { type: 'ranger',  name: '潮下的·掷矛',   hp: 130, atk: 22, armor: 6,  speed: 0.26, range: 3.0, radius: 18 },
    armor:   { type: 'armor',   name: '潮下的·壳甲',   hp: 280, atk: 26, armor: 55, speed: 0.26, range: 1.0, radius: 26 },
    swarm:   { type: 'swarm',   name: '潮下的·幼体',   hp: 95,  atk: 14, armor: 4,  speed: 0.44, range: 1.0, radius: 15 },
    // 第 17 关「同构」：模仿玩家职业的四种潮下的
    eguard:  { type: 'eguard',  name: '潮下的·持盾',   hp: 300, atk: 24, armor: 55, speed: 0.24, range: 1.0, radius: 24 },
    esword:  { type: 'esword',  name: '潮下的·持刃',   hp: 190, atk: 34, armor: 14, speed: 0.38, range: 1.0, radius: 20 },
    eranger: { type: 'eranger', name: '潮下的·投矛',   hp: 140, atk: 26, armor: 8,  speed: 0.27, range: 3.0, radius: 18 },
    emage:   { type: 'emage',   name: '潮下的·吟唱',   hp: 150, atk: 28, armor: 8,  speed: 0.25, range: 2.8, radius: 19 },
  };

  /* ---------------- 卡池概率（按章：初阶/中阶/高阶/终局） ---------------- */
  const POOL_RATE = [
    [1.00, 0, 0, 0],
    [0.70, 0.30, 0, 0],
    [0.45, 0.35, 0.20, 0],
    [0.30, 0.30, 0.27, 0.13],
  ];

  /* ---------------- 四种结局 ---------------- */
  const ENDINGS = [
    { key: 'lamp',  act: '交灯', faction: '白垩骑士团', deed: '把锚灯交给下一个人，自己留在最后一块石板上', line: '守到最后一个的人才配穿白。' },
    { key: 'sell',  act: '卖名', faction: '盐誓佣兵',   deed: '把剩下五个名字卖给出价最高的人',           line: '为钱而战，但从不违约。' },
    { key: 'write', act: '记名', faction: '灯塔修会',   deed: '把二十关里所有被吞掉的名字抄下来，带走',   line: '提着灯的人不能跑。' },
    { key: 'enter', act: '入水', faction: '潮下叛教者', deed: '走进水里，成为下一个从水里回来的人',       line: '从水里回来的人，盔甲里都是盐。' },
  ];

  const TIER_CN = ['初阶', '中阶', '高阶', '终局'];

  /* ---------------- 便于查询的索引 ---------------- */
  const CARD_BY_ID = {};
  CARDS.forEach(function (c) { CARD_BY_ID[c.id] = c; });
  const EQUIP_BY_ID = {};
  EQUIPS.forEach(function (e) { EQUIP_BY_ID[e.id] = e; });
  const FLAG_BY_ID = {};
  FLAGS.forEach(function (f) { FLAG_BY_ID[f.id] = f; });

  return {
    CONFIG: CONFIG, STAR_MULT: STAR_MULT, CHAPTERS: CHAPTERS, LEVELS: LEVELS, BOSSES: BOSSES,
    FACTIONS: FACTIONS, CLASSES: CLASSES, CARDS: CARDS, EQUIPS: EQUIPS, FLAGS: FLAGS,
    ENEMIES: ENEMIES, POOL_RATE: POOL_RATE, ENDINGS: ENDINGS, TIER_CN: TIER_CN,
    CARD_BY_ID: CARD_BY_ID, EQUIP_BY_ID: EQUIP_BY_ID, FLAG_BY_ID: FLAG_BY_ID,
  };
});

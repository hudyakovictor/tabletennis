/* =====================================================================
   CATALOG — единый реестр товаров маркетплейса (схема v2).
   Товар: { id, nk (ключ названия), kind, r (редкость), price:{cur,amt}|null,
           col, st:[скорость,вращение,контроль], tagk?, from?, to? }.
   from/to — окно доступности (unix ms); null = всегда в продаже. Бандлы —
   отдельные записи kind:'bundle' с полем items:[id…]. Экраны НЕ ходят в
   SHOP напрямую: витрину даёт Catalog.shop(), покупку проверяет
   Catalog.canBuy() — сюда же завтра встанут серверные цены и акции.
   ===================================================================== */
/* ЦЕЛЬНАЯ РАКЕТКА = КОМПЛЕКТУЮЩИЕ ДВИЖКА. Поле build называет основание и
   накладки из движкового каталога (84_racket.js: BLADES/RUBBERS); именно их
   Equipment.set() получает в матче. st:[скорость, вращение, контроль] —
   racketStats(build) движка, среднее арифметическое трёх деталей: тест
   equipment-wiring пересчитывает и сверяет, карточка не может врать.
   Никакой комплект не доминирует другой по всем четырём статам (тот же тест):
   бюджет статов един (258 на деталь), покупка даёт характер, не силу. */
/* Единственный товар экипировки в витрине — pan (единственная ракетка с
   собственной 3D-моделью, кроме стандартной). Шесть прежних ракеток сняты с
   продажи, но не удаляются: у игроков, купивших их, они остаются в инвентаре и
   продолжают работать. Сюрприза «исчезнувший предмет» нет. */
const SHOP = [
  { id: 'r-pan', nk: 'item.r-pan', kind: 'racket', r: 'leg', price: { cur: 'gems', amt: 500 }, col: '#3A3A3A', st: [67, 74, 57], build: { blade: 'b_hero', fh: 'r_hero', bh: 'r_hero' }, tagk: 'shop.tagNew' }
];
const LEGACY_ITEMS = [
  { id: 'r-offense', nk: 'item.r-offense', kind: 'racket', r: 'rare', price: { cur: 'coins', amt: 1200 }, col: '#B03A2E', st: [77, 57, 59], build: { blade: 'b_off', fh: 'r_fast', bh: 'r_fast' } },
  { id: 'r-loop', nk: 'item.r-loop', kind: 'racket', r: 'rare', price: { cur: 'coins', amt: 1400 }, col: '#2E4A6B', st: [61, 77, 61], build: { blade: 'b_loop', fh: 'r_tops', bh: 'r_tops' } },
  { id: 'r-control', nk: 'item.r-control', kind: 'racket', r: 'rare', price: { cur: 'coins', amt: 1100 }, col: '#1E8449', st: [56, 63, 79], build: { blade: 'b_ctl', fh: 'r_soft', bh: 'r_ctl' } },
  { id: 'r-defense', nk: 'item.r-defense', kind: 'racket', r: 'epic', price: { cur: 'coins', amt: 1800 }, col: '#6C3483', st: [54, 62, 81], build: { blade: 'b_def', fh: 'r_soft', bh: 'r_ctl' } },
  { id: 'r-hybrid', nk: 'item.r-hybrid', kind: 'racket', r: 'epic', price: { cur: 'coins', amt: 2200 }, col: '#935116', st: [75, 69, 53], build: { blade: 'b_off', fh: 'r_hyb', bh: 'r_hyb' } },
  { id: 'r-carbon', nk: 'item.r-carbon', kind: 'racket', r: 'epic', price: { cur: 'gems', amt: 260 }, col: '#95A5A6', st: [77, 63, 55], build: { blade: 'b_carb', fh: 'r_fast', bh: 'r_hyb' } }
];
/* Предметы вне витрины: бесплатная стандартная ракетка (скрыта из покупки). */
const BONUS_ITEMS = [
  { id: 'r-standard', nk: 'item.r-standard', kind: 'racket', r: 'common', price: null, col: '#8B7355', st: [64, 64, 64], build: { blade: 'b_base', fh: 'r_base', bh: 'r_base' } }
];
const ALL_ITEMS = SHOP.concat(LEGACY_ITEMS, BONUS_ITEMS);
const STAR_PACKS = [{ id: 'gems-80', g: 80, s: 49 }, { id: 'gems-500', g: 500, s: 249, best: 1 }, { id: 'gems-1200', g: 1200, s: 499 }];
const COIN_PACKS = [{ id: 'coins-500', c: 500, g: 10 }, { id: 'coins-1400', c: 1400, g: 25 }, { id: 'coins-3200', c: 3200, g: 50 }];
const Catalog = {
  byId(id) { return ALL_ITEMS.find((x) => x.id === id) || null; },
  rewardItem(reward) {
    if (!reward || reward.k !== 'card' || reward.n !== 1) return null;
    const it = reward.itemId !== undefined ? this.byId(reward.itemId) : ALL_ITEMS.find((x) => x.kind === 'racket' && typeof reward.col === 'string' && x.col.toLowerCase() === reward.col.toLowerCase());
    return it && it.kind !== 'bundle' ? it : null;
  },
  starPacks() { return STAR_PACKS; },
  coinPacks() { return COIN_PACKS; },
  starOffer(id) {
    const pack = STAR_PACKS.find((x) => x.id === id); if (pack) return { id, price: { cur: 'stars', amt: pack.s }, gems: pack.g };
    return id === 'premium-pass' ? { id, price: { cur: 'stars', amt: 349 }, premium: true, once: true } : null;
  },
  /* витрина на момент now: окно доступности + не бандлы (их показывают отдельно) */
  shop(now = Date.now()) {
    return SHOP.filter((it) => it.kind !== 'bundle' && (!it.from || now >= it.from) && (!it.to || now <= it.to));
  },
  bundles(now = Date.now()) {
    return SHOP.filter((it) => it.kind === 'bundle' && (!it.from || now >= it.from) && (!it.to || now <= it.to));
  },
  /* Пакет для движка: выбранная ракетка + её комплектующие. Единая точка
     сборки equip-сообщения — хост и UI шлют только через неё, движок при
     получении валидирует каждый id (неизвестный → базовая деталь). */
  equipPayload() {
    const racket = (typeof S !== 'undefined' && S.equipped && typeof S.equipped.racket === 'string' && S.equipped.racket) || 'r-standard';
    const payload = { racket };
    const it = this.byId(racket);
    if (it && it.build) payload.build = { blade: it.build.blade, fh: it.build.fh, bh: it.build.bh };
    return payload;
  },
  canBuy(it, state = S) {
    if (!it || this.byId(it.id) !== it || !it.price || !this.shop().includes(it) || !['coins', 'gems'].includes(it.price.cur) || !Number.isSafeInteger(it.price.amt) || it.price.amt <= 0) return { ok: false, why: 'unavailable' };
    if (state.owned.includes(it.id)) return { ok: false, why: 'owned' };
    if (state[it.price.cur] < it.price.amt) return { ok: false, why: 'funds' };
    return { ok: true };
  }
};
const itemName = (it) => (it ? t(it.nk) : '');
const kindName = (it) => { const kind = typeof it === 'string' ? it : it.kind; return t(kind === 'frame' ? 'shop.frame' : 'kind.' + kind); };
const rarityName = (r) => t('rarity.' + (r || 'common'));
const priceTag = (it) => (it && it.price ? `${it.price.cur === 'stars' ? Art.icon('tstar', { c: '#FFC93A', fill: '#FFC93A' }) : it.price.cur === 'gems' ? Art.gem(18) : Art.coin(18)}<b class="num">${fmt(it.price.amt)}</b>` : '');

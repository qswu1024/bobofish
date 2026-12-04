/* 套餐计价：省额与「单点参考价」统一由当前菜单价推导（首页 / 点餐页 / 结算共用一套口径）
   —— 之前卡片上的「单点X元」读的是套餐数据里写死的 orig，弹层里的省额却是按当前菜价实时算的，
      菜单调价后两边就会对不上（如 单点96元 却写「省14元」），这里改成同一个来源。 */
const util = require('./util');

// 数值兜底：兼容后台表单存成字符串的数字，异常值一律按 0 处理
function num(v) {
  const n = typeof v === 'string' ? Number(v) : v;
  return (typeof n === 'number' && isFinite(n)) ? n : 0;
}

// 套餐的单点参考价：锅底按可选最贵价（固定锅底按指定锅），配菜按分区价，饮料按最贵价
function refPrice(menu, p) {
  const guodi = (menu && menu.guodi) || [], zones = (menu && menu.zones) || [], drinks = (menu && menu.drinks) || [];
  const c = (p && p.calc) || {};
  const pots = guodi.filter(g => g.status !== 'off');
  const maxPot = pots.length ? Math.max.apply(null, pots.map(g => num(g.price))) : 0;
  const drinksOn = drinks.filter(d => d.status !== 'off');
  const maxDrink = drinksOn.length ? Math.max.apply(null, drinksOn.map(d => num(d.price))) : 0;
  const XLD = guodi.find(g => g.name === '香辣啵啵鱼');
  const potUnit = c.potFixed && XLD ? num(XLD.price) : maxPot;
  let ref = num(c.pot) * potUnit;
  (c.sides || []).forEach(x => {
    const z = zones.find(z => z.zone === x[0]);
    if (z) ref += num(z.price) * num(x[1]);
  });
  ref += num(c.drinks) * maxDrink;
  return util.moneyFloor(ref);
}

/* 套餐报价（唯一口径）：price 套餐价 / orig 单点参考价 / save 可省金额
   算得出就按当前菜单价（顾客能在购物车里核对），算不出才退回商家填的原价。 */
function quote(menu, p) {
  const price = util.moneyFloor(num(p && p.price));
  const ref = refPrice(menu, p);
  const manualOrig = util.moneyFloor(num(p && p.orig));
  const base = ref > 0 ? ref : manualOrig;
  // 商家手动填了省额就认它：单点价随之锁定为「套餐价+省额」，保证 单点价-套餐价=省额 恒成立
  const manualSave = (typeof (p && p.saveManual) === 'number' && p.saveManual > 0) ? util.moneyFloor(p.saveManual) : 0;
  let orig = manualSave > 0 ? util.moneyFloor(price + manualSave) : (base > price ? base : 0);
  let save = manualSave > 0 ? manualSave : util.moneyFloor(Math.max(0, base - price));
  // 单点价不高于套餐价时不对外展示「单点X元」，避免出现套餐比单点还贵的倒挂文案
  if (!(orig > price)) { orig = 0; save = 0; }
  return { price, orig, save };
}

function build(menu, p) {
  const q = quote(menu, p);
  const c = p.calc || {};
  // 构建自选分组（锅底×N / 各元区配菜×N / 饮料×N），固定香辣锅底（整份）无需选
  const groups = [];
  if (c.pot > 0) {
    if (c.potFixed || c.pot < 1) {
      groups.push({ key: 'pot', type: 'pot', title: '锅底', fixed: true, need: 1, fixedName: '香辣啵啵鱼', opts: [] });
    } else {
      groups.push({ key: 'pot', type: 'pot', title: '选择锅底', need: c.pot, fixed: false,
        opts: ((menu && menu.guodi) || []).filter(g => g.status !== 'off' && !g.soldout).map(g => g.name) });
    }
  }
  (c.sides || []).forEach(x => {
    const z = ((menu && menu.zones) || []).find(z => z.zone === x[0]);
    if (!z) return;
    groups.push({ key: 's' + x[0], type: 'side', title: z.zone + '元区配菜', need: x[1], fixed: false,
      opts: (z.items || []).filter(it => (typeof it === 'string' ? true : !it.soldout)).map(it => typeof it === 'string' ? it : it.name) });
  });
  if (c.drinks > 0) {
    groups.push({ key: 'drink', type: 'drink', title: '选择饮料', need: c.drinks, fixed: false,
      opts: ((menu && menu.drinks) || []).filter(d => d.status !== 'off' && !d.soldout).map(d => d.name) });
  }
  groups.forEach(g => { g.opts = g.opts || []; });
  const sel = {};
  groups.forEach(g => { sel[g.key] = {}; });  // 每组为 {菜名: 份数} 映射，支持同菜多份
  return {
    packSheet: Object.assign({}, p, {
      price: q.price, orig: q.orig, save: q.save, soldout: !!p.soldout,
      saveText: q.save > 0 ? '按套餐价结算，比单点最高可省 ' + util.fmt(q.save) : '按套餐价结算'
    }),
    groups, sel
  };
}

// 当前自选搭配的单点价：锅底按所选口味价、配菜按分区价、饮料按所选价
function selectedRef(menu, groups, sel) {
  const guodi = (menu && menu.guodi) || [], zones = (menu && menu.zones) || [], drinks = (menu && menu.drinks) || [];
  let total = 0;
  (groups || []).forEach(g => {
    if (g.fixed) {
      const gd = guodi.find(x => x.name === g.fixedName);
      total += gd ? num(gd.price) : 0;
      return;
    }
    const m = (sel && sel[g.key]) || {};
    Object.keys(m).forEach(name => {
      if (name === 'pkTotal') return;
      const qty = num(m[name]);
      if (qty <= 0) return;
      let unit = 0;
      if (g.type === 'pot') { const gd = guodi.find(x => x.name === name); unit = gd ? num(gd.price) : 0; }
      else if (g.type === 'side') { const z = zones.find(z => ('s' + z.zone) === g.key); unit = z ? num(z.price) : 0; }
      else if (g.type === 'drink') { const dk = drinks.find(x => x.name === name); unit = dk ? num(dk.price) : 0; }
      total += unit * qty;
    });
  });
  return util.moneyFloor(total);
}

// 弹层提示：把「套餐价」和「你这一套单点要多少钱」摆在一起，避免选了便宜搭配反而更贵
function selHint(menu, price, groups, sel) {
  const ref = selectedRef(menu, groups, sel);
  const pk = num(price);
  if (!(ref > 0)) return { text: '按套餐价 ' + util.fmt(pk) + ' 结算', warn: false };
  const diff = util.moneyFloor(ref - pk);
  if (diff > 0) return { text: '套餐价 ' + util.fmt(pk) + ' · 同款单点 ' + util.fmt(ref) + '，省 ' + util.fmt(diff), warn: false };
  if (diff === 0) return { text: '套餐价 ' + util.fmt(pk) + ' · 同款单点 ' + util.fmt(ref) + '，与单点同价', warn: false };
  return { text: '同款单点仅 ' + util.fmt(ref) + '，比套餐 ' + util.fmt(pk) + ' 便宜，建议直接单点', warn: true };
}

module.exports = { build, quote, refPrice, selectedRef, selHint };

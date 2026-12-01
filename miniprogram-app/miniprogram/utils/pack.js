/* 套餐弹层数据构建：省额计算 + 按活动规则生成自选分组（首页与点餐页共用） */
const util = require('./util');

function build(menu, p) {
  const guodi = menu.guodi || [], zones = menu.zones || [], drinks = menu.drinks || [];
  const MAXPOT = Math.max.apply(null, guodi.filter(g => g.status !== 'off').map(g => g.price).concat([0]));
  const MAXDRINK = Math.max.apply(null, drinks.filter(d => d.status !== 'off').map(d => d.price).concat([0]));
  const c = p.calc || { pot: 0, sides: [], drinks: 0 };
  const XLD = guodi.find(g => g.name === '香辣啵啵鱼');
  const potUnit = c.potFixed && XLD ? XLD.price : MAXPOT;
  const ref = c.pot * potUnit + (c.sides || []).reduce((t, x) => t + (zones.find(z => z.zone === x[0]) || { price: 0 }).price * x[1], 0) + c.drinks * MAXDRINK;
  const save = (typeof p.saveManual === 'number') ? util.moneyFloor(p.saveManual) : util.moneyFloor(ref - p.price);
  // 构建自选分组（锅底×N / 各元区配菜×N / 饮料×N），固定香辣锅底（整份）无需选
  const groups = [];
  if (c.pot > 0) {
    if (c.potFixed || c.pot < 1) {
      groups.push({ key: 'pot', type: 'pot', title: '锅底', fixed: true, need: 1, fixedName: '香辣啵啵鱼', opts: [] });
    } else {
      groups.push({ key: 'pot', type: 'pot', title: '选择锅底', need: c.pot, fixed: false,
        opts: guodi.filter(g => g.status !== 'off' && !g.soldout).map(g => g.name) });
    }
  }
  (c.sides || []).forEach(x => {
    const z = zones.find(z => z.zone === x[0]);
    if (!z) return;
    groups.push({ key: 's' + x[0], type: 'side', title: z.zone + '元区配菜', need: x[1], fixed: false,
      opts: (z.items || []).filter(it => (typeof it === 'string' ? true : !it.soldout)).map(it => typeof it === 'string' ? it : it.name) });
  });
  if (c.drinks > 0) {
    groups.push({ key: 'drink', type: 'drink', title: '选择饮料', need: c.drinks, fixed: false,
      opts: drinks.filter(d => d.status !== 'off' && !d.soldout).map(d => d.name) });
  }
  groups.forEach(g => { g.opts = g.opts || []; });
  const sel = {};
  groups.forEach(g => { sel[g.key] = {}; });  // 每组为 {菜名: 份数} 映射，支持同菜多份
  return {
    packSheet: Object.assign({}, p, { soldout: !!p.soldout, saveText: save > 0 ? '按套餐价结算，比单点最高可省 ' + util.fmt(save) : '' }),
    groups, sel
  };
}

module.exports = { build };

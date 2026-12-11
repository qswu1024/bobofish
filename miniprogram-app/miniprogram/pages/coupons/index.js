// 我的优惠券：新人三类券（堂食/自提/外卖，各自金额与有效期）+ 会员周一/周三限价券
const api = require('../../utils/api');
const util = require('../../utils/util');
const holidays = require('../../utils/holidays');

Page({
  data: { list: [], empty: false, nbTip: '', mon: 3, wed: 5, discount: 88 },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    // 规则统一走 normRules：菜单未加载/字段缺失时也不会把「新人券 0 元（停发）」显示成 10 元
    const r = util.normRules((app.globalData.menu && app.globalData.menu.rules) || {});
    // 说明区按三类场景各自展示金额 + 有效天数（0 元停发的场景直接不出现）
    const nbTip = [
      ['堂食', r.nbDineAmt, r.nbDineDays],
      ['自提', r.nbPickAmt, r.nbPickDays],
      ['外卖', r.nbDeliverAmt, r.nbDeliverDays]
    ].filter(x => Number(x[1]) > 0)
      .map(x => x[0] + ' ' + util.fmt(x[1]) + '（' + (Number(x[2]) || 30) + ' 天内有效）')
      .join(' / ');
    const render = u => {
      const today = util.dateStr();
      // 今天是法定节假日 / 情人节 / 圣诞节：新人券当天不可用（券还在，明天照用）
      const hd = holidays.blockOf(today);
      const list = (u.couponList || []).map(c => {
        // 状态：已使用 > 已过期 > 今日节假日不可用 > 可用
        let status = '可用', cls = 'ok';
        if (c.used) { status = '已使用'; cls = 'used'; }
        else if (c.wd > 0 && c.date && c.date < today) { status = '已过期'; cls = 'off'; }
        else if (c.wd === 0 && util.couponExpired(c, today)) { status = '已过期'; cls = 'off'; }
        else if (c.wd === 0 && hd) { status = '今日不可用'; cls = 'off'; }
        let name, desc;
        if (c.wd === 0) {
          name = util.couponTitle(c) + ' ' + util.fmt(c.amt);
          desc = '限' + util.scopeLabel(c.scope) + '订单使用 · 套餐不参与优惠（只抵非套餐商品） · 法定节假日、情人节、圣诞节不可用';
        } else {
          name = (c.wd === 1 ? '周一' : '周三') + '抵用券 ' + util.fmt(c.amt);
          desc = '限抵一份 ' + c.amt + ' 元及以内配菜/饮料 · 仅 ' + c.date + '（' + (c.wd === 1 ? '周一' : '周三') + '）可用';
          if (!c.used && c.wd > 0 && c.date >= today && c.date !== today) desc += ' · ' + c.date + ' 生效';
        }
        // 新人券按各自配置的天数到期；会员券为指定日期当天
        const dateText = c.wd > 0 ? c.date + ' 当天' : (c.exp ? c.exp + ' 前有效' : '长期有效');
        return Object.assign({}, c, { name, desc, status, cls, dateText });
      });
      // 可用在前，失效在后
      const order = { ok: 0, off: 1, used: 2 };
      list.sort((a, b) => (order[a.cls] - order[b.cls]) || ((a.exp || a.date || '9999') < (b.exp || b.date || '9999') ? -1 : 1));
      this.setData({
        list, empty: !list.length, nbTip,
        hdRule: holidays.RULE_TEXT,
        mon: r.mon || 3, wed: r.wed || 5, discount: r.discount || 88
      });
    };
    if (app.globalData.user) render(app.globalData.user);
    api.call('user.get').then(r => {
      const u = r && r.user;
      if (u) { app.globalData.user = u; render(u); }
    });
  }
});

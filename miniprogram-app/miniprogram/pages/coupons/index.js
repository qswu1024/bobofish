// 我的优惠券：新人三张券（堂食/自取/外送，领取后一个月内）+ 会员周一/周三限价券
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  data: { list: [], empty: false, newbieAmt: 10, mon: 3, wed: 5, discount: 88 },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    // 规则统一走 normRules：菜单未加载/字段缺失时也不会把「新人券 0 元（停发）」显示成 10 元
    const r = util.normRules((app.globalData.menu && app.globalData.menu.rules) || {});
    const render = u => {
      const today = util.dateStr();
      const list = (u.couponList || []).map(c => {
        // 状态：已使用 > 已过期 > 可用
        let status = '可用', cls = 'ok';
        if (c.used) { status = '已使用'; cls = 'used'; }
        else if (c.wd > 0 && c.date && c.date < today) { status = '已过期'; cls = 'off'; }
        else if (c.wd === 0 && util.couponExpired(c, today)) { status = '已过期'; cls = 'off'; }
        let name, desc;
        if (c.wd === 0) {
          name = util.couponTitle(c) + ' ' + util.fmt(c.amt);
          desc = '限' + util.scopeLabel(c.scope) + '订单使用 · 套餐不参与优惠（只抵非套餐商品）';
        } else {
          name = (c.wd === 1 ? '周一' : '周三') + '抵用券 ' + util.fmt(c.amt);
          desc = '限抵一份 ' + c.amt + ' 元及以内配菜/饮料 · 仅 ' + c.date + '（' + (c.wd === 1 ? '周一' : '周三') + '）可用';
          if (!c.used && c.wd > 0 && c.date >= today && c.date !== today) desc += ' · ' + c.date + ' 生效';
        }
        // 新人券按「领取后一个月」到期；会员券为指定日期当天
        const dateText = c.wd > 0 ? c.date + ' 当天' : (c.exp ? c.exp + ' 前有效' : '长期有效');
        return Object.assign({}, c, { name, desc, status, cls, dateText });
      });
      // 可用在前，失效在后
      const order = { ok: 0, off: 1, used: 2 };
      list.sort((a, b) => (order[a.cls] - order[b.cls]) || ((a.exp || a.date || '9999') < (b.exp || b.date || '9999') ? -1 : 1));
      // 说明区的面额跟随后台配置（以前写死 5 元，后台改成 10 元时页面还是 5）
      const nb = (u.couponList || []).find(c => c.wd === 0);
      this.setData({
        list, empty: !list.length,
        newbieAmt: nb ? nb.amt : r.newUserCoupon,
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

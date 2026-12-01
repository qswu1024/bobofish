// 我的优惠券：会员周一/周三限价券 + 新人体验券
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  data: { list: [], empty: false },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const render = u => {
      const today = util.dateStr();
      const list = (u.couponList || []).map(c => {
        // 状态：已使用 > 已过期 > 可用
        let status = '可用', cls = 'ok';
        if (c.used) { status = '已使用'; cls = 'used'; }
        else if (c.wd > 0 && c.date && c.date < today) { status = '已过期'; cls = 'off'; }
        let name, desc;
        if (c.wd === 0) { name = '新人体验券 ' + util.fmt(c.amt); desc = '下单立抵 ' + c.amt + ' 元 · 可与套餐同用，不抵套餐费用'; }
        else {
          name = (c.wd === 1 ? '周一' : '周三') + '抵用券 ' + util.fmt(c.amt);
          desc = '限抵一份 ' + c.amt + ' 元及以内配菜/饮料 · 仅 ' + c.date + '（' + (c.wd === 1 ? '周一' : '周三') + '）可用';
          if (!c.used && c.wd > 0 && c.date >= today && c.date !== today) desc += ' · ' + c.date + ' 生效';
        }
        return Object.assign({}, c, { name, desc, status, cls, dateText: c.wd > 0 ? c.date : '长期有效' });
      });
      // 可用在前，失效在后
      const order = { ok: 0, off: 1, used: 2 };
      list.sort((a, b) => (order[a.cls] - order[b.cls]) || ((a.date || '9999') < (b.date || '9999') ? -1 : 1));
      this.setData({ list, empty: !list.length });
    };
    if (app.globalData.user) render(app.globalData.user);
    api.call('user.get').then(r => {
      const u = r && r.user;
      if (u) { app.globalData.user = u; render(u); }
    });
  }
});

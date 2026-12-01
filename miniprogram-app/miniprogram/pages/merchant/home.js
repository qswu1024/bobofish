// 商家工作台：经营统计 + 热销
const api = require('../../utils/api');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), { today: null, recharge: null, top: [] }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/home' });
    this.load();
  },
  load() {
    api.call('admin.stats').then(r => {
      this.setData({ today: r && r.today, recharge: r && r.recharge, top: (r && r.top) || [] });
    });
  }
}));

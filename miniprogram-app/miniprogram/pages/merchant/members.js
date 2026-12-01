// 商家会员管理：会员列表 + 手动调整积分
const api = require('../../utils/api');
const util = require('../../utils/util');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), { cur: '/pages/merchant/members', members: [], loading: true }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/members' });
    this.load();
  },
  load() {
    this.setData({ loading: true });
    api.call('admin.members').then(r => {
      this.setData({ members: ((r && r.members) || []).map(x => Object.assign({}, x, { totalText: util.fmt(x.total || 0) })), loading: false });
    }).catch(() => this.setData({ loading: false }));
  },
  adjust(e) {
    const i = e.currentTarget.dataset.i;
    const m = this.data.members[i];
    wx.showModal({
      title: '调整积分',
      editable: true,
      placeholderText: '输入变动积分，如 100 或 -50',
      success: r => {
        if (!r.confirm) return;
        const delta = Number(r.content);
        if (!delta) { wx.showToast({ title: '请输入有效数值', icon: 'none' }); return; }
        api.call('admin.adjustPoints', { phone: m.phone, delta }).then(() => {
          wx.showToast({ title: '已调整 ' + (delta > 0 ? '+' : '') + delta + ' 积分', icon: 'none' });
          this.load();
        });
      }
    });
  }
}));

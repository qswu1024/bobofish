// 我的地址：外卖下单自动保存的地址簿（最近使用置顶），支持删除
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  data: { list: [], loading: true },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    api.call('addr.list').then(r => {
      this.setData({ list: (r && r.list) || [], loading: false });
    }).catch(() => this.setData({ list: [], loading: false }));
  },
  del(e) {
    const id = e.currentTarget.dataset.id;
    const item = this.data.list.find(x => x.id === id || x._id === id);
    wx.showModal({
      title: '删除地址', content: '确定删除「' + (item ? item.address : '') + '」吗？',
      success: r => {
        if (!r.confirm) return;
        api.call('addr.delete', { id }).then(() => this.load());
      }
    });
  },
  goMenu() { wx.switchTab({ url: '/pages/menu/index' }); }
});

// 商家配菜柜管理：分区价格 + 菜品增删 + 售罄切换
const api = require('../../utils/api');
const util = require('../../utils/util');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), { cur: '/pages/merchant/cabinet', zones: [] }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/cabinet' });
    this.load();
  },
  load() {
    api.call('menu.get').then(m => {
      getApp().globalData.menu = m;
      const zones = (m.zones || []).map(z => Object.assign({}, z, {
        // 保留条目上已有的字段（img 等），只补齐 name/soldout
        items: (z.items || []).map(it => typeof it === 'string'
          ? { name: it, soldout: false }
          : Object.assign({}, it, { soldout: !!it.soldout }))
      }));
      this.setData({ zones });
    });
  },
  price(e) {
    const { i } = e.currentTarget.dataset;
    const zones = this.data.zones.slice();
    zones[i] = Object.assign({}, zones[i], { price: Number(e.detail.value) || 0 });
    this.setData({ zones });
  },
  newItem(e) {
    const { i } = e.currentTarget.dataset;
    const zones = this.data.zones.slice();
    zones[i] = Object.assign({}, zones[i]);
    zones[i].new = e.detail.value;
    this.setData({ zones });
  },
  addItem(e) {
    const { i } = e.currentTarget.dataset;
    const z = this.data.zones[i];
    const name = (z.new || '').trim();
    if (!name) return;
    if ((z.items || []).some(x => x.name === name)) { wx.showToast({ title: '已存在', icon: 'none' }); return; }
    const zones = this.data.zones.slice();
    zones[i] = Object.assign({}, z, { items: (z.items || []).concat({ name, soldout: false }), new: '' });
    this.setData({ zones });
    this.saveZone(i);
  },
  delItem(e) {
    const { i, name } = e.currentTarget.dataset;
    const z = this.data.zones[i];
    const items = (z.items || []).filter(x => x.name !== name);
    const zones = this.data.zones.slice();
    zones[i] = Object.assign({}, z, { items });
    this.setData({ zones });
    this.saveZone(i);
  },
  // 给某条配菜设置/更换图片（点条目左侧缩略图触发）
  pickItemImg(e) {
    const { i, name } = e.currentTarget.dataset;
    util.pickAndUpload().then(fileID => {
      const z = this.data.zones[i];
      const items = (z.items || []).map(x => x.name === name ? Object.assign({}, x, { img: fileID }) : x);
      const zones = this.data.zones.slice();
      zones[i] = Object.assign({}, z, { items });
      this.setData({ zones });
      this.saveZone(i);
      wx.showToast({ title: '图片已更新', icon: 'success' });
    }).catch(() => {});
  },
  // 点击菜品名：切换售罄状态
  togItem(e) {
    const { i, name } = e.currentTarget.dataset;
    const z = this.data.zones[i];
    const items = (z.items || []).map(x => x.name === name ? Object.assign({}, x, { soldout: !x.soldout }) : x);
    const zones = this.data.zones.slice();
    zones[i] = Object.assign({}, z, { items });
    this.setData({ zones });
    this.saveZone(i);
    const it = items.find(x => x.name === name);
    wx.showToast({ title: name + (it.soldout ? ' 已售罄' : ' 已恢复供应'), icon: 'none' });
  },
  saveZone(i) {
    const z = Object.assign({}, this.data.zones[i]);
    delete z.new;
    api.call('menu.saveZone', { zone: z });
  },
  savePrice(e) {
    const { i } = e.currentTarget.dataset;
    const p = Number(this.data.zones[i].price);
    if (!(p > 0)) { wx.showToast({ title: '价格需大于0', icon: 'none' }); return; }
    this.saveZone(i);
    wx.showToast({ title: '分区价格已保存', icon: 'success' });
  }
}));

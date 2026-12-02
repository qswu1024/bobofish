// 商家菜品管理：锅底/饮料 新增与编辑
const api = require('../../utils/api');
const util = require('../../utils/util');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/dishes',
    kind: 'guodi', guodi: [], drinks: [],
    sheet: null, show: false
  }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/dishes' });
    this.load();
  },
  load() {
    api.call('menu.get').then(m => {
      getApp().globalData.menu = m;
      this.setData({
        guodi: (m.guodi || []).map(g => Object.assign({}, g, { priceText: util.fmt(g.price) })),
        drinks: (m.drinks || []).map(dk => Object.assign({}, dk, { priceText: util.fmt(dk.price) }))
      });
    });
  },
  pick(e) { this.setData({ kind: e.currentTarget.dataset.k }); },
  add() {
    this.setData({
      show: true,
      sheet: this.data.kind === 'guodi'
        ? { name: '', price: '', sub: '', intro: '', status: 'on', soldout: false, img: '' }
        : { name: '', price: '', ico: '🥤', status: 'on', soldout: false, img: '' }
    });
  },
  edit(e) {
    const i = e.currentTarget.dataset.i;
    const list = this.data.kind === 'guodi' ? this.data.guodi : this.data.drinks;
    const it = Object.assign({}, list[i]);
    if (typeof it.soldout === 'undefined') it.soldout = false;
    if (!it.img) it.img = '';
    it._srcName = it.name; // 记录原名称：改名保存时后端按原名称匹配旧数据（旧数据无 id 的兼容）
    this.setData({ show: true, sheet: it });
  },
  /* 上传菜品图（锅底/饮料共用） */
  pickImg() {
    util.pickAndUpload().then(fileID => {
      this.setData({ sheet: Object.assign({}, this.data.sheet, { img: fileID }) });
      wx.showToast({ title: '图片已上传', icon: 'success' });
    }).catch(() => {});
  },
  clearImg() {
    this.setData({ sheet: Object.assign({}, this.data.sheet, { img: '' }) });
  },
  close() { this.setData({ show: false }); },
  f(e) {
    const k = e.currentTarget.dataset.k;
    const sheet = Object.assign({}, this.data.sheet);
    sheet[k] = e.detail.value;
    this.setData({ sheet });
  },
  tog() {
    const sheet = Object.assign({}, this.data.sheet);
    sheet.status = sheet.status === 'on' ? 'off' : 'on';
    this.setData({ sheet });
  },
  togSold() {
    const sheet = Object.assign({}, this.data.sheet);
    sheet.soldout = !sheet.soldout;
    this.setData({ sheet });
  },
  save() {
    const s = this.data.sheet;
    if (!s.name) { wx.showToast({ title: '请填写名称', icon: 'none' }); return; }
    const price = Number(s.price);
    if (!(price > 0)) { wx.showToast({ title: '请填写有效价格', icon: 'none' }); return; }
    s.price = Math.floor(price * 100) / 100;
    // 新增时统一生成 id（锅底/饮料都依赖 id 定位更新，无 id 会被误判为新增）
    if (!s.id && !s._id) s.id = (this.data.kind === 'guodi' ? 'g' : 'd') + Date.now();
    const srcName = s._srcName || ''; // 原名称（编辑时才有）：旧缓存数据无 id 时按原名称匹配
    const item = Object.assign({}, s);
    delete item._srcName; // 内部字段不入库
    item.img = String(item.img || '').trim(); // 菜品图：云存储 fileID 或包内路径，留空则按命名规则回退
    api.call('menu.saveDish', { kind: this.data.kind, item: item, srcName: srcName }).then(r => {
      if (!r || r.ok === false) { wx.showToast({ title: (r && r.msg) || '保存失败，请重试', icon: 'none' }); return; }
      wx.showToast({ title: '已保存', icon: 'success' });
      this.setData({ show: false });
      this.load();
    }).catch(() => wx.showToast({ title: '保存失败，请重试', icon: 'none' }));
  }
}));

// 商家菜品管理：锅底 / 饮料 / 主食与打包盒 新增与编辑
const api = require('../../utils/api');
const util = require('../../utils/util');
const nav = require('./nav');

const KIND_NAME = { guodi: '锅底', drinks: '饮料', extras: '主食/打包盒' };

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/dishes',
    kind: 'guodi', guodi: [], drinks: [], extras: [],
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
        drinks: (m.drinks || []).map(dk => Object.assign({}, dk, { priceText: util.fmt(dk.price) })),
        extras: (m.extras || []).map(x => Object.assign({}, x, { priceText: util.fmt(x.price) }))
      });
    });
  },
  pick(e) { this.setData({ kind: e.currentTarget.dataset.k }); },
  /* 老环境漏跑 init 时 extras 为空：一键写入默认三项，顾客端分类才会出现 */
  seedExtras() {
    wx.showModal({
      title: '写入默认主食/打包盒',
      content: '将写入「米饭 2元/份」「啵啵鱼大号打包盒 2元/个」「打包盒 1元/个」，已存在的不重复写入。',
      success: r => {
        if (!r.confirm) return;
        wx.showLoading({ title: '写入中', mask: true });
        api.call('menu.seedExtras').then(res => {
          wx.hideLoading();
          if (!res || res.ok === false) { wx.showToast({ title: (res && res.msg) || '写入失败', icon: 'none' }); return; }
          wx.showToast({ title: res.msg || '已写入', icon: 'none' });
          this.load();
        }).catch(() => {
          wx.hideLoading();
          wx.showToast({ title: '写入失败：请先重新部署云函数 api', icon: 'none', duration: 3000 });
        });
      }
    });
  },
  list() {
    return this.data.kind === 'guodi' ? this.data.guodi
      : (this.data.kind === 'drinks' ? this.data.drinks : this.data.extras);
  },
  add() {
    const k = this.data.kind;
    this.setData({
      show: true,
      sheet: k === 'guodi'
        ? { name: '', price: '', sub: '', intro: '', status: 'on', soldout: false, img: '' }
        : (k === 'drinks'
          ? { name: '', price: '', ico: '🥤', status: 'on', soldout: false, img: '' }
          : { cat: '主食', name: '', price: '', unit: '份', ico: '🍚', status: 'on', soldout: false })
    });
  },
  edit(e) {
    const i = e.currentTarget.dataset.i;
    const it = Object.assign({}, this.list()[i]);
    if (typeof it.soldout === 'undefined') it.soldout = false;
    if (!it.img) it.img = '';
    it._srcName = it.name; // 记录原名称：改名保存时后端按原名称匹配旧数据（旧数据无 id 的兼容）
    this.setData({ show: true, sheet: it });
  },
  /* 主食/打包盒：切换分类时顺带把单位与图标换成默认值 */
  pickCat(e) {
    const cat = e.currentTarget.dataset.cat;
    const sheet = Object.assign({}, this.data.sheet, { cat });
    if (!this.data.sheet.id) {
      sheet.unit = cat === '打包盒' ? '个' : '份';
      sheet.ico = cat === '打包盒' ? '📦' : '🍚';
    }
    this.setData({ sheet });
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
    // 新增时统一生成 id（锅底/饮料/主食打包盒都依赖 id 定位更新，无 id 会被误判为新增）
    if (!s.id && !s._id) s.id = (this.data.kind === 'guodi' ? 'g' : (this.data.kind === 'drinks' ? 'd' : 'x')) + Date.now();
    if (this.data.kind === 'extras') {
      if (!s.cat) s.cat = '主食';
      if (!s.unit) s.unit = s.cat === '打包盒' ? '个' : '份';
      if (!s.ico) s.ico = s.cat === '打包盒' ? '📦' : '🍚';
    }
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

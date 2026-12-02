const api = require('../../utils/api');
const util = require('../../utils/util');
const pack = require('../../utils/pack');
const STAPLE_OPTS = ['2 份米饭', '4 个馒头', '1 份米饭 + 2 个馒头'];

Page({
  data: {
    store: null, rules: null,
    cats: [], zones: [], curCat: '锅底',
    guodiList: [], zoneGroups: [], curZone: null, drinkList: [],
    packs: [], packSheet: null, showPack: false, pkGroups: [], pkSel: {}, pkDone: 0, pkNeed: 0, pkReady: false,
    kw: '', searchResults: [],
    cart: [], subtotal: 0, cartCount: 0, canPay: false,
    stSheet: null, showStaple: false, showCart: false, stOpts: STAPLE_OPTS, stSel: 0, stQty: 1
  },
  onLoad() {
    const app = getApp();
    const menu = app.globalData.menu;
    if (menu) this.setup(menu);
    else api.call('menu.get').then(m => { app.globalData.menu = m; this.setup(m); });
  },
  onShow() {
    this.syncCart();
    // 每次进入页面都按购物车重渲染份数角标（含"再来一单"回填的场景）
    const m = getApp().globalData.menu;
    if (m) this.renderMenu(m);
    if (getApp().globalData.entryCat) {
      this.switchCat(getApp().globalData.entryCat);
      getApp().globalData.entryCat = '';
    }
  },
  setup(menu) {
    const zones = menu.zones || [];
    const cats = [
      { name: '优惠套餐', ico: '🎁', label: '优惠套餐' },
      { name: '锅底', ico: '🍲', label: '锅底·主食' },
      { name: '配菜柜', ico: '🥬', label: '配菜柜', subs: zones.map(z => z.zone) },
      { name: '饮料', ico: '🥤', label: '饮料' }
    ];
    this.setData({ store: menu.store, rules: menu.rules, cats, zones, packs: menu.packs || [] });
    this.renderMenu(menu);
    this.syncCart();
  },
  renderMenu(menu) {
    const cart = getApp().globalData.cart;
    const qtyOf = key => { const it = cart.find(x => x.key === key); return it ? it.qty : 0; };
    const guodiList = (menu.guodi || []).filter(g => g.status !== 'off').map(g => Object.assign({}, g, { qty: qtyOf('g_' + g.id), soldout: !!g.soldout, img: g.img || util.dishImg(g.name) }));
    const zoneGroups = (menu.zones || []).map(z => Object.assign({}, z, {
      priceText: util.fmt(z.price),
      items: (z.items || []).map(it => {
        const name = typeof it === 'string' ? it : it.name;
        return { name, soldout: typeof it === 'object' && !!it.soldout, qty: qtyOf('s_' + name), img: util.imgOf(it, name, z.zone) };
      })
    }));
    const drinkList = (menu.drinks || []).filter(d => d.status !== 'off').map(d => Object.assign({}, d, { qty: qtyOf('d_' + d.name), soldout: !!d.soldout }));
    this.setData({ guodiList, zoneGroups, drinkList });
    this.switchCat(this.data.curCat);
    if (this.data.kw) this.doSearch();
  },
  /* ===== 搜索：全菜品（锅底/配菜/饮料）名称匹配，结果可直接加购 ===== */
  onSearchInput(e) { this.setData({ kw: e.detail.value }); this.doSearch(); },
  clearSearch() { this.setData({ kw: '' }); this.doSearch(); },
  doSearch() {
    const kw = (this.data.kw || '').trim();
    if (!kw) { this.setData({ searchResults: [] }); return; }
    const res = [];
    (this.data.guodiList || []).forEach(g => {
      if (g.name.indexOf(kw) > -1 || (g.sub || '').indexOf(kw) > -1) res.push({ type: 'guodi', key: 'g_' + g.id, id: g.id, name: g.name, ico: '🍲', catName: '锅底', priceText: util.fmt(g.price), unit: '元/锅', soldout: g.soldout, qty: g.qty });
    });
    (this.data.zoneGroups || []).forEach(z => (z.items || []).forEach(it => {
      if (it.name.indexOf(kw) > -1) res.push({ type: 'side', key: 's_' + it.name, name: it.name, ico: '🥬', catName: z.zone + '元区', priceText: util.fmt(z.price), unit: '元/份', soldout: it.soldout, qty: it.qty, zone: z.zone });
    }));
    (this.data.drinkList || []).forEach(d => {
      if (d.name.indexOf(kw) > -1) res.push({ type: 'drink', key: 'd_' + d.name, name: d.name, ico: d.ico || '🥤', catName: '饮料', priceText: util.fmt(d.price), unit: '元', soldout: d.soldout, qty: d.qty });
    });
    this.setData({ searchResults: res });
  },
  /* 搜索结果里的配菜/饮料加减：转发到对应分类处理器，购物车与角标自动同步 */
  srOp(e) {
    const { type, name, zone, d } = e.currentTarget.dataset;
    if (type === 'side') this.sideOp({ currentTarget: { dataset: { name, zone, d } } });
    else if (type === 'drink') this.drinkOp({ currentTarget: { dataset: { name, d } } });
  },
  switchCat(c) {
    const cur = this.data.cats.find(x => x.name === c) ? c : (String(c).indexOf('元') > -1 ? String(parseInt(c)) + '元区' : '锅底');
    this.setData({ curCat: cur });
    const zoneMatch = cur.match(/^(\d+)元区$/);
    // 仅价格分区显示 curZone 列表；切到其它分类必须清空，否则 10元区列表会残留在饮料等分类页面上
    this.setData({ curZone: zoneMatch ? (this.data.zoneGroups.find(g => g.zone === parseInt(zoneMatch[1])) || null) : null });
    this.renderCats();
  },
  renderCats() {
    const cart = getApp().globalData.cart;
    const cats = this.data.cats.map(c => {
      // 优惠套餐分类统计购物车里的「套餐」条目；配菜柜含各元区；其余按分类名
      const catKey = c.name === '优惠套餐' ? '套餐' : c.name;
      let n = cart.filter(i => i.cat === catKey).reduce((s, i) => s + i.qty, 0);
      // subs 保持纯数字数组（zone 值），角标数量放独立映射，杜绝对象被直接输出到模板
      const subCounts = {};
      (c.subs || []).forEach(z => {
        subCounts[z] = cart.filter(i => i.cat === '配菜柜' && i.spec === z + '元区/份').reduce((s, i) => s + i.qty, 0);
      });
      return Object.assign({}, c, { active: c.name === this.data.curCat || (c.subs && this.data.curCat.indexOf('元区') > 0), count: n, subCounts });
    });
    this.setData({ cats });
  },
  tapCat(e) { this.switchCat(e.currentTarget.dataset.name); },
  tapSub(e) { this.switchCat(e.currentTarget.dataset.zone + '元区'); },

  /* ===== 优惠套餐（与首页活动套餐同一套自选规则） ===== */
  openPack(e) {
    const id = e.currentTarget.dataset.id;
    const p = (this.data.packs || []).find(x => x.id === id || x._id === id);
    if (!p) return;
    const r = pack.build(getApp().globalData.menu || {}, p);
    this.setData({ packSheet: r.packSheet, pkGroups: r.groups, pkSel: r.sel, showPack: true });
    this.syncPkCount();
  },
  pkPick(e) {
    const gkey = e.currentTarget.dataset.gkey;
    const name = e.currentTarget.dataset.name;
    const g = (this.data.pkGroups || []).find(x => x.key === gkey);
    if (!g || g.fixed) return;
    const sel = JSON.parse(JSON.stringify(this.data.pkSel));
    const m = sel[gkey] || {};
    const total = m.pkTotal || 0;
    if (total >= g.need) { wx.showToast({ title: '该组已选满 ' + g.need + ' 份', icon: 'none' }); return; }
    m[name] = (m[name] || 0) + 1;
    m.pkTotal = (m.pkTotal || 0) + 1;
    sel[gkey] = m;
    this.setData({ pkSel: sel });
    this.syncPkCount();
  },
  pkSub(e) {
    const gkey = e.currentTarget.dataset.gkey;
    const name = e.currentTarget.dataset.name;
    const sel = JSON.parse(JSON.stringify(this.data.pkSel));
    const m = sel[gkey] || {};
    if (!m[name]) return;
    m[name] -= 1;
    m.pkTotal = Math.max(0, (m.pkTotal || 0) - 1);
    if (m[name] <= 0) delete m[name];
    sel[gkey] = m;
    this.setData({ pkSel: sel });
    this.syncPkCount();
  },
  syncPkCount() {
    const groups = this.data.pkGroups || [], sel = this.data.pkSel || {};
    let done = 0, need = 0;
    groups.forEach(g => {
      need += g.need;
      if (g.fixed) { done += 1; return; }
      done += Math.min((sel[g.key] && sel[g.key].pkTotal) || 0, g.need);
    });
    this.setData({ pkDone: done, pkNeed: need, pkReady: done >= need && need > 0 });
  },
  confirmPack() {
    const p = this.data.packSheet;
    if (!p || p.soldout) { wx.showToast({ title: '该套餐已售罄', icon: 'none' }); return; }
    if (!this.data.pkReady) { wx.showToast({ title: '还差 ' + (this.data.pkNeed - this.data.pkDone) + ' 份未选', icon: 'none' }); return; }
    const sel = this.data.pkSel, groups = this.data.pkGroups;
    const parts = [];
    groups.forEach(g => {
      if (g.fixed) { parts.push(g.fixedName); return; }
      const m = sel[g.key] || {};
      const names = Object.keys(m).filter(n => n !== 'pkTotal' && m[n] > 0).map(n => m[n] > 1 ? n + '×' + m[n] : n);
      if (names.length) parts.push(g.title.replace('选择', '') + ': ' + names.join('+'));
    });
    getApp().globalData.cart.push({
      key: 'pk_' + p.id + '_' + Date.now(),
      cat: '套餐', name: p.name, price: p.price, qty: 1, zone: 0,
      spec: parts.join(' · ').slice(0, 60)
    });
    this.setData({ showPack: false });
    this.syncCart();
    this.renderMenu(getApp().globalData.menu);
    wx.showToast({ title: '套餐已加入购物车', icon: 'none' });
  },

  /* 锅底 → 主食弹层 */
  openStaple(e) {
    const id = e.currentTarget.dataset.id;
    const g = this.data.guodiList.find(x => x.id === id);
    if (!g) return;
    if (g.soldout) { wx.showToast({ title: g.name + '已售罄', icon: 'none' }); return; }
    const stSheet = Object.assign({}, g, { priceText: util.fmt(g.price), img: g.img || util.dishImg(g.name) });
    this.setData({ stSheet, showStaple: true, stSel: 0, stQty: 1, stTotalText: util.fmt(g.price) });
  },
  /* 锅底加购按钮：按默认主食（第一项）直接加入购物车，不弹详情 */
  quickAdd(e) {
    const id = e.currentTarget.dataset.id;
    const g = this.data.guodiList.find(x => x.id === id);
    if (!g) return;
    if (g.soldout) { wx.showToast({ title: g.name + '已售罄', icon: 'none' }); return; }
    this.addToCart({ key: 'g_' + g.id + '_0', cat: '锅底', name: g.name, spec: '含主食·' + STAPLE_OPTS[0], price: g.price, qty: 1 });
    wx.showToast({ title: '已加入购物车', icon: 'none' });
  },
  pickStaple(e) { this.setData({ stSel: Number(e.currentTarget.dataset.i) }); },
  stQtyChange(e) {
    const stQty = Math.max(1, this.data.stQty + Number(e.currentTarget.dataset.d));
    this.setData({ stQty, stTotalText: util.fmt(this.data.stSheet.price * stQty) });
  },
  confirmStaple() {
    const g = this.data.stSheet;
    this.addToCart({ key: 'g_' + g.id + '_' + this.data.stSel, cat: '锅底', name: g.name, spec: '含主食·' + this.data.stOpts[this.data.stSel], price: g.price, qty: this.data.stQty });
    this.setData({ showStaple: false });
  },
  /* 配菜/饮料加减 */
  sideOp(e) {
    const { name, zone, d } = e.currentTarget.dataset;
    if (Number(d) > 0) {
      const g = this.data.zoneGroups.find(z => z.zone === Number(zone));
      const it = g && g.items.find(x => x.name === name);
      if (it && it.soldout) { wx.showToast({ title: name + '已售罄', icon: 'none' }); return; }
    }
    this.addToCart({ key: 's_' + name, cat: '配菜柜', name, spec: zone + '元区/份', price: Number(zone), zone: Number(zone), qty: Number(d) }, true);
  },
  drinkOp(e) {
    const { name, d } = e.currentTarget.dataset;
    if (Number(d) > 0) {
      const dk = this.data.drinkList.find(x => x.name === name);
      if (dk && dk.soldout) { wx.showToast({ title: name + '已售罄', icon: 'none' }); return; }
    }
    const dk = this.data.drinkList.find(x => x.name === name);
    this.addToCart({ key: 'd_' + name, cat: '饮料', name, spec: '', price: dk.price, qty: Number(d) }, true);
  },
  addToCart(item, delta) {
    const app = getApp();
    const cart = app.globalData.cart;
    const ex = cart.find(x => x.key === item.key);
    if (ex) {
      ex.qty += item.qty;
      if (ex.qty <= 0) cart.splice(cart.indexOf(ex), 1);
    } else if (item.qty > 0) {
      cart.push(item);
    }
    this.syncCart();
    this.renderMenu(app.globalData.menu);
  },
  cartOp(e) {
    const { key, d } = e.currentTarget.dataset;
    this.addToCart({ key, qty: Number(d) });
  },
  syncCart() {
    const cart = getApp().globalData.cart;
    const subtotal = util.moneyFloor(cart.reduce((s, i) => s + i.price * i.qty, 0));
    const count = cart.reduce((s, i) => s + i.qty, 0);
    const store = this.data.store || getApp().globalData.store || { minOrder: 20 };
    // 起送价仅外送生效（堂食/自提无起送限制）
    const needMin = (getApp().globalData.eatType || '堂食') === '外送';
    const cartView = cart.map(i => Object.assign({}, i, { lineTotal: util.fmt(i.price * i.qty) }));
    this.setData({
      cart: cartView, subtotal: util.fmt(subtotal), cartCount: count, subtotalRaw: subtotal,
      feeText: store.deliveryFee > 0 ? util.fmt(store.deliveryFee) : '免配送费',
      canPay: count > 0 && (!needMin || subtotal >= store.minOrder),
      payText: count === 0 ? '去结算' : ((!needMin || subtotal >= store.minOrder) ? '去结算' : fmtMin(store.minOrder))
    });
    function fmtMin(m) { return m.toFixed ? m.toFixed(2) + '元 起送' : m + '元 起送'; }
  },
  noop() {},
  toggleCart() { this.setData({ showCart: !this.data.showCart }); },
  closeSheet() { this.setData({ showCart: false, showStaple: false, showPack: false }); },
  addMore() {
    const c = this.data.curCat;
    if (this.data.cats.some(x => x.name === c) || c.indexOf('元区') > 0) this.switchCat(c);
    else this.switchCat('锅底');
  },
  goCheckout() {
    if (!this.data.canPay) return;
    // 锅底必选（套餐自带锅底，视为已选）：未选锅底无法结算
    const cart = getApp().globalData.cart;
    if (!cart.some(i => i.cat === '锅底' || i.cat === '套餐')) {
      wx.showModal({
        title: '锅底为必选', content: '请先选择一份锅底，再来结算哦～',
        confirmText: '去选锅底', success: r => { if (r.confirm) this.switchCat('锅底'); }
      });
      return;
    }
    wx.navigateTo({ url: '/pages/checkout/index' });
  }
});

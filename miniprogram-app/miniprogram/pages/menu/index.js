const api = require('../../utils/api');
const util = require('../../utils/util');
const pack = require('../../utils/pack');
const table = require('../../utils/table');
const STAPLE_OPTS = ['2 份米饭', '4 个馒头', '1 份米饭 + 2 个馒头'];

Page({
  data: {
    store: null, rules: null,
    cats: [], zones: [], curCat: '锅底',
    guodiList: [], zoneGroups: [], curZone: null, drinkList: [], extrasList: [], curExtra: null,
    packs: [], packSheet: null, showPack: false, pkGroups: [], pkSel: {}, pkDone: 0, pkNeed: 0, pkReady: false, pkHint: '', pkWarn: false,
    kw: '', searchResults: [],
    cart: [], subtotal: 0, cartCount: 0, canPay: false,
    stSheet: null, showStaple: false, showCart: false, stOpts: STAPLE_OPTS, stSel: 0, stQty: 1,
    tableNo: ''
  },
  onLoad() {
    const app = getApp();
    const menu = app.globalData.menu;
    if (menu) this.setup(menu);
    // 后台再拉一次最新菜单：商家新增主食/打包盒、改价后，顾客端不该等到小程序重启才看得到。
    // 先用缓存秒开，回包后再覆盖一次（购物车按 key 保留，不会丢已选商品）。
    api.call('menu.get').then(m => {
      if (!m || m.ok === false) return;
      app.globalData.menu = m;
      this.setup(m);
    }).catch(() => {});
  },
  onShow() {
    this.syncCart();
    this.syncTable();
    // 每次进入页面都按购物车重渲染份数角标（含"再来一单"回填的场景）
    const m = getApp().globalData.menu;
    if (m) this.renderMenu(m);
    if (getApp().globalData.entryCat) {
      this.switchCat(getApp().globalData.entryCat);
      getApp().globalData.entryCat = '';
    }
  },
  // 扫桌码进入后，点餐页顶部展示「堂食 · 桌 X」，并强制堂食（桌码只可能是堂食）
  syncTable() {
    const no = table.current() || (getApp().globalData.tableNo || '');
    if (no !== this.data.tableNo) this.setData({ tableNo: no });
    if (no) {
      getApp().globalData.tableNo = no;
      getApp().globalData.eatType = '堂食';
    }
  },
  // 换桌：扫错码/拼桌时手动修正（低版本基础库不支持可编辑弹窗，降级到结算页修改）
  changeTable() {
    if (!wx.canIUse('showModal.editable')) {
      wx.showToast({ title: '请到结算页填写桌号', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '切换桌号',
      editable: true,
      placeholderText: '如 A12',
      content: this.data.tableNo || '',
      success: r => {
        if (!r.confirm) return;
        const no = table.save(r.content, 'manual');
        if (!no) { wx.showToast({ title: '桌号不能为空', icon: 'none' }); return; }
        getApp().globalData.tableNo = no;
        getApp().globalData.tableSource = 'manual';
        getApp().globalData.eatType = '堂食';
        this.setData({ tableNo: no });
        wx.showToast({ title: '已切换到桌 ' + no, icon: 'none' });
      }
    });
  },
  setup(menu) {
    const zones = menu.zones || [];
    // 主食（米饭）/ 打包盒：锅底自带 2 人份主食，这里是额外加购的米饭和打包用的盒子
    const extraCats = [];
    (menu.extras || []).forEach(x => {
      const c = x.cat || '主食';
      if (c === '主食' || c === '打包盒') { if (extraCats.indexOf(c) < 0) extraCats.push(c); }
    });
    const cats = [
      { name: '优惠套餐', ico: '🎁', label: '优惠套餐' },
      { name: '锅底', ico: '🍲', label: '锅底·主食' },
      { name: '配菜柜', ico: '🥬', label: '配菜柜', subs: zones.map(z => z.zone) },
      { name: '饮料', ico: '🥤', label: '饮料' }
    ];
    // 只有后台真的配了「主食/打包盒」才显示分类，避免空分类占位置
    extraCats.forEach(c => cats.splice(c === '主食' ? 2 : cats.length, 0, { name: c, ico: c === '主食' ? '🍚' : '📦', label: c }));
    this.setData({ store: menu.store, rules: menu.rules, cats, zones, packs: (menu.packs || []).map(p => Object.assign({}, p, pack.quote(menu, p))) });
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
    // 主食 / 打包盒：按 id 定位（无 id 的老数据按名称兜底），单位「份 / 个」直接展示在价格后
    const extrasList = (menu.extras || []).filter(x => x.status !== 'off').map(x => {
      const id = x.id || x.name;
      return Object.assign({}, x, {
        id, priceText: util.fmt(x.price), unit: x.unit || (x.cat === '打包盒' ? '个' : '份'),
        qty: qtyOf('x_' + id), soldout: !!x.soldout
      });
    });
    this.setData({ guodiList, zoneGroups, drinkList, extrasList });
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
    (this.data.extrasList || []).forEach(x => {
      if (x.name.indexOf(kw) > -1) res.push({ type: 'extra', key: 'x_' + x.id, id: x.id, name: x.name, ico: x.ico || (x.cat === '打包盒' ? '📦' : '🍚'), catName: x.cat || '主食', priceText: x.priceText, unit: '/' + x.unit, soldout: x.soldout, qty: x.qty });
    });
    this.setData({ searchResults: res });
  },
  /* 搜索结果里的配菜/饮料加减：转发到对应分类处理器，购物车与角标自动同步 */
  srOp(e) {
    const { type, name, zone, id, d } = e.currentTarget.dataset;
    if (type === 'side') this.sideOp({ currentTarget: { dataset: { name, zone, d } } });
    else if (type === 'drink') this.drinkOp({ currentTarget: { dataset: { name, d } } });
    else if (type === 'extra') this.extraOp({ currentTarget: { dataset: { id, name, d } } });
  },
  switchCat(c) {
    const cur = this.data.cats.find(x => x.name === c) ? c : (String(c).indexOf('元') > -1 ? String(parseInt(c)) + '元区' : '锅底');
    this.setData({ curCat: cur });
    const zoneMatch = cur.match(/^(\d+)元区$/);
    // 仅价格分区显示 curZone 列表；切到其它分类必须清空，否则 10元区列表会残留在饮料等分类页面上
    const extraMatch = cur === '主食' || cur === '打包盒';
    this.setData({
      curZone: zoneMatch ? (this.data.zoneGroups.find(g => g.zone === parseInt(zoneMatch[1])) || null) : null,
      curExtra: extraMatch ? { name: cur, items: (this.data.extrasList || []).filter(x => (x.cat || '主食') === cur) } : null
    });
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
    const ready = done >= need && need > 0;
    // 选齐后给出「这一套单点多少钱」，套餐和单点哪个划算一目了然
    const sheet = this.data.packSheet || {};
    const h = ready ? pack.selHint(getApp().globalData.menu || {}, sheet.price, groups, sel) : { text: '', warn: false };
    this.setData({ pkDone: done, pkNeed: need, pkReady: ready, pkHint: h.text, pkWarn: h.warn });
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
  /* 主食（米饭）/ 打包盒加减：价格与单位都按后台配置，购物车里显示「2.00元/份」 */
  extraOp(e) {
    const { id, name, d } = e.currentTarget.dataset;
    const it = (this.data.extrasList || []).find(x => x.id === id || x.name === name);
    if (!it) return;
    if (Number(d) > 0 && it.soldout) { wx.showToast({ title: it.name + '已售罄', icon: 'none' }); return; }
    const unit = it.unit || (it.cat === '打包盒' ? '个' : '份');
    this.addToCart({ key: 'x_' + it.id, cat: it.cat || '主食', name: it.name, spec: util.fmt(it.price) + '/' + unit, price: it.price, zone: 0, qty: Number(d) }, true);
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
    const eatType = getApp().globalData.eatType || '堂食';
    // 起送价仅外送生效（堂食/自提无起送限制）
    const needMin = eatType === '外送';
    const cartView = cart.map(i => Object.assign({}, i, { lineTotal: util.fmt(i.price * i.qty) }));
    this.setData({
      cart: cartView, subtotal: util.fmt(subtotal), cartCount: count, subtotalRaw: subtotal,
      // 费用说明跟着就餐方式走：自提只有打包费，外送是配送费 + 打包费，堂食不显示
      // 打包费按「每锅 1 个大盒 + 每份米饭 1 个米饭盒」算，与结算页/云端同口径
      feeTip: util.feeTipOf(store, eatType, cart, (getApp().globalData.menu || {}).packs || []),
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

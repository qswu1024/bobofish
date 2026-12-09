const api = require('../../utils/api');
const util = require('../../utils/util');
const pack = require('../../utils/pack');
const config = require('../../config/index.js');

// 轮播图点击跳转：商家在「营销 → 首页轮播图」里给每张图指定 link，
// 老数据没有 link 时按位置兜底 —— 第 1 张优惠券、第 2 张充值、第 3 张外卖点餐
const BN_DEFAULT_LINKS = ['coupons', 'recharge', 'menu'];
const BN_GO = {
  coupons: { type: 'nav', url: '/pages/coupons/index' },
  recharge: { type: 'nav', url: '/pages/recharge/index' },
  member: { type: 'nav', url: '/pages/member/index' },
  points: { type: 'nav', url: '/pages/points/index' },
  menu: { type: 'tab', url: '/pages/menu/index', eatType: '外送' }
};

Page({
  data: {
    store: null, rules: null, banners: [], notices: [], packs: { act: [], hot: [] },
    user: null, eatType: '堂食', bnCur: 0,
    packSheet: null, showPack: false, showNotice: false,
    pkGroups: [], pkSel: {}, pkDone: 0, pkNeed: 0, pkReady: false, pkHint: '', pkWarn: false,
    showWelcome: false, nick: '', showPrivacy: false
  },
  onLoad(options) {
    // 邀请绑定：好友分享卡片（?inviter=）或扫邀请小程序码（scene=i=邀请码）进入，
    // 两条链路都落到这里；每次启动只尝试一次，绑定失败也不再骚扰
    const inviter = this.inviterOf(options);
    if (inviter && !wx.getStorageSync('inviterBound')) {
      api.call('invite.bind', { code: inviter }).then(() => wx.setStorageSync('inviterBound', true)).catch(() => {});
    }
    this.init();
  },
  inviterOf(options) {
    if (!options) return '';
    if (options.inviter) return String(options.inviter);
    // 小程序码 scene 只能是短串：云端用 i=BB1234，这里兼容被 URL 编码过的写法
    let scene = '';
    try { scene = decodeURIComponent(options.scene || ''); } catch (e) { scene = String(options.scene || ''); }
    const m = scene.match(/(?:^|&)i=([A-Za-z0-9]+)/);
    return m ? m[1] : '';
  },
  onShow() {
    this.setData({ cartCount: util.cartCount() });
    if (!this.data.store) return; // 首屏由 onLoad → init 负责，避免重复请求
    this.refreshUser();
    this.refreshMenu();
  },
  /* 首页是 tabBar 页，从商家后台改完轮播图/套餐返回时不会重新 onLoad，
     只走 onShow —— 这里先把全局缓存铺一遍（同设备内即时生效），
     再按 60 秒节流补一次网络请求（换设备/换账号/长时间挂后台也能跟上） */
  refreshMenu() {
    const g = getApp().globalData;
    if (g.menu) this.applyMenu(g.menu);
    if (Date.now() - (this._menuAt || 0) < 60000) return;
    this._menuAt = Date.now();
    api.call('menu.get').then(m => {
      if (!m || !m.store) return;
      getApp().globalData.menu = m;
      getApp().globalData.store = m.store;
      this.applyMenu(m);
    }).catch(() => {});
  },
  /* 把 menu 铺到页面：门店 / 规则 / 轮播 / 公告 / 套餐。onLoad 与 onShow 共用同一套渲染，
     避免两处各写一遍导致「后台改了这边不跟着变」 */
  applyMenu(menu) {
    const app = getApp();
    const packs = (menu.packs || []).map(p => Object.assign({}, p, pack.quote(menu, p)));
    // 轮播图：商家设了「不显示」的直接过滤；没配跳转的按位置兜底
    const banners = (menu.banners || [])
      .filter(b => b && b.on !== false)
      .map((b, i) => Object.assign({}, b, { to: b.link || BN_DEFAULT_LINKS[i] || 'menu' }));
    // 张数变少时把轮播游标收回，否则小圆点会停在不存在的下标上
    const cur = this.data.bnCur >= banners.length ? 0 : this.data.bnCur;
    this.setData({
      store: menu.store, rules: menu.rules, banners: banners, notices: menu.notices || [],
      eatType: app.globalData.eatType || this.data.eatType,
      bnCur: cur,
      feeText: menu.store.deliveryFee > 0 ? '配送费 ' + util.fmt(menu.store.deliveryFee) : '免配送费',
      packs: { act: packs, hot: [] }
    });
  },
  /* 下拉刷新：商家自己看效果最直接的兜底手段（不用杀小程序） */
  onPullDownRefresh() {
    this._menuAt = Date.now();
    Promise.all([api.call('menu.get'), api.call('user.get')]).then(([menu, u]) => {
      const app = getApp();
      app.globalData.menu = menu;
      app.globalData.store = menu.store;
      app.globalData.user = u.user;
      this.applyMenu(menu);
      this.setData({ user: u.user, couponCount: util.couponCount(u.user) });
      wx.stopPullDownRefresh();
      wx.showToast({ title: '已刷新', icon: 'none' });
    }).catch(() => wx.stopPullDownRefresh());
  },
  goCart: util.goCart,
  init() {
    wx.showLoading({ title: '加载中' });
    Promise.all([api.call('menu.get'), api.call('user.get')]).then(([menu, u]) => {
      wx.hideLoading();
      const app = getApp();
      app.globalData.store = menu.store;
      app.globalData.menu = menu;
      app.globalData.user = u.user;
      this._menuAt = Date.now();
      this.applyMenu(menu);
      this.setData({ user: u.user, couponCount: util.couponCount(u.user) });
      this.afterLoad(u.user);
    }).catch(() => wx.hideLoading());
  },
  /* 首次打开：先隐私政策同意，再授权弹层 */
  afterLoad(u) {
    if (!wx.getStorageSync('privacyAgreed')) { this.setData({ showPrivacy: true }); this.hideBar(); return; }
    this.maybeWelcome(u);
  },
  // 弹层展示期间隐藏原生 tabBar，避免遮挡弹层内容
  hideBar() { try { wx.hideTabBar({ fail: () => {} }); } catch (e) {} },
  showBar() { try { wx.showTabBar({ fail: () => {} }); } catch (e) {} },
  goPrivacy() { wx.navigateTo({ url: '/pages/privacy/index' }); },
  agreePrivacy() {
    wx.setStorageSync('privacyAgreed', true);
    this.setData({ showPrivacy: false });
    this.maybeWelcome(this.data.user);
  },
  disagreePrivacy() {
    // 不同意仅本次浏览：不写入同意标记，下次打开仍会提示
    this.setData({ showPrivacy: false });
    this.showBar();
  },
  /* 首次打开：手机号/昵称授权（未绑定且未跳过时弹一次） */
  maybeWelcome(u) {
    if (u && u.phone) { this.showBar(); return; } // 已有手机号不再弹
    if (wx.getStorageSync('welcomeSkip')) { this.showBar(); return; }
    this.hideBar();
    this.setData({ showWelcome: true });
  },
  onNick(e) { this.setData({ nick: (e.detail.value || '').trim() }); },
  onGetPhone(e) {
    const nick = this.data.nick;
    if (!config.MOCK) {
      const cid = e.detail && e.detail.cloudID;
      if (!cid) { wx.showToast({ title: '未授权手机号或获取失败', icon: 'none' }); return; }
      api.call('user.bindPhone', { cloudID: cid, nick }).then(r => {
        if (r && r.ok === false) { wx.showToast({ title: r.msg || '绑定失败', icon: 'none' }); return; }
        this.applyBound(r && r.user);
      }).catch(() => wx.showToast({ title: '网络异常，请重试', icon: 'none' }));
    } else {
      // 演示模式：模拟授权手机号
      api.call('user.bindPhone', { phone: '13800138000', nick }).then(r => this.applyBound(r && r.user));
    }
  },
  applyBound(u) {
    if (u) { getApp().globalData.user = u; this.setData({ user: u, couponCount: util.couponCount(u) }); }
    this.setData({ showWelcome: false });
    wx.setStorageSync('welcomeSkip', true);
    this.showBar();
    wx.showToast({ title: '欢迎加入辣想想啵啵鱼！', icon: 'success' });
  },
  skipWelcome() {
    wx.setStorageSync('welcomeSkip', true);
    this.setData({ showWelcome: false });
    this.showBar();
  },
  refreshUser() {
    api.call('user.get').then(r => this.setData({ user: r.user, couponCount: util.couponCount(r.user) }));
  },
  onBannerChange(e) { this.setData({ bnCur: e.detail.current }); },
  /* 点轮播图：按商家配置的跳转目标走（优惠券 / 充值 / 外卖点餐 / 会员 / 积分） */
  onBannerTap(e) {
    const to = e.currentTarget.dataset.to || 'menu';
    const g = BN_GO[to] || BN_GO.menu;
    if (g.type === 'tab') {
      // 外卖点餐：先切到「外送」再进点餐页，结算时的取餐方式不用再改
      if (g.eatType) {
        getApp().globalData.eatType = g.eatType;
        this.setData({ eatType: g.eatType });
      }
      wx.switchTab({ url: g.url });
      return;
    }
    wx.navigateTo({ url: g.url });
  },
  openNotices() { this.setData({ showNotice: true }); },
  pickEat(e) {
    const t = e.currentTarget.dataset.type;
    const app = getApp();
    app.globalData.eatType = t;
    this.setData({ eatType: t });
    wx.showToast({ title: t + ' · 请选购锅底和配菜', icon: 'none' });
    wx.switchTab({ url: '/pages/menu/index' });
  },
  openPack(e) {
    const id = e.currentTarget.dataset.id;
    const p = (this.data.packs.act || []).find(x => x.id === id || x._id === id);
    if (!p) return;
    const r = pack.build(getApp().globalData.menu || {}, p);
    this.setData({ packSheet: r.packSheet, pkGroups: r.groups, pkSel: r.sel, showPack: true });
    this.syncPkCount();
  },
  /* 套餐自选：加一份（同一菜可多份，每组限 need 份） */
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
  /* 套餐自选：减一份 */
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
  /* 套餐加入购物车：整单按套餐价结算，所选锅底/配菜/饮料不再单独计费 */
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
    const item = {
      key: 'pk_' + p.id + '_' + Date.now(),
      cat: '套餐', name: p.name, price: p.price, qty: 1, zone: 0,
      spec: parts.join(' · ').slice(0, 60)
    };
    getApp().globalData.cart.push(item);
    this.setData({ showPack: false });
    // 跳转到点餐页，底部飘浮购物车条即可见（不再弹出抽屉）
    wx.switchTab({ url: '/pages/menu/index' });
  },
  closeSheet() { this.setData({ showPack: false, showNotice: false }); },
  goMember() { wx.navigateTo({ url: '/pages/member/index' }); },
  goCoupons() { wx.navigateTo({ url: '/pages/coupons/index' }); },
  goRecharge() { wx.navigateTo({ url: '/pages/recharge/index' }); },
  goPoints() { wx.navigateTo({ url: '/pages/points/index' }); },
  goMenu(e) {
    const cat = e.currentTarget.dataset.cat || '锅底';
    const app = getApp();
    app.globalData.entryCat = cat;
    wx.switchTab({ url: '/pages/menu/index' });
  },
  noop() {}
});

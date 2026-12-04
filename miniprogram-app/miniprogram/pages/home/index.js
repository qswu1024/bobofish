const api = require('../../utils/api');
const util = require('../../utils/util');
const pack = require('../../utils/pack');
const config = require('../../config/index.js');

Page({
  data: {
    store: null, rules: null, banners: [], notices: [], packs: { act: [], hot: [] },
    user: null, eatType: '堂食', bnCur: 0,
    packSheet: null, showPack: false, showNotice: false,
    pkGroups: [], pkSel: {}, pkDone: 0, pkNeed: 0, pkReady: false, pkHint: '', pkWarn: false,
    showWelcome: false, nick: '', showPrivacy: false
  },
  onLoad(options) {
    // 邀请绑定：通过好友分享链接进入时，绑定邀请关系（每次启动只尝试一次）
    if (options && options.inviter && !wx.getStorageSync('inviterBound')) {
      api.call('invite.bind', { code: options.inviter }).then(() => wx.setStorageSync('inviterBound', true)).catch(() => {});
    }
    this.init();
  },
  onShow() {
    this.setData({ cartCount: util.cartCount() });
    if (this.data.store) this.refreshUser();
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
      const packs = (menu.packs || []).map(p => Object.assign({}, p, pack.quote(menu, p)));
      this.setData({
        store: menu.store, rules: menu.rules, banners: menu.banners || [], notices: menu.notices || [],
        user: u.user, couponCount: util.couponCount(u.user), eatType: app.globalData.eatType,
        feeText: menu.store.deliveryFee > 0 ? '配送费 ' + util.fmt(menu.store.deliveryFee) : '免配送费',
        packs: { act: packs, hot: [] }
      });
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

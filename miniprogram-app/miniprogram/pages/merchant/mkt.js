// 商家营销：充值活动配置 + 活动套餐管理（增/改/删全字段）+ 首页轮播图
const api = require('../../utils/api');
const util = require('../../utils/util');
const pack = require('../../utils/pack');
const pwd = require('../../utils/pwd');
const nav = require('./nav');

// 轮播图点击后的去向（与小程序首页 BN_GO、云函数 menu.saveBanners 的白名单一致）
const LINK_OPTS = [
  { k: 'coupons', t: '优惠券' },
  { k: 'recharge', t: '充值' },
  { k: 'menu', t: '外卖点餐' },
  { k: 'member', t: '会员中心' },
  { k: 'points', t: '我的积分' }
];
const LINK_DEFAULT = ['coupons', 'recharge', 'menu'];
const linkText = k => (LINK_OPTS.find(o => o.k === k) || LINK_OPTS[2]).t;

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/mkt',
    rcOn: true, tiers: [],
    packs: [], psheet: null, pshow: false,
    banners: [], bsheet: null, bshow: false, bidx: -1, linkOpts: LINK_OPTS
  }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/mkt' });
    this.load();
  },
  load() {
    api.call('menu.get').then(m => {
      getApp().globalData.menu = m;
      this.menu = m;
      const r = m.rules || {};
      this.setData({ rcOn: !!r.rcOn, tiers: (r.rcTiers || []).map(t => Object.assign({}, t)) });
      // 单点价以顾客端同一口径（pack.quote 按当前菜价算）展示，避免后台原价与顾客端不一致
      this.setData({ packs: (m.packs || []).map(p => Object.assign({}, p, { priceText: util.fmt(p.price), origText: util.fmt(pack.quote(m, p).orig || p.orig) })) });
      this.loadBanners(m.banners || []);
    });
  },
  // 老数据可能没有 link / on 字段：按位置补默认跳转，后台显示与顾客端点击结果一致
  loadBanners(list) {
    const bs = list.slice()
      .sort((a, b) => (a.sort || 0) - (b.sort || 0))
      .map((b, i) => Object.assign({}, b, {
        link: b.link || LINK_DEFAULT[i] || 'menu',
        on: b.on !== false,
        linkText: linkText(b.link || LINK_DEFAULT[i] || 'menu')
      }));
    this.setData({ banners: bs });
  },
  /* ---- 充值活动 ---- */
  togRc() { this.setData({ rcOn: !this.data.rcOn }, () => this.saveRc()); },
  tierF(e) {
    const { i, k } = e.currentTarget.dataset;
    const tiers = this.data.tiers.slice();
    tiers[i] = Object.assign({}, tiers[i], { [k]: Number(e.detail.value) || 0 });
    this.setData({ tiers });
  },
  saveRc() {
    // 营销设置保存前要过设置密码（防误操作把档位改错）
    pwd.confirm(this, { title: '保存充值活动', desc: '营销设置需输入设置密码确认' }).then(p => {
      if (!p) return;
      api.call('settings.save', {
        rules: { rcOn: this.data.rcOn, rcTiers: this.data.tiers },
        pwdToken: p.token
      }).then(r => {
        if (r && r.ok === false) { if (r.pwdRequired) pwd.reset(); wx.showToast({ title: r.msg || '保存失败', icon: 'none' }); return; }
        wx.showToast({ title: '充值活动已保存', icon: 'success' });
      });
    });
  },

  /* ---- 套餐管理 ---- */
  pAdd() {
    this.setData({ pshow: true, psheet: {
      _id: '', id: '', name: '', tag: '', price: '', orig: '', desc: '',
      detailText: '', pot: 1, drinks: 0, sidesText: '', saveManual: '', soldout: false, img: '', calcText: ''
    } });
  },
  editPack(e) {
    const i = e.currentTarget.dataset.i;
    const p = this.data.packs[i];
    const c = p.calc || { pot: 0, sides: [], drinks: 0 };
    this.setData({ pshow: true, psheet: {
      _id: p._id || '', id: p.id || '',
      name: p.name, tag: p.tag || '', price: p.price, orig: p.orig, desc: p.desc || '',
      detailText: (p.detail || []).join('\n'),
      pot: c.pot || 0, drinks: c.drinks || 0,
      sidesText: (c.sides || []).map(x => x[0] + ':' + x[1]).join(','),
      saveManual: (typeof p.saveManual === 'number') ? p.saveManual : '',
      soldout: !!p.soldout,
      img: p.img || '', calcText: ''
    } });
    this.pRecalc();
  },
  /* 上传套餐图：选图 → 传云存储 → 把 cloud:// 文件 ID 写进 img 字段
     也可不传图，直接在输入框填包内路径（如 /images/base/p2-danren.png） */
  pickImg() {
    util.pickAndUpload().then(fileID => {
      const psheet = Object.assign({}, this.data.psheet, { img: fileID });
      this.setData({ psheet });
      wx.showToast({ title: '图片已上传', icon: 'success' });
    }).catch(() => {});
  },
  clearImg() {
    const psheet = Object.assign({}, this.data.psheet);
    psheet.img = '';
    this.setData({ psheet });
  },
  pClose() { this.setData({ pshow: false }); },
  pF(e) {
    const k = e.currentTarget.dataset.k;
    const psheet = Object.assign({}, this.data.psheet);
    psheet[k] = e.detail.value;
    this.setData({ psheet }, () => this.pRecalc());
  },
  /* 顾客端呈现预览：与 utils/pack.quote 同一口径（单点价按当前菜价实时算，省额 = 单点价 - 套餐价） */
  pRecalc() {
    const s = this.data.psheet;
    if (!s) return;
    const sides = String(s.sidesText || '')
      .split(/[,，]/).map(x => x.split(/[:：]/)).filter(a => a.length === 2 && Number(a[0]) > 0)
      .map(a => [Number(a[0]), Math.max(1, Number(a[1]) || 1)]);
    const sm = Number(s.saveManual);
    const temp = {
      price: Number(s.price) || 0, orig: Number(s.orig) || 0,
      saveManual: sm > 0 ? sm : undefined,
      calc: { pot: Number(s.pot) || 0, sides, drinks: Number(s.drinks) || 0 }
    };
    const q = pack.quote(this.menu || getApp().globalData.menu || {}, temp);
    const text = q.save > 0
      ? '顾客端：单点 ' + util.fmt(q.orig) + ' → 套餐价 ' + util.fmt(q.price) + '，省 ' + util.fmt(q.save)
      : '顾客端：单点价不高于套餐价时不展示原价与省额，建议下调套餐价或调整配置';
    this.setData({ 'psheet.calcText': text });
  },
  togPSold() {
    const psheet = Object.assign({}, this.data.psheet);
    psheet.soldout = !psheet.soldout;
    this.setData({ psheet });
  },
  pMove(e) {
    const i = e.currentTarget.dataset.i, d = Number(e.currentTarget.dataset.d);
    const before = this.data.packs.slice(); // 密码取消了要能还原
    const packs = this.data.packs.slice();
    const j = i + d;
    if (j < 0 || j >= packs.length) return;
    const t = packs[i]; packs[i] = packs[j]; packs[j] = t;
    this.setData({ packs });
    pwd.confirm(this, { title: '保存套餐顺序', desc: '营销设置需输入设置密码确认' }).then(p => {
      if (!p) { this.setData({ packs: before }); return; }
      api.call('menu.sortPacks', {
        order: packs.map(x => x._id || x.id), pwdToken: p.token
      }).then(r => {
        if (r && r.ok === false) { if (r.pwdRequired) pwd.reset(); this.setData({ packs: before }); wx.showToast({ title: r.msg || '排序失败', icon: 'none' }); return; }
        wx.showToast({ title: '排序已保存', icon: 'success' });
      });
    });
  },
  pDel(e) {
    const i = e.currentTarget.dataset.i;
    const p = this.data.packs[i];
    wx.showModal({
      title: '删除套餐',
      content: '确定删除「' + p.name + '」？删除后顾客端立即不可见。',
      confirmColor: '#e23a2e',
      success: r => {
        if (!r.confirm) return;
        pwd.confirm(this, { title: '删除套餐', desc: '营销设置需输入设置密码确认' }).then(p2 => {
          if (!p2) return;
          api.call('menu.deleteDish', { kind: 'packs', id: p._id || p.id, pwdToken: p2.token }).then(res => {
            if (res && res.ok === false) { if (res.pwdRequired) pwd.reset(); wx.showToast({ title: res.msg || '删除失败', icon: 'none' }); return; }
            wx.showToast({ title: '已删除', icon: 'success' });
            this.load();
          });
        });
      }
    });
  },
  pSave() {
    const s = this.data.psheet;
    if (!s.name) { wx.showToast({ title: '请填写套餐名称', icon: 'none' }); return; }
    const price = Number(s.price);
    if (!(price > 0)) { wx.showToast({ title: '请填写有效折扣价', icon: 'none' }); return; }
    // 配菜区份数：文本 "2:2,10:3" → [[2,2],[10,3]]
    const sides = String(s.sidesText || '')
      .split(/[,，]/).map(x => x.split(/[:：]/)).filter(a => a.length === 2 && Number(a[0]) > 0)
      .map(a => [Number(a[0]), Math.max(1, Number(a[1]) || 1)]);
    const item = {
      name: s.name, tag: String(s.tag || '').trim(), desc: s.desc || '',
      price: Math.floor(price * 100) / 100,
      orig: Number(s.orig) || 0,
      detail: String(s.detailText || '').split('\n').map(x => x.trim()).filter(Boolean),
      calc: { pot: Number(s.pot) || 0, sides, drinks: Number(s.drinks) || 0 },
      soldout: !!s.soldout,
      img: String(s.img || '').trim() // 包内路径或云存储 cloud:// 文件 ID，留空则顾客端不显示图片
    };
    const sm = Number(s.saveManual);
    if (sm > 0) item.saveManual = Math.floor(sm * 100) / 100; // 手动省额优先，留空则系统自动计算
    if (s._id) item._id = s._id;
    else if (s.id) item.id = s.id;
    pwd.confirm(this, { title: s._id || s.id ? '保存套餐修改' : '新增套餐', desc: '营销设置需输入设置密码确认' }).then(p => {
      if (!p) return;
      api.call('menu.saveDish', { kind: 'packs', item, pwdToken: p.token }).then(r => {
        if (r && r.ok === false) { if (r.pwdRequired) pwd.reset(); wx.showToast({ title: r.msg || '保存失败', icon: 'none' }); return; }
        wx.showToast({ title: '套餐已保存', icon: 'success' });
        this.setData({ pshow: false });
        this.load();
      });
    });
  },

  /* ---- 首页轮播图（顾客端首页顶部大图） ---- */
  bAdd() {
    if (this.data.banners.length >= 5) { wx.showToast({ title: '最多 5 张轮播图', icon: 'none' }); return; }
    const i = this.data.banners.length;
    this.setData({ bidx: -1, bshow: true, bsheet: { cap: '', sub: '', img: '', link: LINK_DEFAULT[i] || 'menu', on: true } });
  },
  bEdit(e) {
    const i = e.currentTarget.dataset.i;
    const b = this.data.banners[i];
    this.setData({ bidx: i, bshow: true, bsheet: { cap: b.cap || '', sub: b.sub || '', img: b.img || '', link: b.link || 'menu', on: b.on !== false } });
  },
  bClose() { this.setData({ bshow: false }); },
  bF(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ bsheet: Object.assign({}, this.data.bsheet, { [k]: e.detail.value }) });
  },
  bLink(e) {
    this.setData({ bsheet: Object.assign({}, this.data.bsheet, { link: e.currentTarget.dataset.k }) });
  },
  bTog() {
    const s = this.data.bsheet;
    this.setData({ bsheet: Object.assign({}, s, { on: !s.on }) });
  },
  bImg() {
    util.pickAndUpload().then(fileID => {
      this.setData({ bsheet: Object.assign({}, this.data.bsheet, { img: fileID }) });
      wx.showToast({ title: '图片已上传', icon: 'success' });
    }).catch(() => {});
  },
  bClearImg() {
    this.setData({ bsheet: Object.assign({}, this.data.bsheet, { img: '' }) });
  },
  bSave() {
    const s = this.data.bsheet;
    if (!s) return;
    if (!s.img) { wx.showToast({ title: '请先上传轮播图片', icon: 'none' }); return; }
    const item = {
      cap: String(s.cap || '').trim(), sub: String(s.sub || '').trim(),
      img: String(s.img || '').trim(), link: s.link || 'menu', on: s.on !== false
    };
    const list = this.data.banners.map(b => ({ cap: b.cap || '', sub: b.sub || '', img: b.img || '', link: b.link || 'menu', on: b.on !== false }));
    if (this.data.bidx >= 0) list[this.data.bidx] = item;
    else list.push(item);
    this.saveBanners(list, true);
  },
  bMove(e) {
    const i = e.currentTarget.dataset.i, d = Number(e.currentTarget.dataset.d);
    const list = this.data.banners.slice();
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const t = list[i]; list[i] = list[j]; list[j] = t;
    this.saveBanners(list.map(b => ({ cap: b.cap || '', sub: b.sub || '', img: b.img || '', link: b.link || 'menu', on: b.on !== false })), false);
  },
  bDel(e) {
    const i = e.currentTarget.dataset.i;
    const b = this.data.banners[i];
    wx.showModal({
      title: '删除轮播图',
      content: '确定删除「' + (b.cap || '第' + (i + 1) + '张') + '」？删除后顾客端首页立即不再展示。',
      confirmColor: '#e23a2e',
      success: r => {
        if (!r.confirm) return;
        const list = this.data.banners.filter((x, idx) => idx !== i)
          .map(x => ({ cap: x.cap || '', sub: x.sub || '', img: x.img || '', link: x.link || 'menu', on: x.on !== false }));
        this.saveBanners(list, false);
      }
    });
  },
  /* 整组保存：轮播图的顺序 = 顾客端展示顺序，所以一律按当前列表全量提交 */
  saveBanners(list, closeSheet) {
    pwd.confirm(this, { title: '保存首页轮播图', desc: '营销设置需输入设置密码确认' }).then(p => {
      if (!p) return;
      api.call('menu.saveBanners', { items: list, pwdToken: p.token }).then(r => {
        if (r && r.ok === false) {
          if (r.pwdRequired) pwd.reset();
          wx.showToast({ title: r.msg || '保存失败', icon: 'none', duration: 3000 });
          return;
        }
        if (closeSheet) this.setData({ bshow: false });
        wx.showToast({ title: '轮播图已保存', icon: 'success' });
        this.load();
      }).catch(() => wx.showToast({ title: '保存失败：请先重新部署云函数 api', icon: 'none', duration: 3000 }));
    });
  }
}));

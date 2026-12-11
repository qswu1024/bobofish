// 确认订单页：就餐方式 / 商品清单可加减 / 会员优惠 / 积分抵扣 / 提交
const api = require('../../utils/api');
const util = require('../../utils/util');
const pay = require('../../utils/pay');
const table = require('../../utils/table');
const holidays = require('../../utils/holidays');

// 门店位置与配送范围（如实际坐标有偏差可在此微调）
const STORE = { lat: 29.3565, lng: 105.9275, addr: '重庆市永川区中山路街道昌州大道东段789号', radius: 3000 };
function distM(la1, lo1, la2, lo2) {
  const rad = x => x * Math.PI / 180;
  const dLa = rad(la2 - la1), dLo = rad(lo2 - lo1);
  const a = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 打包费的明细文案（结算页展示「大盒 2 个 × 2.00元 · 米饭盒 2 个 × 1.00元」）
function packBoxSub(store, boxes) {
  const big = util.packUnitOf(store, 'big'), rice = util.packUnitOf(store, 'rice');
  const parts = [];
  if (boxes.pot > 0 && big > 0) parts.push('大盒 ' + boxes.pot + ' 个 × ' + util.fmt(big));
  if (boxes.rice > 0 && rice > 0) parts.push('米饭盒 ' + boxes.rice + ' 个 × ' + util.fmt(rice));
  return parts.join(' · ');
}

Page({
  data: {
    types: ['堂食', '自提', '外送'],
    eatType: '堂食',
    tableNo: '', tableScanned: false, contact: '', cname: '', remark: '',
    addr: '', addrDetail: '', addrLat: 0, addrLng: 0, addrDistText: '',
    items: [], count: 0,
    subtotal: 0, subtotalText: '',
    member: false, memberOff: 0, memberOffText: '', memberLabel: '',
    couponSel: '', couponRows: [], couponOff: 0, couponOffText: '', couponTip: '',
    points: 0, maxDeduct: 0, usePoints: false, deduct: 0, deductText: '',
    fee: 0, feeText: '', packFee: 0, packFeeText: '', packFeeSub: '', payTotal: 0, totalText: '',
    earnText: '', submitting: false,
    showPay: false, payNo: '', payTotalText: '',
    balance: 0, balanceText: '', payMethods: [], payMethod: '', paying: false
  },
  onLoad() {
    const app = getApp();
    const menu = app.globalData.menu || null;
    // 规则/门店缺失（缓存清理后直接打开结算页）时先用默认值，再拉菜单校正：
    // 之前这里用 `|| {}` 兜底，discount/pointsPerYuan 全undefined，页面算出来的价和云端实收对不上
    this.rules = util.normRules(menu && menu.rules);
    // 打包盒单价不兜底 0：缺字段时由 util.packFeeOf 按默认 2/1 算，和云端口径一致
    this.store = (menu && menu.store) || { deliveryFee: 0, minOrder: 20 };
    if (!menu) this.reloadMenu();
    // 扫桌码进入：桌号自动带入并锁定为堂食（顾客只需选菜付款）
    const tNo = table.current() || app.globalData.tableNo || '';
    if (tNo) {
      app.globalData.tableNo = tNo;
      app.globalData.eatType = '堂食';
    }
    // 继承首页选择的就餐方式（外送/自提/堂食）；有桌号时一律堂食
    const et = tNo ? '堂食' : (app.globalData.eatType || '堂食');
    this.setData({
      eatType: et, tableNo: tNo, tableScanned: !!tNo && table.source() === 'scan',
      memberLabel: this.memberLabel()
    });
    this.addrList = []; // 地址簿（外送默认带出最近使用）
    api.call('addr.list').then(r => {
      this.addrList = (r && r.list) || [];
      if (et === '外送' && !this.data.addr) this.fillLastAddr();
    }).catch(() => {});
    const user = app.globalData.user;
    if (user) {
      this.setData({ member: util.isMemberValid(user), points: user.points || 0 });
      this.fillDefaultContact(user);
      this.couponList = user.couponList || [];
      this.compute();
    }
    else api.call('user.get').then(r => {
      const u = (r && r.user) || {};
      app.globalData.user = u;
      this.setData({ member: util.isMemberValid(u), points: u.points || 0 });
      this.fillDefaultContact(u);
      this.couponList = u.couponList || [];
      this.compute();
    });
  },
  // 会员优惠行文案跟着商家配置走（写死「88折·最高减5」时，改配置就会和实际扣款不符）
  memberLabel() {
    const r = this.rules || {};
    return '会员优惠（' + r.discount + ' 折 · 单次最高减 ' + r.maxOff + ' 元）';
  },
  // 菜单缺失兜底：拉一次最新菜单/规则，拿到后立即重算页面金额
  reloadMenu() {
    return api.call('menu.get').then(m => {
      if (!m) return;
      const app = getApp();
      app.globalData.menu = m;
      app.globalData.store = m.store;
      this.rules = util.normRules(m.rules);
      this.store = m.store || this.store;
      this.setData({ memberLabel: this.memberLabel() });
      this.compute();
    }).catch(() => {});
  },
  // 自提/外卖默认联系人：优先取用户资料中的手机号与昵称（地址簿地址会覆盖外送联系人）
  fillDefaultContact(u) {
    if (!u || !u.phone || this.data.contact) return;
    this.setData({ contact: u.phone, cname: this.data.cname || u.nick || '' });
  },
  onShow() { this.compute(); },

  compute() {
    const cart = getApp().globalData.cart || [];
    const d = this.data;
    const subtotal = util.moneyFloor(cart.reduce((s, i) => s + i.price * i.qty, 0));
    const subNoPack = util.moneyFloor(cart.filter(i => i.cat !== '套餐').reduce((s, i) => s + i.price * i.qty, 0));
    // 可用券：新人券（堂食/自提/外卖各一张，按当前就餐方式过滤，各自配置有效天数）
    //        + 会员限价券（周一/周三当日）；同一订单限用一张
    // 行文案一律写「本单实际抵多少」：券面额和实抵额可能不同（限价内一份 / 非套餐小计不足），
    // 以前只显示券面额，用户会以为「5元券只抵了4元」
    const today = util.dateStr();
    // 新人券在法定节假日 / 情人节 / 圣诞节不可用（云端 order.create 同口径，这里直接不给选，免得白填单）
    const hd = holidays.blockOf(today);
    const rows = [];
    (this.couponList || []).forEach(c => {
      if (c.used) return;
      if (c.wd === 0) {
        // 新人券分场景：外卖券只在外送单可用，堂食券/自取券同理；过期券直接不展示
        if (hd) return;
        if (!util.couponFit(c, d.eatType) || util.couponExpired(c, today)) return;
        const off = util.moneyFloor(Math.min(c.amt, subNoPack));
        if (off > 0) rows.push({
          id: c.id, label: util.couponTitle(c),
          sub: '券面 ' + util.fmt(c.amt) + ' · 本单抵 ' + util.fmt(off) + '（限' + util.scopeLabel(c.scope) + ' · 套餐不参与优惠）', off
        });
      } else if (d.member && c.date === today) {
        let item = null;
        cart.forEach(it => {
          if ((it.cat === '配菜柜' || it.cat === '饮料') && it.price <= c.amt && (!item || it.price > item.price)) item = it;
        });
        if (item) rows.push({
          id: c.id, label: (c.wd === 1 ? '周一' : '周三') + '抵用券',
          sub: '券面 ' + util.fmt(c.amt) + ' · 本单抵 ' + util.fmt(item.price) + '（' + item.name + '）', off: item.price
        });
      }
    });
    // 切就餐方式后原来的选中券可能已不适用（比如从堂食改成外送），自动取消选中，避免提交时被云端拒单
    const selId = rows.some(r => r.id === d.couponSel) ? d.couponSel : '';
    const selRow = rows.find(r => r.id === selId);
    // 测试单（「支付测试…」商品）：不享任何优惠，实付恒等于标价，与云函数 order.create 的 isTestOrder 保持一致
    const isTest = cart.some(it => /^支付测试/.test(it.name || ''));
    if (isTest) rows.splice(0, rows.length);
    const couponOff = isTest ? 0 : (selRow ? selRow.off : 0);
    // 会员优惠：券后余额 88 折，单次最高减 maxOff 元 —— 套餐为活动价，券与折扣都只作用于非套餐商品
    // 基数 = 非套餐小计 − 券抵扣（券抵扣本来就被限制在非套餐小计内）
    const noPackRemain = Math.max(0, util.moneyFloor(subNoPack - couponOff));
    let memberOff = 0;
    // maxOff 直接用规则值（0 = 不享会员折扣），不再 `|| 5` 兜底：
    // 兜底会让页面按 5 元减、云端按 0 元减，两边差出一个会员优惠
    if (!isTest && d.member && this.rules.discount > 0 && this.rules.discount < 100 && noPackRemain > 0) {
      memberOff = Math.min(util.moneyFloor(noPackRemain * (100 - this.rules.discount) / 100), this.rules.maxOff, noPackRemain);
    }
    // 会员优惠明细：把「券后余额 × 88 折」写清楚，触发 5 元上限时也说明，避免顾客以为算错
    const rawMemberOff = util.moneyFloor(noPackRemain * (100 - this.rules.discount) / 100);
    const memberCapped = memberOff > 0 && this.rules.maxOff > 0 && rawMemberOff >= this.rules.maxOff;
    const memberSub = memberOff > 0
      ? '券后余额 ' + util.fmt(noPackRemain) + ' 元' + (memberCapped ? '，已按单次上限减 ' + this.rules.maxOff + ' 元' : '')
      : '';
    // 积分抵扣：1元=pointsPerYuan积分，最高抵优惠后金额的 maxDeductRatio%
    const base = Math.max(0, subtotal - couponOff - memberOff);
    const maxDeduct = util.moneyFloor(Math.min(d.points / this.rules.pointsPerYuan, base * this.rules.maxDeductRatio / 100));
    const deduct = (!isTest && d.usePoints) ? maxDeduct : 0;
    const fee = d.eatType === '外送' ? (this.store.deliveryFee || 0) : 0;
    // 打包盒：每口锅 1 个大盒、每份米饭 1 个米饭盒（自提/外送收，堂食不收），单价商家可配
    const menu = getApp().globalData.menu || {};
    const boxes = util.packBoxesOf(cart, menu.packs || []);
    const packFee = util.packFeeOf(this.store, d.eatType, cart, menu.packs || []);
    const packFeeSub = packFee > 0 ? packBoxSub(this.store, boxes) : '';
    const payTotal = util.moneyFloor(Math.max(0, subtotal - couponOff - memberOff - deduct + fee + packFee));
    // 会员券提示（当天无可用会员券时）
    const hasMemberToday = (this.couponList || []).some(c => !c.used && c.wd > 0 && c.date === today);
    // 新人券提示：手上有券但当前就餐方式用不了（比如只有堂食券却在下外卖单），明确告知免得顾客以为券丢了
    const nbAlive = (this.couponList || []).filter(c => !c.used && c.wd === 0 && !util.couponExpired(c, today));
    const nbOther = nbAlive.filter(c => !util.couponFit(c, d.eatType)).map(c => util.scopeLabel(c.scope));
    const tips = [];
    // 今天撞上节假日：新人券整体不可用，先讲清楚，别让顾客以为券被吞了
    if (hd && nbAlive.length) tips.push('今天是' + hd + '，新人券不可用（' + holidays.RULE_SCOPE + '）；会员券与会员折扣不受影响');
    // 套餐不参与任何优惠：整单都是套餐时券直接不可用，含套餐时券只抵非套餐部分，都要讲明白
    const hasPack = cart.some(it => it.cat === '套餐');
    const packOnly = cart.length > 0 && cart.every(it => it.cat === '套餐');
    const anyCoupon = (this.couponList || []).some(c => !c.used && !util.couponExpired(c, today)
      && (c.wd === 0 ? (!hd && util.couponFit(c, d.eatType)) : (d.member && c.date === today)));
    if (packOnly && anyCoupon) tips.push('本单仅含套餐，优惠券与会员折扣均不可用（套餐不参与优惠）');
    else if (hasPack) tips.push('套餐不参与优惠，券与会员折扣只作用于非套餐商品（本单 ' + util.fmt(subNoPack) + ' 元）');
    if (!hd && !packOnly && nbAlive.length && !nbAlive.some(c => util.couponFit(c, d.eatType))) {
      tips.push('新人券仅限' + nbOther.join('/') + '订单使用，当前为' + d.eatType + '订单');
    }
    if (d.member && !hasMemberToday) {
      tips.push('今日无会员券 · 每周一' + this.rules.mon + '元/周三' + this.rules.wed + '元，会员有效期内发放');
    }
    this.setData({
      items: cart.map(it => Object.assign({}, it, { priceText: util.fmt(it.price) })),
      count: cart.reduce((s, i) => s + i.qty, 0),
      subtotal, subtotalText: util.fmt(subtotal),
      couponRows: rows, couponSel: selId,
      couponTip: tips.join('；'),
      couponOff, couponOffText: couponOff > 0 ? '-' + util.fmt(couponOff) : '',
      memberOff, memberSub, memberOffText: memberOff > 0 ? '-' + util.fmt(memberOff) : '',
      maxDeduct, deduct, deductText: deduct > 0 ? '-' + util.fmt(deduct) : '',
      fee, feeText: fee > 0 ? util.fmt(fee) : '免配送费',
      packFee, packFeeText: packFee > 0 ? util.fmt(packFee) : '', packFeeSub,
      payTotal, totalText: util.fmt(payTotal),
      earnText: '本单预计获得 ' + Math.round(payTotal * (this.rules.earnPerYuan || 1)) + ' 积分'
    });
  },
  toggleCoupon(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ couponSel: this.data.couponSel === id ? '' : id });
    this.compute();
  },

  pickType(e) {
    const t = e.currentTarget.dataset.t;
    getApp().globalData.eatType = t; // 同步全局，下次进结算保持一致
    this.setData({ eatType: t });
    // 切回堂食时把当天记住的桌号带回来（切到自提/外送只是不提交桌号，不清空用户输入）
    if (t === '堂食' && !this.data.tableNo) {
      const stored = table.current();
      if (stored) this.setData({ tableNo: stored, tableScanned: table.source() === 'scan' });
    }
    if (t === '外送') this.fillLastAddr();
    this.compute();
  },
  // 外送时默认使用最近一次保存的地址（手动重选可覆盖）
  fillLastAddr() {
    const a = (this.addrList || [])[0];
    if (!a || this.data.addr) return;
    const patch = {
      addr: a.address, cname: a.cname || '', contact: a.contact || '',
      addrLat: a.lat || 0, addrLng: a.lng || 0
    };
    if (a.lat && a.lng) {
      const m = distM(STORE.lat, STORE.lng, a.lat, a.lng);
      if (m > STORE.radius) return; // 历史地址超范围（如门店坐标调整过）则不自动带出
      patch.addrDistText = m >= 1000 ? (m / 1000).toFixed(1) + '公里' : Math.round(m) + '米';
    }
    this.setData(patch);
  },
  onTable(e) { this.setData({ tableNo: e.detail.value }); },
  // 桌号输入框失焦：规范化（A12 / a12 / 桌 A12 统一成 A12）并记住，回到点餐页也能看到桌号
  onTableBlur() {
    const no = table.norm(this.data.tableNo);
    if (no !== this.data.tableNo) this.setData({ tableNo: no });
    if (!no) { table.clear(); this.setData({ tableScanned: false }); return; }
    table.save(no, 'manual');
    getApp().globalData.tableNo = no;
    getApp().globalData.tableSource = 'manual';
    this.setData({ tableScanned: false });
  },
  onContact(e) { this.setData({ contact: e.detail.value }); },
  onCname(e) { this.setData({ cname: e.detail.value }); },
  onRemark(e) { this.setData({ remark: e.detail.value }); },

  // 地图选择配送地址：仅支持门店 3 公里内
  chooseAddr() {
    wx.chooseLocation({
      latitude: STORE.lat, longitude: STORE.lng,
      success: res => {
        // wx.chooseLocation 成功回调直接返回 latitude/longitude（无 location 包装）
        if (!res.latitude || !res.longitude) return;
        const m = distM(STORE.lat, STORE.lng, res.latitude, res.longitude);
        if (m > STORE.radius) {
          wx.showModal({
            title: '超出配送范围',
            content: '所选地址距门店约 ' + (m / 1000).toFixed(1) + ' 公里，仅支持门店 ' + (STORE.radius / 1000) + ' 公里内配送',
            showCancel: false
          });
          return;
        }
        this.setData({
          addr: res.address || res.name || '已选地址',
          addrDetail: res.name && res.name !== res.address ? res.name : '',
          addrLat: res.latitude, addrLng: res.longitude,
          addrDistText: m >= 1000 ? (m / 1000).toFixed(1) + '公里' : Math.round(m) + '米'
        });
        wx.showToast({ title: '地址已选择', icon: 'success' });
      },
      fail: () => {}
    });
  },

  togglePoints() {
    if (this.data.maxDeduct <= 0) { wx.showToast({ title: '暂无可抵扣积分', icon: 'none' }); return; }
    this.setData({ usePoints: !this.data.usePoints });
    this.compute();
  },
  op(e) {
    const { key, d } = e.currentTarget.dataset;
    const app = getApp();
    const cart = app.globalData.cart;
    const it = cart.find(x => x.key === key);
    if (!it) return;
    it.qty += Number(d);
    if (it.qty <= 0) cart.splice(cart.indexOf(it), 1);
    this.compute();
  },

  submit() {
    const d = this.data;
    if (d.submitting || d.count === 0) return;
    // 锅底必选（套餐自带锅底，视为已选）
    if (!d.items.some(i => i.cat === '锅底' || i.cat === '套餐')) { wx.showToast({ title: '锅底为必选，请先选择锅底', icon: 'none' }); return; }
    // 堂食桌号为选填：可为空，商家按取餐码叫号
    if (d.eatType !== '堂食' && !/^1\d{10}$/.test(d.contact)) { wx.showToast({ title: '请填写11位手机号', icon: 'none' }); return; }
    if (d.eatType === '外送' && !d.cname) { wx.showToast({ title: '请填写联系人姓名', icon: 'none' }); return; }
    if (d.eatType === '外送' && !d.addr) { wx.showToast({ title: '请选择配送地址', icon: 'none' }); return; }
    // 米饭提醒：堂食/自提/外送都一样——整单没有套餐，且锅底没选米饭、也没单点米饭时提醒一次。
    // 只提醒不拦截（套餐自带米饭，含套餐的单不提醒）
    if (util.needRiceWarn(d.items)) {
      wx.showModal({
        title: '还没有选择米饭',
        content: '本单没有米饭。锅底可选「含主食·米饭」，也可在「主食」里单点（' + util.fmt(this.ricePrice()) + '/份）。确定继续下单吗？',
        confirmText: '继续下单', cancelText: '去加米饭',
        success: r => {
          if (r.confirm) this.doSubmit();
          else util.goCart(); // 回点餐页，购物车原样保留
        }
      });
      return;
    }
    this.doSubmit();
  },
  // 米饭单价：取后台「主食」里米饭的配置价，取不到按 2 元兜底显示
  ricePrice() {
    const ex = ((getApp().globalData.menu || {}).extras || []).find(x => /米饭/.test(x.name || ''));
    return ex ? ex.price : 2;
  },
  doSubmit() {
    const d = this.data;
    if (d.submitting) return;
    this.setData({ submitting: true });
    wx.showLoading({ title: '提交中', mask: true });
    // 只有堂食才带桌号：自提/外送订单即使页面上残留桌号也不能记到订单里，
    // 否则商家端会把外卖单误当成堂食单派给服务员
    const tableNo = d.eatType === '堂食' ? table.norm(d.tableNo) : '';
    if (tableNo) {
      table.save(tableNo, d.tableScanned ? 'scan' : 'manual');
      getApp().globalData.tableNo = tableNo;
      getApp().globalData.tableSource = d.tableScanned ? 'scan' : 'manual';
    }
    api.call('order.create', {
      items: d.items.map(it => ({ key: it.key, cat: it.cat, name: it.name, spec: it.spec, zone: it.zone || 0, qty: it.qty })),
      type: d.eatType, tableNo: tableNo, contact: d.contact, cname: d.eatType === '外送' ? d.cname : '',
      remark: d.remark || '',
      usePoints: d.usePoints,
      couponId: d.couponOff > 0 ? d.couponSel : '',
      address: d.eatType === '外送' ? d.addr : '',
      lat: d.eatType === '外送' ? d.addrLat : 0, lng: d.eatType === '外送' ? d.addrLng : 0,
      subtotal: d.subtotal, memberOff: d.memberOff, couponOff: d.couponOff, fee: d.fee, packFee: d.packFee,
      deduct: d.deduct, total: d.payTotal
    }).then(res => {
      wx.hideLoading();
      if (res && res.ok === false) { wx.showToast({ title: res.msg || '下单失败', icon: 'none' }); this.setData({ submitting: false }); return; }
      this.payNo = res.no;
      this.payAmount = res.total;
      // 云端会按「当前菜价 + 当前规则」重算：万一和页面显示不一致，先把差异说清楚，
      // 不能让用户点进去才发现实付金额变了
      const diff = res.total - d.payTotal;
      if (typeof res.total === 'number' && Math.abs(diff) >= 0.01) {
        wx.showToast({ title: '价格已按最新菜价更新为 ' + util.fmt(res.total), icon: 'none', duration: 2500 });
        this.setData({ totalText: util.fmt(res.total) });
      }
      // 拉取最新余额，弹出支付面板（余额足够默认余额支付，不足默认微信支付）
      api.call('user.get').then(r => {
        const u = (r && r.user) || {};
        getApp().globalData.user = u;
        this.initPay(u.balance || 0, res.total);
      }).catch(() => this.initPay(0, res.total));
    }).catch(() => { wx.hideLoading(); wx.showToast({ title: '网络异常，请重试', icon: 'none' }); this.setData({ submitting: false }); });
  },

  /* 支付面板 */
  initPay(balance, total) {
    const methods = [];
    methods.push({
      key: '余额', name: '余额支付', ok: balance >= total,
      desc: balance >= total ? '可用余额 ' + util.fmt(balance) : '余额 ' + util.fmt(balance) + '，不足'
    });
    methods.push({ key: '微信', name: '微信支付', ok: true, desc: balance >= total ? '' : '推荐' });
    if (balance > 0 && balance < total) {
      methods.push({ key: '余额+微信', name: '余额+微信支付', ok: true, desc: '余额抵 ' + util.fmt(balance) + ' · 微信付 ' + util.fmt(total - balance) });
    }
    this.setData({
      showPay: true, submitting: false,
      payTotalText: util.fmtN(total), balance, balanceText: util.fmtN(balance),
      payMethods: methods, payMethod: balance >= total ? '余额' : '微信'
    });
  },
  pickPay(e) {
    const k = e.currentTarget.dataset.k;
    const m = (this.data.payMethods || []).find(x => x.key === k);
    if (!m || !m.ok) { wx.showToast({ title: '余额不足，无法选择', icon: 'none' }); return; }
    this.setData({ payMethod: k });
  },
  confirmPay() {
    const d = this.data;
    if (d.paying) return;
    const m = (d.payMethods || []).find(x => x.key === d.payMethod);
    if (!m || !m.ok) { wx.showToast({ title: '请选择可用的支付方式', icon: 'none' }); return; }
    // 余额支付扣全额；余额+微信只扣余额部分，差额走微信
    const useBalance = d.payMethod === '余额' ? d.payTotal : (d.payMethod === '余额+微信' ? d.balance : 0);
    this.setData({ paying: true });
    wx.showLoading({ title: '支付中', mask: true });
    pay.start({ bizType: 'order', no: this.payNo, useBalance }).then(res => {
      wx.hideLoading();
      if (res && res.user) getApp().globalData.user = res.user;
      getApp().globalData.cart = [];
      wx.showToast({ title: '支付成功', icon: 'success' });
      setTimeout(() => wx.redirectTo({ url: '/pages/orders/detail?no=' + this.payNo }), 600);
    }).catch(e => {
      wx.hideLoading();
      this.setData({ paying: false });
      // 钱已扣但回调还没落库：让用户看订单，稍后刷新即变为已完成支付
      if (e && e.pending) {
        getApp().globalData.cart = [];
        wx.showToast({ title: '支付结果确认中', icon: 'none' });
        setTimeout(() => wx.redirectTo({ url: '/pages/orders/detail?no=' + this.payNo }), 600);
        return;
      }
      pay.showError(e, '支付失败');
    });
  },
  skipPay() {
    // 暂不支付：去订单详情（订单保留 15 分钟，可在详情页继续支付）
    getApp().globalData.cart = [];
    wx.redirectTo({ url: '/pages/orders/detail?no=' + this.payNo });
  }
});

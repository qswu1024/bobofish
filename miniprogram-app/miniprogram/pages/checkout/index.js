// 确认订单页：就餐方式 / 商品清单可加减 / 会员优惠 / 积分抵扣 / 提交
const api = require('../../utils/api');
const util = require('../../utils/util');
const pay = require('../../utils/pay');

// 门店位置与配送范围（如实际坐标有偏差可在此微调）
const STORE = { lat: 29.3565, lng: 105.9275, addr: '重庆市永川区中山路街道昌州大道东段789号', radius: 3000 };
function distM(la1, lo1, la2, lo2) {
  const rad = x => x * Math.PI / 180;
  const dLa = rad(la2 - la1), dLo = rad(lo2 - lo1);
  const a = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

Page({
  data: {
    types: ['堂食', '自提', '外送'],
    eatType: '堂食',
    tableNo: '', contact: '', cname: '', remark: '',
    addr: '', addrDetail: '', addrLat: 0, addrLng: 0, addrDistText: '',
    items: [], count: 0,
    subtotal: 0, subtotalText: '',
    member: false, memberOff: 0, memberOffText: '',
    couponSel: '', couponRows: [], couponOff: 0, couponOffText: '', couponTip: '',
    points: 0, maxDeduct: 0, usePoints: false, deduct: 0, deductText: '',
    fee: 0, feeText: '', payTotal: 0, totalText: '',
    earnText: '', submitting: false,
    showPay: false, payNo: '', payTotalText: '',
    balance: 0, balanceText: '', payMethods: [], payMethod: '', paying: false
  },
  onLoad() {
    const app = getApp();
    this.rules = (app.globalData.menu && app.globalData.menu.rules) || {};
    this.store = (app.globalData.menu && app.globalData.menu.store) || { deliveryFee: 3 };
    // 继承首页选择的就餐方式（外送/自提/嘗食）
    const et = app.globalData.eatType || '嘗食';
    this.setData({ eatType: et });
    this.addrList = []; // 地址簿（外送默认带出最近使用）
    api.call('addr.list').then(r => {
      this.addrList = (r && r.list) || [];
      if (et === '外送' && !this.data.addr) this.fillLastAddr();
    }).catch(() => {});
    const user = app.globalData.user;
    if (user) {
      this.setData({ member: !!user.member, points: user.points || 0 });
      this.fillDefaultContact(user);
      this.couponList = user.couponList || [];
      this.compute();
    }
    else api.call('user.get').then(r => {
      const u = (r && r.user) || {};
      app.globalData.user = u;
      this.setData({ member: !!u.member, points: u.points || 0 });
      this.fillDefaultContact(u);
      this.couponList = u.couponList || [];
      this.compute();
    });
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
    // 可用券：会员限价券（周一/周三当日）+ 新人体验券（不限日期，不抵套餐）；同一订单限用一张
    const today = util.dateStr();
    const rows = [];
    (this.couponList || []).forEach(c => {
      if (c.used) return;
      if (c.wd === 0) {
        const off = Math.min(c.amt, subNoPack);
        if (off > 0) rows.push({ id: c.id, label: '新人体验券 ' + util.fmt(c.amt), sub: '可与套餐同用 · 不抵套餐费用', off });
      } else if (d.member && c.date === today) {
        let item = null;
        cart.forEach(it => {
          if ((it.cat === '配菜柜' || it.cat === '饮料') && it.price <= c.amt && (!item || it.price > item.price)) item = it;
        });
        if (item) rows.push({ id: c.id, label: (c.wd === 1 ? '周一' : '周三') + '抵用券 ' + util.fmt(c.amt), sub: '限一份' + c.amt + '元内配菜/饮料 · 抵 ' + item.name, off: item.price });
      }
    });
    const selRow = rows.find(r => r.id === d.couponSel);
    // 测试单（「支付测试…」商品）：不享任何优惠，实付恒等于标价，与云函数 order.create 的 isTestOrder 保持一致
    const isTest = cart.some(it => /^支付测试/.test(it.name || ''));
    if (isTest) rows.splice(0, rows.length);
    const couponOff = isTest ? 0 : (selRow ? selRow.off : 0);
    // 会员 88折 最高减5 —— 套餐为活动价，不参与会员折扣；券先抵，按非套餐剩余部分打折
    const noPackRemain = Math.max(0, Math.min(subNoPack, subtotal - couponOff));
    let memberOff = 0;
    if (!isTest && d.member && this.rules.discount > 0 && this.rules.discount < 100 && noPackRemain > 0) {
      memberOff = Math.min(util.moneyFloor(noPackRemain * (100 - this.rules.discount) / 100), this.rules.maxOff || 5, noPackRemain);
    }
    // 积分抵扣：1元=100积分，最高抵优惠后金额的50%
    const base = Math.max(0, subtotal - couponOff - memberOff);
    const maxDeduct = util.moneyFloor(Math.min(d.points / (this.rules.pointsPerYuan || 100), base * (this.rules.maxDeductRatio || 50) / 100));
    const deduct = (!isTest && d.usePoints) ? maxDeduct : 0;
    const fee = d.eatType === '外送' ? (this.store.deliveryFee || 0) : 0;
    const payTotal = util.moneyFloor(Math.max(0, subtotal - couponOff - memberOff - deduct + fee));
    // 会员券提示（当天无可用会员券时）
    const hasMemberToday = (this.couponList || []).some(c => !c.used && c.wd > 0 && c.date === today);
    this.setData({
      items: cart.map(it => Object.assign({}, it, { priceText: util.fmt(it.price) })),
      count: cart.reduce((s, i) => s + i.qty, 0),
      subtotal, subtotalText: util.fmt(subtotal),
      couponRows: rows,
      couponTip: d.member && !hasMemberToday ? '今日无会员券 · 每周一3元/周三5元，会员有效期内发放' : '',
      couponOff, couponOffText: couponOff > 0 ? '-' + util.fmt(couponOff) : '',
      memberOff, memberOffText: memberOff > 0 ? '-' + util.fmt(memberOff) : '',
      maxDeduct, deduct, deductText: deduct > 0 ? '-' + util.fmt(deduct) : '',
      fee, feeText: fee > 0 ? util.fmt(fee) : '免配送费',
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
    this.setData({ submitting: true });
    wx.showLoading({ title: '提交中', mask: true });
    api.call('order.create', {
      items: d.items.map(it => ({ key: it.key, cat: it.cat, name: it.name, spec: it.spec, zone: it.zone || 0, qty: it.qty })),
      type: d.eatType, tableNo: d.tableNo, contact: d.contact, cname: d.eatType === '外送' ? d.cname : '',
      remark: d.remark || '',
      usePoints: d.usePoints,
      couponId: d.couponOff > 0 ? d.couponSel : '',
      address: d.eatType === '外送' ? d.addr : '',
      lat: d.eatType === '外送' ? d.addrLat : 0, lng: d.eatType === '外送' ? d.addrLng : 0,
      subtotal: d.subtotal, memberOff: d.memberOff, couponOff: d.couponOff, fee: d.fee,
      deduct: d.deduct, total: d.payTotal
    }).then(res => {
      wx.hideLoading();
      if (res && res.ok === false) { wx.showToast({ title: res.msg || '下单失败', icon: 'none' }); this.setData({ submitting: false }); return; }
      this.payNo = res.no;
      this.payAmount = res.total;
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

// 商家订单管理：状态筛选 + 接单/出餐/完成
const api = require('../../utils/api');
const util = require('../../utils/util');
const pwd = require('../../utils/pwd');
const nav = require('./nav');
const TABS = ['全部', '待接单', '制作中', '待取餐', '配送中', '已完成', '已退款'];

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), { tabs: TABS, cur: '/pages/merchant/orders', tab: '全部', orders: [], shown: [], pending: 0, loading: true, err: '', errPerm: false }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/orders' });
    this.load();
  },
  load() {
    this.setData({ loading: true, err: '', errPerm: false });
    api.call('order.merchantList').then(r => {
      // 别再静默失败：无权限 / 接口不存在时把真实原因显示出来
      if (r && r.ok === false) {
        const msg = r.msg || '无商家权限';
        this.setData({ loading: false, orders: [], shown: [], err: msg, errPerm: /权限|superman/i.test(msg) });
        return;
      }
      if (!r || !Array.isArray(r.orders)) {
        this.setData({ loading: false, orders: [], shown: [], err: '接口返回异常，云函数可能未更新，请重新上传并部署' });
        return;
      }
      const orders = r.orders.map(o => {
        const count = (o.items || []).reduce((s, i) => s + i.qty, 0);
        const first = o.items && o.items[0];
        return {
          no: o.no, status: o.status, type: o.type, tableNo: o.tableNo,
          time: util.fmtTime(o.createTime) || o.time || '',
          title: first ? first.name + ' ×' + first.qty : '订单',
          more: (o.pickupCode ? '取餐码 ' + o.pickupCode + ((o.items || []).length > 1 ? ' · 等' + count + '件' : '') : ((o.items || []).length > 1 ? '等' + count + '件' : '')),
          totalText: util.fmt(o.total || 0),
          // 退款涉及资金，只有店长能操作；店员看不到这个按钮（云端 order.refund 也会拦）
          refundable: !!o.paid && this.data.isOwner && ['待接单', '制作中', '待取餐', '配送中', '已完成'].indexOf(o.status) > -1,
          act: o.status === '待接单' ? '接单' : (o.status === '制作中' ? (o.type === '外送' ? '开始配送' : '出餐') : (o.status === '待取餐' || o.status === '配送中') ? '完成' : '')
        };
      });
      const pending = orders.filter(o => o.status === '待接单').length;
      this.setData({ orders, pending, loading: false });
      this.filter();
    }).catch(e => this.setData({ loading: false, err: (e && (e.msg || e.errMsg)) || '加载失败，请重试' }));
  },
  filter() {
    const t = this.data.tab;
    this.setData({ shown: t === '全部' ? this.data.orders : this.data.orders.filter(o => o.status === t) });
  },
  pick(e) { this.setData({ tab: e.currentTarget.dataset.t }); this.filter(); },
  act(e) {
    const no = e.currentTarget.dataset.no;
    const o = this.data.orders.find(x => x.no === no);
    if (!o || !o.act) return;
    const to = o.act === '接单' ? '制作中'
      : o.act === '开始配送' ? '配送中'
      : o.act === '出餐' ? '待取餐' : '已完成';
    api.call('order.updateStatus', { no, status: to }).then(() => {
      wx.showToast({ title: '已更新为「' + to + '」', icon: 'none' });
      this.load();
    });
  },
  detail(e) { wx.navigateTo({ url: '/pages/orders/detail?no=' + e.currentTarget.dataset.no + '&m=1' }); },
  // 店员没有「设置」页，退出登录放在这里
  logout() {
    wx.showModal({
      title: '退出商家管理？',
      success: r => {
        if (!r.confirm) return;
        wx.removeStorageSync('merchantLogged');
        require('../../utils/role').clear();
        require('../../utils/pwd').reset();
        require('../../utils/notify').setRole(''); // 退出后不再响「未处理订单」（下次重新登录/重启再开）
        wx.redirectTo({ url: '/pages/merchant/login' });
      }
    });
  },
  // 商家退款：微信支付原路退回，余额支付加回余额
  refund(e) {
    const no = e.currentTarget.dataset.no;
    const o = this.data.orders.find(x => x.no === no);
    if (!o) return;
    wx.showModal({
      title: '退款 ' + o.totalText,
      content: '订单 ' + no + ' 将按原支付方式退回，确定吗？',
      confirmText: '退款',
      confirmColor: '#e4393c',
      success: r => {
        if (!r.confirm) return;
        // 退单退款直接动钱，必须过设置密码（店员根本没有这个按钮）
        pwd.confirm(this, { title: '退款 ' + o.totalText, desc: '退单退款需输入设置密码确认' }).then(p => {
          if (!p) return;
          wx.showLoading({ title: '退款中', mask: true });
          api.call('order.refund', { no, byShop: true, pwdToken: p.token }).then(res => {
            wx.hideLoading();
            if (res && res.ok === false) { if (res.pwdRequired) pwd.reset(); wx.showModal({ title: '退款失败', content: res.msg || '请重试', showCancel: false }); return; }
            wx.showToast({ title: '已退款', icon: 'none' });
            this.load();
          }).catch(err => {
            wx.hideLoading();
            wx.showModal({ title: '退款失败', content: (err && (err.msg || err.errMsg)) || '网络异常', showCancel: false });
          });
        });
      }
    });
  }
}));

const config = require('./config/index.js');
const api = require('./utils/api');
const table = require('./utils/table');
const notify = require('./utils/notify');

App({
  globalData: {
    user: null,      // 会员信息 {points, balance, member, memberExp, phone, code, coupons}
    role: '',        // 商家角色 owner/staff（云端按 openid 现算，空 = 普通顾客）
    eatType: '堂食', // 堂食/自提/外送
    cart: [],        // [{key,cat,name,spec,price,qty}]
    store: null,     // 门店设置
    menu: null,      // {guodi,zones,drinks,packs,banners}
    tableNo: '',     // 当前桌号（扫码或手填），堂食下单自动带入
    tableSource: ''  // scan=扫桌码带入 / manual=手填
  },

  onLaunch(options) {
    if (!config.MOCK && wx.cloud) {
      wx.cloud.init({ env: config.CLOUD_ENV, traceUser: true });
    }
    this.captureTable(options);
    // 未处理订单提醒：本机已登录过商家后台的，先用本地身份挂上（登录回包后再按云端角色纠正）
    notify.boot();
    this.silentLogin();
  },

  // 扫桌码/扫码进入（含热启动切回前台）：解析 scene 里的桌号并自动切到堂食
  // 小程序码 scene 规则见 cloudfunctions/api 的 table.qrcode：scene = t=桌号
  onShow(options) {
    this.captureTable(options);
    this.captureInviter(options); // 扫邀请码进入（含热启动）：与首页 onLoad 双保险
    notify.resume(); // 回到小程序：恢复「未处理订单」提醒（有单立即响，之后每分钟一次）
  },

  // 邀请关系绑定：分享卡片带 ?inviter=，小程序码 scene=i=邀请码
  // 放 App.onShow 是为了覆盖「小程序已在后台，扫邀请码切回前台」的场景（此时页面不重新 onLoad）
  captureInviter(options) {
    if (!options) return;
    let code = options.inviter ? String(options.inviter) : '';
    if (!code && options.scene) {
      let scene = '';
      try { scene = decodeURIComponent(options.scene); } catch (e) { scene = String(options.scene); }
      const m = scene.match(/(?:^|&)i=([A-Za-z0-9]+)/);
      if (m) code = m[1];
    }
    if (!code || wx.getStorageSync('inviterBound')) return;
    api.call('invite.bind', { code }).then(() => wx.setStorageSync('inviterBound', true)).catch(() => {});
  },

  // 切到后台：停掉提醒计时与播报（店长/店员回到前台会重新开始）
  onHide() {
    notify.suspend();
  },

  captureTable(options) {
    const no = table.fromOptions(options);
    if (no) {
      table.save(no, 'scan');
      this.globalData.tableNo = no;
      this.globalData.tableSource = 'scan';
      this.globalData.eatType = '堂食';
      return;
    }
    // 非扫码进入：沿用当天已确认过的桌号（隔天自动失效，见 utils/table.js）
    const saved = table.current();
    if (saved) {
      this.globalData.tableNo = saved;
      this.globalData.tableSource = table.source() || '';
    } else {
      // 昨天扫的桌号不能留在内存里：否则隔天打开结算页还会自动填上旧桌号
      this.globalData.tableNo = '';
      this.globalData.tableSource = '';
    }
  },

  // 以微信 openID 为唯一标识静默登录：
  // 首次使用自动创建账号；已有账号则读取其手机号、余额、积分、会员、优惠券等信息
  silentLogin() {
    api.call('user.login', {}).then(r => {
      if (r && r.user) {
        this.globalData.user = r.user;
        // 店长 / 店员：开启未处理订单提醒（每 1 分钟两次，直到接单）；普通顾客角色为空，不提醒
        // 老版本云函数没有 role 字段时，按 isAdmin 兜底成店长（与 utils/role.js 同口径）
        const role = r.role || (r.isAdmin ? 'owner' : '');
        this.globalData.role = role;
        notify.setRole(role);
        if (this._userReady) this._userReady(r.user);
      }
    }).catch(() => {});
  },

  // 供页面在启动登录完成前等待用户信息（避免各页重复拉取）
  onUserReady(cb) {
    if (this.globalData.user) { cb(this.globalData.user); return; }
    this._userReady = cb;
  }
});

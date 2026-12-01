const config = require('./config/index.js');
const api = require('./utils/api');

App({
  globalData: {
    user: null,      // 会员信息 {points, balance, member, memberExp, phone, code, coupons}
    eatType: '堂食', // 堂食/自提/外送
    cart: [],        // [{key,cat,name,spec,price,qty}]
    store: null,     // 门店设置
    menu: null       // {guodi,zones,drinks,packs,banners}
  },

  onLaunch() {
    if (!config.MOCK && wx.cloud) {
      wx.cloud.init({ env: config.CLOUD_ENV, traceUser: true });
    }
    this.silentLogin();
  },

  // 以微信 openID 为唯一标识静默登录：
  // 首次使用自动创建账号；已有账号则读取其手机号、余额、积分、会员、优惠券等信息
  silentLogin() {
    api.call('user.login', {}).then(r => {
      if (r && r.user) {
        this.globalData.user = r.user;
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

// 邀请有礼：邀请码 + 复制 + 链接分享 + 小程序码 + 记录
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  // 面额先给 0：菜单规则没读到时宁可不显示券文案，也不要先亮一个假的「10 元」
  data: {
    code: '', count: 0, records: [], inviteReward: 0, nbText: '', nbTip: '',
    qrPath: '', qrBusy: false, qrTip: ''
  },
  onLoad() { this.load(); },
  onShow() { this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const menu = app.globalData.menu;
    // 文案跟随后台配置：三类券各自金额/天数，0 元（停发）的场景不出现
    if (menu && menu.rules) {
      const nr = util.normRules(menu.rules);
      this.setData({
        inviteReward: nr.inviteReward,
        nbText: this.nbTextOf(nr),
        nbTip: nr.inviteReward > 0 ? '好友首单完成后自动到账余额，可用于抵扣任意订单' : '当前未开启邀请奖励'
      });
    }
    api.call('invite.info').then(r => {
      const d = {};
      if (r && r.code) d.code = r.code;
      if (r && typeof r.count === 'number') d.count = r.count;
      if (r && r.records) d.records = r.records;
      if (r && typeof r.reward === 'number') d.inviteReward = r.reward;
      this.setData(d);
    });
    this.genQr();
  },
  // 「堂食 10.00元（30天） / 自提 8.00元（30天） / 外卖 5.00元（15天）」
  nbTextOf(r) {
    const rows = [
      ['堂食', r.nbDineAmt, r.nbDineDays],
      ['自提', r.nbPickAmt, r.nbPickDays],
      ['外卖', r.nbDeliverAmt, r.nbDeliverDays]
    ];
    return rows.filter(x => Number(x[1]) > 0)
      .map(x => x[0] + ' ' + util.fmt(x[1]) + '（' + (Number(x[2]) || 30) + '天）')
      .join(' / ');
  },
  copy() {
    if (!this.data.code) return;
    wx.setClipboardData({ data: this.data.code });
  },
  /* ===== 小程序码：链接分享只能发卡片，二维码可以打印/发图，两种都支持 ===== */
  genQr() {
    if (this.data.qrBusy) return;
    this.setData({ qrBusy: true, qrTip: '' });
    api.call('invite.qrcode').then(r => {
      if (!r || r.ok === false || !r.base64) {
        this.setData({ qrBusy: false, qrTip: (r && r.msg) || '生成失败，请稍后重试' });
        return;
      }
      this.writeLocal(r.base64)
        .then(p => this.setData({ qrPath: p, qrBusy: false }))
        .catch(e => this.setData({ qrBusy: false, qrTip: (e && e.message) || '图片写入失败' }));
    }).catch(e => {
      this.setData({ qrBusy: false, qrTip: '生成失败：' + ((e && (e.errMsg || e.message)) || '请确认云函数已重新部署') });
    });
  },
  writeLocal(base64) {
    return new Promise((resolve, reject) => {
      const filePath = wx.env.USER_DATA_PATH + '/invite_qr_' + (this.data.code || 'me') + '.png';
      wx.getFileSystemManager().writeFile({
        filePath, data: base64, encoding: 'base64',
        success: () => resolve(filePath),
        fail: e => reject(new Error('图片写入失败：' + ((e && e.errMsg) || '未知错误')))
      });
    });
  },
  previewQr() {
    if (!this.data.qrPath) return;
    wx.previewImage({ urls: [this.data.qrPath], current: this.data.qrPath });
  },
  saveQr() {
    if (!this.data.qrPath) return;
    wx.saveImageToPhotosAlbum({
      filePath: this.data.qrPath,
      success: () => wx.showModal({
        title: '已保存到相册',
        content: '把二维码发给好友或打印出来，好友扫码进入小程序会自动绑定邀请关系。',
        showCancel: false
      }),
      fail: err => {
        const msg = String((err && err.errMsg) || '');
        if (/auth|authorize|deny/i.test(msg)) {
          wx.showModal({
            title: '需要相册权限', content: '保存图片需要「添加到相册」权限，去设置里打开后再保存',
            confirmText: '去设置', success: r => { if (r.confirm) wx.openSetting(); }
          });
        } else {
          wx.showModal({ title: '保存失败', content: msg || '请稍后重试', showCancel: false });
        }
      }
    });
  },
  onShareAppMessage() {
    return {
      title: '辣想想啵啵鱼 · 邀你尝鲜，首单有礼！',
      path: '/pages/home/index?inviter=' + this.data.code,
      imageUrl: '/images/base/霸王辣啵啵鱼.jpg'
    };
  },
  onShareTimeline() {
    return {
      title: '辣想想啵啵鱼 · 邀你尝鲜，首单有礼！',
      query: 'inviter=' + this.data.code
    };
  }
});

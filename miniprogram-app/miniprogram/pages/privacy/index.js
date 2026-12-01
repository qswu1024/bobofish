// 隐私服务政策（纯展示页）
Page({
  data: {},
  goBack() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/index' }) }); }
});

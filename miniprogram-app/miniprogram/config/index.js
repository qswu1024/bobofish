// 全局配置
module.exports = {
  // 云开发环境 ID：开通云开发后，在开发者工具「云开发」控制台复制环境 ID 填到这里
  CLOUD_ENV: 'bobofish-d2gf07l6ub4bb0739',

  // 演示模式：未开通云开发时置 true，页面使用内置演示数据；接入云后改为 false
  MOCK: false,

  // 支付开关不在这里：真实支付的开关在云函数 cloudfunctions/api/pay.js（PAY.ENABLED）
  // 前端统一走 utils/pay.js → 云函数 pay.create，由服务端决定是调起微信还是直接到账
  MOCK_PAY: true,

  // 调试开关：true 时「我的」页底部显示「支付自检」入口（调云函数 pay.debug，1 分钱测试单）
  // 正式上线前改成 false 即可隐藏，不用删代码
  DEBUG: true
};

// 通用工具
function moneyFloor(v) {
  // 先消除浮点噪声（千分位四舍五入），再向下取到分
  const cents = Math.floor(Math.round(v * 1000) / 10);
  return cents / 100;
}
// 金额显示格式：两位小数 + 元（如 23.00元）
function fmt(v) {
  return moneyFloor(v).toFixed(2) + '元';
}
// 金额纯数字格式：两位小数不带单位（供模板里自定义单位样式时使用，如 42.00）
function fmtN(v) {
  return moneyFloor(v).toFixed(2);
}
// 菜品图片路径（包内图片：images/base 锅底，images/{2,3,4,10}yuan 配菜分区）
const ZONE_DIR = { 2: '2yuan', 3: '3yuan', 4: '4yuan', 10: '10yuan' };
function dishImg(name, zone) {
  if (zone && ZONE_DIR[zone]) return '/images/' + ZONE_DIR[zone] + '/' + name + '.jpg';
  return '/images/base/' + name + '.jpg';
}
function logoImg() { return '/images/logo.jpeg'; }
function now() {
  const d = new Date();
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function dateStr() {
  return now().slice(0, 10);
}
// 时间戳 → 'YYYY-MM-DD HH:mm'：订单展示统一用 createTime 重新格式化，
// 这样即使服务端按错误时区写过 time 字符串，页面显示也是对的
function fmtTime(ts) {
  const t = Number(ts);
  if (!t || isNaN(t)) return '';
  const d = new Date(t);
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes());
}
// 今日是否会员日：周一抵3元 / 周三抵5元
function memDeal(cfg) {
  const d = new Date().getDay();
  if (d === 1 && cfg.mon > 0) return { amt: cfg.mon, label: '周一会员日' };
  if (d === 3 && cfg.wed > 0) return { amt: cfg.wed, label: '周三会员日' };
  return null;
}
// 购物车角标：非点餐页右侧悬浮小购物车（数量>0 时显示）
function cartCount() {
  const app = getApp();
  return ((app && app.globalData.cart) || []).reduce((s, i) => s + (i.qty || 0), 0);
}
// 可用优惠券数：未使用且（新人券不限日期 / 日期券未过期）
function couponCount(u) {
  if (!u) return 0;
  const today = dateStr();
  return (u.couponList || []).filter(c => !c.used && (c.wd === 0 || (c.date && c.date >= today))).length;
}
function goCart() { wx.switchTab({ url: '/pages/menu/index' }); }
module.exports = { moneyFloor, fmt, fmtN, now, fmtTime, dateStr, memDeal, dishImg, logoImg, cartCount, couponCount, goCart };

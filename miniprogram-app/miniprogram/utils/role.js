// 商家端角色（页面导航与展示用；真正的鉴权在云函数按 openid 现算，这里改不了权限）
//   店长 owner：后台全部功能
//   店员 staff：仅「订单 / 菜品 / 配菜柜」
const KEY = 'merchantRole';

// 店长专属页面：店员进不去（也会从底部导航里隐藏）
const OWNER_PAGES = [
  '/pages/merchant/home',
  '/pages/merchant/tables',
  '/pages/merchant/mkt',
  '/pages/merchant/members',
  '/pages/merchant/staff',
  '/pages/merchant/settings'
];

function get() {
  let v = '';
  try { v = wx.getStorageSync(KEY) || ''; } catch (e) { v = ''; }
  if (v === 'owner' || v === 'staff') return v;
  // 老版本没有角色字段：能登录进来的一律先按店长，进页面后云端 merchant.check 会纠正
  return 'owner';
}

function set(role) {
  try {
    if (role === 'owner' || role === 'staff') wx.setStorageSync(KEY, role);
    else wx.removeStorageSync(KEY);
  } catch (e) { /* ignore */ }
}

function clear() {
  try { wx.removeStorageSync(KEY); } catch (e) { /* ignore */ }
}

function isOwner() { return get() === 'owner'; }
function label(role) { return (role || get()) === 'staff' ? '店员' : '店长'; }
// 店员只有三个界面，登录/复核后落到订单页
function homeUrl() { return isOwner() ? '/pages/merchant/home' : '/pages/merchant/orders'; }
function canVisit(url) {
  if (isOwner()) return true;
  return OWNER_PAGES.indexOf(String(url || '').split('?')[0]) < 0;
}
// 当前页面路径（带前导斜杠），用于在导航守卫里判断本页是否允许访问
function currentPage() {
  const ps = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
  const p = ps[ps.length - 1];
  return p && p.route ? '/' + p.route : '';
}

module.exports = { KEY, OWNER_PAGES, get, set, clear, isOwner, label, homeUrl, canVisit, currentPage };

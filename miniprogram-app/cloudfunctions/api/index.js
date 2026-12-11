// 云函数 api —— 统一业务入口（action 路由）
const crypto = require('crypto');
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// ===== 支付：配置集中在 pay.js（ENABLED / MCH_ID / ENV_ID / CALLBACK_FN）=====
const wxpay = require('./pay.js');
const holidays = require('./holidays.js'); // 新人券节假日拦截（与 miniprogram/utils/holidays.js 同源）
const PAY = wxpay.PAY;
const PAY_TIMEOUT = PAY.TIMEOUT_MIN * 60 * 1000;

// ===== 商家管理：两级权限（店长 / 店员）=====
// 店长 owner：环境变量 superman 里的 openid（英文逗号分隔）→ 后台全部功能
// 店员 staff：环境变量 staff 里的 openid（英文逗号分隔）→ 仅「订单 / 菜品 / 配菜柜」
// 所有管理接口都按调用者 openid 现算角色；客户端存的角色只用于导航与展示，不作为鉴权依据
function openidList(name) {
  return String(process.env[name] || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
}
function adminOpenids() { return openidList('superman'); }
function staffOpenids() { return openidList('staff'); }
const ROLE_NAME = { owner: '店长', staff: '店员' };
// 名单里也可以直接填「手机号」：老板不用追着店员要 openid
// 手机号 → openid 的映射按需查库并缓存 5 分钟（名单一改缓存键就变，立即重新解析）
const phoneRoleCache = {};   // openid -> 'owner' | 'staff'
let phoneRoleKey = '';       // 当前缓存对应的手机号名单（含角色）
let phoneRoleAt = 0;
const PHONE_ROLE_TTL = 5 * 60 * 1000;
function isPhone(v) { return /^1\d{10}$/.test(String(v)); }
function phoneRoleEntries() {
  return adminOpenids().filter(isPhone).map(p => 'owner:' + p)
    .concat(staffOpenids().filter(isPhone).map(p => 'staff:' + p));
}
async function hydratePhoneRoles() {
  const entries = phoneRoleEntries();
  const key = entries.join(',');
  if (key === phoneRoleKey && Date.now() - phoneRoleAt < PHONE_ROLE_TTL) return;
  Object.keys(phoneRoleCache).forEach(k => delete phoneRoleCache[k]);
  phoneRoleKey = key;
  phoneRoleAt = Date.now();
  if (!entries.length) return;
  const phones = entries.map(e => e.split(':')[1]);
  try {
    const r = await db.collection(COL.users).where({ phone: _.in(phones) }).limit(100).get();
    r.data.forEach(u => {
      if (!u.openid || !u.phone) return;
      phoneRoleCache[u.openid] = adminOpenids().indexOf(u.phone) > -1 ? 'owner'
        : (staffOpenids().indexOf(u.phone) > -1 ? 'staff' : '');
      if (!phoneRoleCache[u.openid]) delete phoneRoleCache[u.openid];
    });
  } catch (e) {
    phoneRoleAt = 0; // 查库失败下次重新来
  }
}
// ===== 店长在小程序内添加的店员（集合 staffs）=====
// 老板不用再跑云开发控制台改环境变量：商家端「设置 → 店员管理」直接加手机号即可，
// 效果与上面 superman / staff 两个名单等效。集合里的记录按 openid + 手机号两条线识别：
//   · 加的时候手机号已在小程序里授权过 → 顺手把 openid 记下来，换手机号也不掉权限
//   · 还没授权 → 店员自己打开小程序授权手机号后自动认出来
// roleOf 是同步判定（到处都在用），所以名单按 30 秒 TTL 缓存在实例内存里；
// 店长增删改时立即清缓存，本实例下一次调用就生效，多实例最迟 30 秒。
const roster = { openids: {}, at: 0, count: 0 };
const ROSTER_TTL = 30 * 1000;
const STAFF_MAX = 20;   // 一家店最多 20 个店员，防止列表被灌爆
async function hydrateStaffRoster() {
  if (Date.now() - roster.at < ROSTER_TTL) return;
  roster.at = Date.now();  // 先占位：并发调用不重复查库
  try {
    await ensureCollection(COL.staffs);
    const r = await db.collection(COL.staffs).limit(100).get();
    const ids = {};
    const phones = [];
    let count = 0;
    r.data.forEach(s => {
      if (s.enable === false) return;      // 停用的店员不参与角色判定
      count++;
      if (s.openid) ids[s.openid] = true;
      if (isPhone(s.phone)) phones.push(s.phone);
    });
    // 手机号 → openid：店员在小程序里授权过手机号就能直接认出来
    if (phones.length) {
      const u = await db.collection(COL.users).where({ phone: _.in(phones) }).limit(100).get();
      u.data.forEach(x => { if (x.openid) ids[x.openid] = true; });
    }
    Object.keys(roster.openids).forEach(k => delete roster.openids[k]);
    Object.assign(roster.openids, ids);
    roster.count = count;
  } catch (e) {
    roster.at = 0;  // 查库失败：下次调用重试，不要把空名单缓存 30 秒
  }
}
function roleOf(openid) {
  if (!openid) return '';
  if (adminOpenids().indexOf(openid) > -1) return 'owner';  // 店长优先（同时配在两个名单里按店长算）
  if (staffOpenids().indexOf(openid) > -1) return 'staff';
  if (roster.openids[openid]) return 'staff';               // 店长在小程序内添加的店员
  return phoneRoleCache[openid] || '';                      // 名单里填的是手机号时按当前微信绑定的手机号匹配
}
function isAdmin(openid) { return roleOf(openid) !== ''; }      // 后台任一角色（店长 / 店员）
function isOwner(openid) { return roleOf(openid) === 'owner'; } // 店长专属：营销/设置/会员/桌码/统计/退款
const NO_ADMIN = { ok: false, msg: '无商家权限' };
const NO_OWNER = { ok: false, msg: '仅店长可操作（当前为店员）' };

// ===== 设置密码：营销 / 会员 / 退单退款 保存前二次确认 =====
// 密码来源：云函数环境变量 managePwd（只在云端，顾客端接口永不返回）
// 校验通过后下发 5 分钟短期凭证（HMAC-SHA256 签名，密钥即该密码），敏感接口凭凭证放行：
//   既不把明文密码存在本地缓存，也不用每点一次保存就重输一遍
const PWD_TTL = 5 * 60 * 1000;
function managePwd() { return String(process.env.managePwd || '').trim(); }
function signPwd(openid, exp) {
  return crypto.createHmac('sha256', managePwd()).update(openid + '|' + exp).digest('hex').slice(0, 32);
}
function makePwdToken(openid, exp) { return exp + '.' + signPwd(openid, exp); }
// 返回值 ok=false 时直接作为接口响应返回
function checkPwd(data, openid) {
  const pwd = managePwd();
  // 未配置密码：放行，避免把店主锁在门外（debug.whoami 会提示未配置）
  if (!pwd) return { ok: true, skipped: true };
  const raw = String((data && data.pwdToken) || '');
  if (raw) {
    const idx = raw.indexOf('.');
    const exp = Number(raw.slice(0, idx));
    const sig = raw.slice(idx + 1);
    if (exp > Date.now() && sig && signPwd(openid, exp) === sig) return { ok: true };
  }
  // 也接受直接带明文密码（首次校验 / 老客户端兼容）
  if (String((data && data.managePwd) || '') === pwd) return { ok: true };
  return { ok: false, msg: '设置密码错误或已过期，请重新输入', pwdRequired: true };
}

const COL = {
  store: 'settings', users: 'users', guodi: 'guodi', zones: 'zones', drinks: 'drinks',
  packs: 'packs', banners: 'banners', notices: 'notices', orders: 'orders',
  pointlogs: 'pointlogs', rechargelogs: 'rechargelogs', invites: 'invites', addresses: 'addresses', balancelogs: 'balancelogs',
  payorders: 'payorders', tables: 'tables', extras: 'extras', staffs: 'staffs'
};

function moneyFloor(v) {
  const cents = Math.floor(Math.round(v * 1000) / 10);
  return cents / 100;
}
/* 打包盒单价：未配置时按默认 2 元 / 1 元（与小程序端 PACK_FEE_DEFAULT 一致），商家填 0 = 不收 */
function packPrice(v, d) {
  if (v === undefined || v === null || v === '') return d;
  const n = Number(v);
  return isFinite(n) && n > 0 ? n : 0;
}
/* 打包盒计数（只对自提/外送计费，堂食不收）：
   每口锅 1 个大盒 —— 套餐按 calc.pot 算（双锅套餐 = 2 个）；
   每份米饭 1 个米饭盒 —— 米饭份数 = 锅底「含主食·X 份米饭」的 X + 单点米饭份数（套餐自带米饭不收小盒）。
   与小程序端 utils/util.js 的 packBoxesOf 同口径 */
function packRiceCount(items) {
  let n = 0;
  (items || []).forEach(it => {
    const qty = Number(it.qty) || 0;
    if (it.cat === '锅底') {
      const spec = String(it.spec || '');
      const m = spec.match(/(\d+)\s*份米饭/);
      n += (m ? Number(m[1]) : (/米饭/.test(spec) ? 1 : 0)) * qty;
    } else if (it.cat === '主食' && /米饭/.test(it.name || '')) {
      n += qty;
    }
  });
  return n;
}
function packPotCount(items, packs) {
  let pot = 0;
  (items || []).forEach(it => {
    const qty = Number(it.qty) || 0;
    if (it.cat === '锅底') pot += qty;
    else if (it.cat === '套餐') {
      const p = (packs || []).find(x => x.name === it.name);
      const k = p && p.calc && Number(p.calc.pot) > 0 ? Number(p.calc.pot) : 1;
      pot += k * qty;
    }
  });
  return pot;
}

// 桌号规范化：与小程序端 utils/table.js 的 norm() 同一口径
// 顾客手填「桌 A12」「a 12」都归一到「A12」，商家端列表才不会有十几种写法
function normTable(v) {
  let s = String(v == null ? '' : v).trim();
  s = s.replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
  s = s.replace(/^(桌号|桌位|桌子|桌|table|no\.?)\s*/i, '');
  s = s.replace(/\s+/g, '').replace(/[，,。.；;、:：]+$/g, '');
  s = s.replace(/[^0-9A-Za-z\u4e00-\u9fa5\-]/g, '');
  return s.slice(0, 10).toUpperCase();
}

// 桌号能不能生成小程序码：微信 scene 只支持数字/大小写字母和部分符号（!#$&'()*+,/:;=?@-._~），
// 中文、空格一律不支持。提前拦下来，别让商家看到 -604101 这种天书
const TABLE_NO_QR_OK = /^[0-9A-Za-z_-]{1,10}$/;

// 集合兜底：老环境升级时可能缺新建的集合（如 payorders），
// 首次访问自动补建，避免整条支付链路直接 500。
// 已建过的实例内缓存，命中后不再重复探测。
const colReady = {};
async function ensureCollection(name) {
  if (colReady[name]) return true;
  try {
    await db.collection(name).count();
    colReady[name] = true;
    return true;
  } catch (e) {
    const msg = String((e && (e.errMsg || e.message)) || e);
    if (/-502005|not exist|不存在/i.test(msg)) {
      try { await db.createCollection(name); } catch (e2) { /* 并发下可能已被别人建好 */ }
      colReady[name] = true;
      return true;
    }
    throw e;
  }
}
async function getStore() {
  const r = await db.collection(COL.store).doc('store').get().catch(() => null);
  return r ? r.data : null;
}
// 营销规则默认值：与小程序端 utils/util.js 的 RULES_DEFAULT 保持完全一致。
// 缺字段/商家把某项清空时按默认算，避免 undefined 参与运算变成 NaN 或两边各算一套
const RULES_DEFAULT = {
  earnPerYuan: 1, pointsPerYuan: 100, maxDeductRatio: 50,
  newUserCoupon: 10, // 老字段：三类券没单独配置时作为兜底，兼容旧后台/旧数据
  inviteReward: 5,   // 老客户邀请奖励（元，进余额），0 = 停发
  discount: 88, maxOff: 5, fee: 8, mon: 3, wed: 5, rcOn: false, rcTiers: []
};
// 新人券三类场景：金额、有效期都独立配置（商家后台「设置 → 新人券」）
// 老数据只有 newUserCoupon 一个面额、固定一个月：读取时按场景回落，升级后不会把「0 元停发」变成 10 元
const NEWBIE_SCOPES = [
  { id: 'nb_dine', scope: '堂食', amtKey: 'nbDineAmt', daysKey: 'nbDineDays' },
  { id: 'nb_pick', scope: '自提', amtKey: 'nbPickAmt', daysKey: 'nbPickDays' },
  { id: 'nb_deliver', scope: '外送', amtKey: 'nbDeliverAmt', daysKey: 'nbDeliverDays' }
];
const NEWBIE_COUPON_DEFAULT = 10;
const NEWBIE_COUPON_MAX = 100;
const NEWBIE_DAYS_DEFAULT = 30;
const NEWBIE_DAYS_MAX = 365;
const INVITE_REWARD_MAX = 200;
function clampAmt(v, d) {
  const n = Number(v);
  if (!isFinite(n) || n < 0) return d;
  return Math.min(moneyFloor(n), NEWBIE_COUPON_MAX);
}
function nbAmtOf(rules, s) {
  let v = rules && rules[s.amtKey];
  if (v === undefined || v === null || v === '') v = rules && rules.newUserCoupon;
  if (v === undefined || v === null || v === '') v = NEWBIE_COUPON_DEFAULT;
  return clampAmt(v, NEWBIE_COUPON_DEFAULT);
}
function nbDaysOf(rules, s) {
  const n = Number(rules && rules[s.daysKey]);
  if (!isFinite(n) || n <= 0) return NEWBIE_DAYS_DEFAULT;
  return Math.min(Math.floor(n), NEWBIE_DAYS_MAX);
}
function inviteRewardOf(rules) {
  const n = Number(rules && rules.inviteReward);
  if (!isFinite(n) || n <= 0) return 0;
  return Math.min(moneyFloor(n), INVITE_REWARD_MAX);
}
async function getRules() {
  const r = await db.collection(COL.store).doc('rules').get().catch(() => null);
  const raw = (r && r.data) || {};
  const out = Object.assign({}, RULES_DEFAULT, raw);
  // 水化三类券配置：旧数据没有分类字段时统一跟 newUserCoupon（含 0 = 停发）
  NEWBIE_SCOPES.forEach(s => { out[s.amtKey] = nbAmtOf(raw, s); out[s.daysKey] = nbDaysOf(raw, s); });
  out.inviteReward = inviteRewardOf(raw);
  return out;
}
// 会员是否在有效期内：member 只是「开通过」的标记，到期不会自动置 false，必须以 memberExp 为准
function memberValid(u) {
  if (!u || !u.member) return false;
  if (!u.memberExp) return true;
  return String(u.memberExp) >= dateStrOf(new Date());
}
async function getUser(openid) {
  const r = await db.collection(COL.users).where({ openid }).get();
  return r.data[0] || null;
}
// 以微信 openID 为唯一标识自动创建账号（首次访问静默注册，手机号后续绑定）
async function createUser(openid, data) {
  data = data || {};
  const rules = await getRules();
  // 手机号已绑在别的账号上且对方领过新人券：本账号不再发（同一手机号只算一次新人）
  const blocked = data.phone ? await phoneClaimedByOther(null, data.phone) : false;
  const nbs = blocked ? [] : newbieCoupons(rules);
  const u = {
    openid, phone: data.phone || '', nick: data.nick || '微信用户',
    points: 0, balance: 0, member: false, memberExp: '',
    coupons: nbs.length, invited: 0, code: memberCode(), total: 0,
    couponList: nbs, nbIssued: nbs.length > 0 || blocked, nbBlocked: blocked,
    createTime: nowStr()
  };
  const add = await db.collection(COL.users).add({ data: u });
  // 把 _id 带回对象：调用方随后用 doc(u._id).update 补手机号/补券，缺 _id 会写不进去
  u._id = add && add._id;
  return u;
}
function memberCode() {
  return 'BB' + Math.random().toString(36).slice(2, 6).toUpperCase();
}
// 抵用券发放：从 from 到 until 内的每周一一张 mon 元券、每周三一张 wed 元券（仅对应日期可用）
function buildCoupons(rules, from, until) {
  const list = [], p = n => (n < 10 ? '0' + n : '' + n);
  // 统一换到东八区再取年月日/星期，避免容器时区把日期或星期算偏（周一的券发到周日）
  const toCN = d => {
    const t = d instanceof Date ? d.getTime() : (typeof d === 'number' ? d : Date.now());
    return new Date((isNaN(t) ? Date.now() : t) + 8 * 3600 * 1000);
  };
  const s = toCN(from || new Date());
  const e = toCN(until || new Date(Date.now() + 30 * 86400000));
  const start = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
  const endT = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
  for (let t = start; t <= endT; t += 86400000) {
    const dt = new Date(t);
    const wd = dt.getUTCDay();
    if (wd !== 1 && wd !== 3) continue;
    const amt = wd === 1 ? rules.mon : rules.wed;
    if (!amt || amt <= 0) continue;
    const date = dt.getUTCFullYear() + '-' + p(dt.getUTCMonth() + 1) + '-' + p(dt.getUTCDate());
    list.push({ id: 'c' + (dt.getUTCMonth() + 1) + 'm' + dt.getUTCDate(), amt, wd, date, used: false });
  }
  return list;
}
// 新人券：堂食 / 自提 / 外送 各一张（每张可抵一单），套餐不参与优惠（只抵非套餐商品），每单限用一张
// 金额与有效期（天）按场景独立取商家后台配置：金额 0 = 该场景停发；天数从领取当天起算
function addDaysStr(base, days) {
  const t = (base instanceof Date ? base.getTime() : Number(base) || Date.now()) + (Number(days) || 0) * 86400000;
  return dateStrOf(new Date(t));
}
function newbieCoupons(rules, base) {
  const out = [];
  NEWBIE_SCOPES.forEach(s => {
    const amt = nbAmtOf(rules, s);
    if (!amt) return; // 该场景停发
    out.push({ id: s.id, amt, wd: 0, date: '', exp: addDaysStr(base, nbDaysOf(rules, s)), scope: s.scope, used: false });
  });
  return out;
}
// 同一手机号是否已被别的账号领过新人券（手机号是防「换微信号重复领」的第二道锁）
async function phoneClaimedByOther(openid, phone) {
  if (!phone) return false;
  try {
    const r = await db.collection(COL.users).where({ phone }).get();
    return r.data.some(x => x.openid !== openid && x.nbIssued === true);
  } catch (e) { return false; }
}
// 新人判定：从没付过款的订单，且手机号没被别的账号领过
async function isNewCustomer(u) {
  if (!u || !u.openid) return false;
  try {
    const c = await db.collection(COL.orders).where({ openid: u.openid, paid: true }).count();
    if (c.total > 0) return false;
  } catch (e) { /* 集合还没建：按新人处理，不能因此阻塞登录 */ }
  if (await phoneClaimedByOther(u.openid, u.phone)) return false;
  return true;
}
// 撤销未使用的新人券（手机号撞车时用）：已用掉的不回溯，避免把已经下过单的券又变成负数
function revokeNewbie(u) {
  if (!u) return false;
  const list = u.couponList = u.couponList || [];
  const before = list.length;
  u.couponList = list.filter(c => !(c.wd === 0 && /^nb_/.test(c.id) && !c.used));
  u.coupons = u.couponList.filter(c => !c.used).length;
  u.nbIssued = true;
  u.nbBlocked = true;
  return u.couponList.length !== before;
}
// 发放/迁移：每人只发一次（用掉或过期都不再补发）。
// 老数据只有一张通用 newbie 券：未使用的按各场景当前面额拆成三张，有效期从今天起按后台天数
async function ensureNewbie(u, rules) {
  if (!u) return false;
  const list = u.couponList = u.couponList || [];
  const legacy = list.find(c => c.id === 'newbie');
  if (legacy) {
    list.splice(list.indexOf(legacy), 1);
    if (!legacy.used) {
      NEWBIE_SCOPES.forEach(s => {
        const amt = nbAmtOf(rules, s) || Number(legacy.amt) || 0; // 该场景停发时保留原面额
        if (!amt || list.some(x => x.id === s.id)) return;
        list.push({ id: s.id, amt, wd: 0, date: '', exp: addDaysStr(null, nbDaysOf(rules, s)), scope: s.scope, used: false });
      });
    }
    u.nbIssued = true;
    return true;
  }
  if (u.nbIssued) return false;
  const fresh = newbieCoupons(rules);
  if (!fresh.length) return false; // 三类都停发：先不标记，商家以后开启仍可发
  if (!(await isNewCustomer(u))) {
    u.nbIssued = true; // 老顾客：标记后不再反复查订单
    return true;
  }
  fresh.forEach(c => { if (!list.some(x => x.id === c.id)) list.push(c); });
  u.nbIssued = true;
  return true;
}
// 未使用的新人券面额跟随后台最新配置：后台改成 10 元，老用户手里的 5 元券不会继续显示 5 元
// 已使用的不动（订单已经按当时面额结算过）；有效期不随配置变动而延长
function syncNewbie(u, rules) {
  if (!u) return false;
  let changed = false;
  (u.couponList || []).forEach(c => {
    if (c.used || !/^nb_/.test(c.id)) return;
    const s = NEWBIE_SCOPES.find(x => x.id === c.id);
    if (!s) return;
    const amt = nbAmtOf(rules, s);
    if (amt > 0 && c.amt !== amt) { c.amt = amt; changed = true; }
  });
  return changed;
}
// 会员券持续补发：会员有效期内，每个生效周期覆盖未来一个月（至多到会员到期日）的周一/周三券，保留已用标记
function ensureCoupons(rules, u) {
  if (!u.member || !u.memberExp) return false;
  const today = dateStrOf(new Date());
  if (u.memberExp < today) return false;
  const list = u.couponList = u.couponList || [];
  const end = new Date(); end.setDate(end.getDate() + 30);
  const exp = new Date(u.memberExp.replace(/-/g, '/'));
  if (exp < end) end.setTime(exp.getTime());
  let changed = false;
  buildCoupons(rules, new Date(), end).forEach(c => { if (!list.some(x => x.id === c.id)) { list.push(c); changed = true; } });
  return changed;
}
function dateStrOf(d) {
  // 同样按东八区取日期，否则 0:00~8:00 之间会被算成前一天（会员券的周一/周三判定会错）
  const t = (d instanceof Date ? d.getTime() : new Date(d).getTime()) + 8 * 3600 * 1000;
  const x = new Date(isNaN(t) ? Date.now() + 8 * 3600 * 1000 : t);
  const p = n => (n < 10 ? '0' + n : '' + n);
  return x.getUTCFullYear() + '-' + p(x.getUTCMonth() + 1) + '-' + p(x.getUTCDate());
}
// 配菜条目查所属分区：优先 zone 字段，其次从规格「X元区/份」解析，最后按菜名全库反查（兼容老订单 zone=0）
function findZone(zones, it) {
  const matchName = v => (typeof v === 'string' ? v : v.name) === it.name;
  let z = zones.find(x => x.zone === it.zone);
  if (!z) z = zones.find(x => x.zone === (parseInt(it.spec, 10) || -1));
  if (!z) z = zones.find(x => (x.items || []).some(matchName));
  return z;
}

/* ======================= 支付与结算 =======================
 * 资金三条链路：订单（order）/ 会员（member）/ 充值（recharge）
 * 统一走 payorders 支付流水：pay.create 建单 → 前端 wx.requestPayment → 微信回调本函数 → 结算
 * 结算必须幂等：微信回调会重试（最长两天），同一支付单只允许发放一次
 */

// 云函数容器时区不确定（可能是 UTC），toLocaleString 会输出错的时间。
// 一律按东八区（北京时间）手工换算：epoch + 8h 后用 getUTC* 取值。
function fmtTime(ts) {
  const t = Number(ts);
  const d = new Date((isNaN(t) ? Date.now() : t) + 8 * 3600 * 1000);
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' +
    p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
}
function nowStr() { return fmtTime(Date.now()); }
function newPayNo() {
  return 'P' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
}
// 同一笔订单重复发起支付时复用同一 outTradeNo（同单号同金额微信返回同一 prepay_id，天然幂等，避免重复扣款）
function outTradeNoOf(bizType, bizNo, balanceUse) {
  if (bizType === 'order') return String(bizNo) + (balanceUse > 0 ? 'X' + Math.round(balanceUse * 100) : '');
  return 'P' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 8).toUpperCase();
}

// 会员开通/续期（含会员券补发）—— 支付成功后调用
async function grantMember(openid) {
  const u = await getUser(openid);
  if (!u) throw new Error('用户不存在');
  const rules = await getRules();
  const base = (u.member && u.memberExp) ? new Date(u.memberExp.replace(/-/g, '/')) : new Date();
  base.setDate(base.getDate() + 30);
  const p = n => (n < 10 ? '0' + n : '' + n);
  const exp = base.getFullYear() + '-' + p(base.getMonth() + 1) + '-' + p(base.getDate());
  const cap = new Date(); cap.setDate(cap.getDate() + 30);
  const until = base < cap ? base : cap;
  const list = u.couponList = u.couponList || [];
  await ensureNewbie(u, rules); // 存量用户补发新人券（每人只发一次）
  buildCoupons(rules, new Date(), until).forEach(c => { if (!list.some(x => x.id === c.id)) list.push(c); });
  await db.collection(COL.users).doc(u._id).update({ data: { member: true, memberExp: exp, couponList: list, nbIssued: !!u.nbIssued } });
  return { memberExp: exp, fee: rules.fee };
}

// 余额充值到账（含档位赠送）—— 支付成功后调用，金额以服务端档位为准
async function grantRecharge(openid, pay) {
  const rules = await getRules();
  const tier = (rules.rcTiers || []).find(t => Number(t.r) === Number(pay));
  const gift = rules.rcOn && tier ? Number(tier.g) || 0 : 0;
  await db.collection(COL.users).where({ openid }).update({ data: { balance: _.inc(pay + gift) } });
  await db.collection(COL.rechargelogs).add({ data: { openid, pay, gift, time: nowStr() } });
  return { gift };
}

// 订单支付成功后的结算：核销券 + 扣积分 + 累计消费 + 返积分
// 所有「花钱才该给的东西」都放在这里，未支付订单不再预扣
// 注意：老带新的 5 元奖励不在这里发 —— 要等新人首单「已完成」（见 grantInviteReward）
async function settleOrder(order) {
  if (!order) return;
  const rules = await getRules();
  const u = await getUser(order.openid);
  if (!u) return;

  // 抢占：只有 paid 从 false 改成 true 的那一次才发放，回调重试/并发都不会重复发钱
  const claim = await db.collection(COL.orders).where({ _id: order._id, paid: false })
    .update({ data: { paid: true, settling: true, payTime: Date.now() } });
  if (!claim.stats || !claim.stats.updated) return;

  // 1) 核销抵用券（下单时只记录 couponId，支付成功才真正打标记）
  const upd = {};
  if (order.couponId) {
    const list = (u.couponList || []).map(c => c.id === order.couponId ? Object.assign({}, c, { used: true }) : c);
    upd.couponList = list;
  }
  // 2) 积分：获得 - 抵扣，结果不允许为负
  const perYuan = rules.pointsPerYuan || 100;
  const earned = Math.round((order.total || 0) * (rules.earnPerYuan || 1));
  const usedPoints = Math.round((order.deduct || 0) * perYuan);
  upd.points = Math.max(0, (u.points || 0) + earned - usedPoints);
  upd.total = moneyFloor((u.total || 0) + (order.total || 0));
  await db.collection(COL.users).doc(u._id).update({ data: upd });

  if (earned > 0) await db.collection(COL.pointlogs).add({ data: { openid: order.openid, delta: earned, reason: '下单消费获得 · ' + order.no, time: order.time } });
  if (usedPoints > 0) await db.collection(COL.pointlogs).add({ data: { openid: order.openid, delta: -usedPoints, reason: '积分抵扣 · ' + order.no, time: order.time } });

  // 3) 下线消费，上线享受同等积分
  if (u.inviter && earned > 0) {
    const up = await db.collection(COL.users).where({ openid: u.inviter }).get();
    if (up.data[0]) {
      await db.collection(COL.users).doc(up.data[0]._id).update({ data: { points: _.inc(earned) } });
      await db.collection(COL.pointlogs).add({ data: { openid: u.inviter, delta: earned, reason: '下线消费返积分 · 订单' + order.no, time: order.time } });
    }
  }
  // 4) 首单邀请奖励：等订单「已完成」才发（原 100 积分奖励已取消，改为余额，见 grantInviteReward）

  // 5) 订单转「待接单」，进入商家视野
  await db.collection(COL.orders).doc(order._id).update({
    data: { payType: order.payType || '微信支付', status: '待接单', settling: false }
  });
}

// 老带新：新人首单「已完成」后，给邀请人发余额奖励（后台可配，0 = 停发）
// 只在商家把订单状态改成「已完成」时触发；已发放 / 发放中的邀请记录直接跳过，重复点不会重复到账
async function grantInviteReward(order) {
  if (!order || !order.paid) return;
  const u = await getUser(order.openid);
  if (!u || !u.inviter) return;
  const inv = await db.collection(COL.invites).where({ inviteeOpenid: order.openid }).get();
  const rec = inv.data[0];
  if (!rec || rec.status === '已发放' || rec.status === '发放中') return;
  // 抢占：把状态从原值改成「发放中」成功的那一次才发钱（并发/重复调用只有一次生效）
  const claim = await db.collection(COL.invites).where({ _id: rec._id, status: rec.status })
    .update({ data: { status: '发放中' } });
  if (!claim.stats || !claim.stats.updated) return;
  const rules = await getRules();
  const amt = inviteRewardOf(rules);
  if (amt > 0) {
    await db.collection(COL.users).where({ openid: rec.inviterOpenid }).update({ data: { balance: _.inc(amt), invited: _.inc(1) } });
    await db.collection(COL.balancelogs).add({ data: { openid: rec.inviterOpenid, delta: amt, reason: '邀请好友首单完成 · 订单' + order.no, method: '邀请奖励', time: nowStr() } });
  } else {
    await db.collection(COL.users).where({ openid: rec.inviterOpenid }).update({ data: { invited: _.inc(1) } });
  }
  await db.collection(COL.invites).doc(rec._id).update({
    data: { status: '已发放', rewardAmt: amt, reward: amt > 0 ? amt + '元余额' : '无', time: nowStr() }
  });
  await db.collection(COL.users).doc(u._id).update({ data: { firstDone: true } });
}

// 首单退款：撤回已发的邀请奖励（避免「下单 → 完成 → 领 5 元 → 退款」套利）
// 余额已被花掉时只扣到 0，不把邀请人扣成负数；邀请记录置「已撤销」，好友之后再完成订单仍可正常拿到奖励
async function revokeInviteReward(order) {
  if (!order) return;
  const inv = await db.collection(COL.invites).where({ inviteeOpenid: order.openid }).get();
  const rec = inv.data[0];
  if (!rec || rec.status !== '已发放' || !(Number(rec.rewardAmt) > 0)) return;
  const amt = moneyFloor(Number(rec.rewardAmt));
  const up = await db.collection(COL.users).where({ openid: rec.inviterOpenid }).get();
  if (up.data[0]) {
    const take = Math.min(amt, Math.max(0, Number(up.data[0].balance) || 0));
    await db.collection(COL.users).doc(up.data[0]._id).update({ data: { balance: _.inc(-take), invited: _.inc(-1) } });
    await db.collection(COL.balancelogs).add({ data: {
      openid: rec.inviterOpenid, delta: -take, reason: '邀请奖励撤销（好友订单退款）· ' + order.no, method: '邀请奖励', time: nowStr()
    } });
  }
  await db.collection(COL.invites).doc(rec._id).update({ data: { status: '已撤销', rewardAmt: 0, reward: '已撤销' } });
  const u = await getUser(order.openid);
  if (u) await db.collection(COL.users).doc(u._id).update({ data: { firstDone: false } });
}

// 按支付流水发放对应业务
async function settlePayorder(po) {
  if (!po) return;
  if (po.bizSettled) return; // 已发放过，重试直接跳过（会员/充值是加钱操作，必须防重）
  if (po.bizType === 'order') {
    const o = await db.collection(COL.orders).where({ no: po.bizNo }).get().then(r => r.data[0]);
    if (o && !o.paid) {
      o.payType = po.balanceUse > 0 ? (po.balanceUse >= o.total ? '余额支付' : '余额+微信支付') : '微信支付';
      await settleOrder(o);
    }
  } else if (po.bizType === 'member') {
    await grantMember(po.openid);
  } else if (po.bizType === 'recharge') {
    await grantRecharge(po.openid, po.amount);
  }
  if (po._id) await db.collection(COL.payorders).doc(po._id).update({ data: { bizSettled: true } }).catch(() => {});
}

// 微信支付结果回调：进入本函数时 event 里没有 action，必须在路由之前拦截
function isPayNotify(ev) {
  return !!(ev && !ev.action && (ev.returnCode || ev.resultCode || ev.outTradeNo));
}

async function handlePayNotify(ev) {
  // 必须返回 { errcode: 0 }，否则微信会当作回调失败重试（最长两天）
  const OK = { errcode: 0, errmsg: 'OK' };
  try {
    if (ev.returnCode !== 'SUCCESS' || ev.resultCode !== 'SUCCESS') return OK;
    const outTradeNo = String(ev.outTradeNo || '');
    if (!outTradeNo) return OK;
    await ensureCollection(COL.payorders);
    const po = await db.collection(COL.payorders).where({ outTradeNo }).get().then(r => r.data[0]);
    if (!po) return OK; // 非本系统支付单，忽略

    // 金额校验：防止篡改/串单
    const fee = Math.round(Number(ev.totalFee) || 0);
    if (fee !== Math.round(po.amount * 100)) {
      await db.collection(COL.payorders).doc(po._id).update({ data: { status: '金额异常', notifyFee: fee, transactionId: ev.transactionId || '' } });
      return OK;
    }
    if (po.status === '已支付') return OK;

    // 抢占式置为「处理中」：并发重复回调只有一个能抢到
    const claim = await db.collection(COL.payorders)
      .where({ _id: po._id, status: _.in(['待支付', '处理中']) })
      .update({ data: { status: '处理中', transactionId: ev.transactionId || '', payTime: Date.now() } });
    if (!claim.stats || !claim.stats.updated) {
      // 已被另一次回调处理：已支付直接放过，处理中则等对方完成
      return OK;
    }

    try {
      await settlePayorder(po);
      await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已支付' } });
    } catch (e) {
      // 结算失败：退回待支付并返回非 0，让微信重试（结算本身是幂等的，重试安全）
      await db.collection(COL.payorders).doc(po._id).update({ data: { status: '待支付', settleError: String(e.message || e) } });
      return { errcode: 1, errmsg: 'settle failed' };
    }
    return OK;
  } catch (e) {
    return { errcode: 1, errmsg: String(e.message || e) };
  }
}

// 超时未支付订单清理：置为已取消，并退回已扣的余额部分
async function sweepExpired(openid) {
  await ensureCollection(COL.payorders);
  const now = Date.now();
  const r = await db.collection(COL.orders).where({ openid, paid: false, status: '待支付' }).limit(50).get();
  for (const o of r.data) {
    if (!o.expiredAt || o.expiredAt > now) continue;
    // 关闭对应的未支付支付单（微信侧 5 分钟内关不掉属正常，这里只做本地状态）
    const pos = await db.collection(COL.payorders).where({ bizType: 'order', bizNo: o.no, status: '待支付' }).get();
    for (const po of pos.data) {
      if (po.balanceUse > 0) {
        await db.collection(COL.users).where({ openid }).update({ data: { balance: _.inc(po.balanceUse) } });
        await db.collection(COL.balancelogs).add({ data: { openid, delta: po.balanceUse, reason: '订单超时退回 · ' + o.no, method: '余额退回', time: nowStr() } });
      }
      await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已关闭' } });
      if (PAY.ENABLED) await wxpay.closeOrder(po.outTradeNo).catch(() => {});
    }
    await db.collection(COL.orders).doc(o._id).update({ data: { status: '已取消', cancelReason: '超时未支付' } });
  }
}

// 统一发起支付：订单 / 会员 / 充值
// 返回 { settled:true } = 无需调起微信（纯余额或模拟支付，已直接到账）
// 返回 { payment }    = 前端需 wx.requestPayment，结果以回调/查单为准
async function doPayCreate(openid, data) {
  data = data || {};
  await ensureCollection(COL.payorders);
  const u = await getUser(openid);
  if (!u) return { ok: false, msg: '请先登录' };
  const rules = await getRules();
  const bizType = data.bizType;
  let amount = 0, bizNo = '', body = '', balanceUse = 0, orderTotal = 0;

  if (bizType === 'order') {
    await sweepExpired(openid);
    const o = await db.collection(COL.orders).where({ no: data.no, openid }).get().then(r => r.data[0]);
    if (!o) return { ok: false, msg: '订单不存在' };
    if (o.paid) return { ok: false, msg: '订单已支付' };
    if (o.status === '已取消') return { ok: false, msg: '订单已取消，请重新下单' };
    bizNo = o.no; orderTotal = moneyFloor(o.total);
    balanceUse = Math.min(moneyFloor(Number(data.useBalance) || 0), orderTotal);
    amount = moneyFloor(orderTotal - balanceUse);
    body = '辣想想啵啵鱼-' + o.no;
  } else if (bizType === 'member') {
    amount = moneyFloor(Number(rules.fee) || 0);
    if (amount <= 0) return { ok: false, msg: '会员费未配置' };
    bizNo = openid; body = '辣想想啵啵鱼-会员开通';
  } else if (bizType === 'recharge') {
    amount = moneyFloor(Number(data.pay) || 0);
    if (amount < 1) return { ok: false, msg: '充值金额不合法' };
    bizNo = openid; body = '辣想想啵啵鱼-余额充值';
  } else {
    return { ok: false, msg: '未知支付类型' };
  }

  const outTradeNo = outTradeNoOf(bizType, bizNo, balanceUse);

  // 清理同一业务下金额已变化的旧支付单，并把已扣的余额退回，避免重复扣款
  const olds = (await db.collection(COL.payorders).where({ openid, bizType, bizNo, status: '待支付' }).get()).data;
  let reuse = null, carried = 0;
  for (const po of olds) {
    if (po.outTradeNo === outTradeNo && moneyFloor(po.amount) === amount) { reuse = po; carried = Number(po.balanceUse) || 0; continue; }
    if (po.balanceUse > 0) {
      await db.collection(COL.users).where({ openid }).update({ data: { balance: _.inc(po.balanceUse) } });
      await db.collection(COL.balancelogs).add({ data: { openid, delta: po.balanceUse, reason: '改支付方式退回 · ' + po.bizNo, method: '余额退回', time: nowStr() } });
    }
    await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已关闭' } });
    if (PAY.ENABLED && po.outTradeNo) await wxpay.closeOrder(po.outTradeNo).catch(() => {});
  }

  // 余额部分：发起微信支付前先冻结扣减（微信侧只收差额），未支付超时会退回
  let deducted = 0;
  if (balanceUse > carried) {
    deducted = moneyFloor(balanceUse - carried);
    const pu = await getUser(openid);
    if ((Number(pu.balance) || 0) < deducted) return { ok: false, msg: '余额不足，请改选微信支付' };
    await db.collection(COL.users).doc(pu._id).update({ data: { balance: _.inc(-deducted) } });
    await db.collection(COL.balancelogs).add({ data: { openid, delta: -deducted, reason: (bizType === 'order' ? '订单支付 · ' : '支付 · ') + bizNo, method: '余额支付', time: nowStr() } });
  }

  // 支付流水
  let po = reuse;
  if (!po) {
    const doc = {
      no: newPayNo(), outTradeNo, bizType, bizNo, openid,
      amount, orderTotal, balanceUse: balanceUse,
      status: '待支付', transactionId: '', createTime: Date.now(), expireAt: Date.now() + PAY_TIMEOUT
    };
    const add = await db.collection(COL.payorders).add({ data: doc });
    po = Object.assign({ _id: add._id }, doc);
  } else if (deducted > 0) {
    await db.collection(COL.payorders).doc(po._id).update({ data: { balanceUse } });
    po.balanceUse = balanceUse;
  }

  // 无需调起微信：纯余额支付 / 模拟支付模式
  if (!PAY.ENABLED || amount <= 0) {
    await db.collection(COL.payorders).doc(po._id).update({ data: { status: '处理中', payTime: Date.now() } });
    await settlePayorder(po);
    await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已支付', payTime: Date.now(), mock: !PAY.ENABLED } });
    if (bizType === 'order') await db.collection(COL.orders).where({ no: bizNo }).update({ data: { balanceUse: po.balanceUse } });
    return { ok: true, settled: true, payNo: po.no, amount, user: await getUser(openid) };
  }

  try {
    const payment = await wxpay.unifiedOrder({ outTradeNo, amount, body, openid });
    return { ok: true, payNo: po.no, outTradeNo, amount, payment };
  } catch (e) {
    // 下单失败：把刚扣的余额退回，支付单关闭，避免钱扣了却拿不到支付参数
    if (deducted > 0) {
      await db.collection(COL.users).where({ openid }).update({ data: { balance: _.inc(deducted) } });
      await db.collection(COL.balancelogs).add({ data: { openid, delta: deducted, reason: '发起支付失败退回 · ' + bizNo, method: '余额退回', time: nowStr() } });
      await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已关闭', balanceUse: 0 } });
    }
    return { ok: false, msg: e.message || '发起支付失败' };
  }
}

// 取消订单：仅未支付可取消，关闭支付单并退回已扣余额
async function cancelOrder(openid, no) {
  await ensureCollection(COL.payorders);
  const o = await db.collection(COL.orders).where({ no, openid }).get().then(r => r.data[0]);
  if (!o) return { ok: false, msg: '订单不存在' };
  if (o.paid) return { ok: false, msg: '已支付订单不能取消' };
  if (o.status === '已取消') return { ok: true };
  const pos = (await db.collection(COL.payorders).where({ openid, bizType: 'order', bizNo: no, status: _.in(['待支付', '处理中']) }).get()).data;
  for (const po of pos) {
    if (po.balanceUse > 0) {
      await db.collection(COL.users).where({ openid }).update({ data: { balance: _.inc(po.balanceUse) } });
      await db.collection(COL.balancelogs).add({ data: { openid, delta: po.balanceUse, reason: '取消订单退回 · ' + no, method: '余额退回', time: nowStr() } });
    }
    await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已关闭' } });
    if (PAY.ENABLED && po.outTradeNo) await wxpay.closeOrder(po.outTradeNo).catch(() => {});
  }
  await db.collection(COL.orders).doc(o._id).update({ data: { status: '已取消', cancelReason: '用户取消' } });
  return { ok: true };
}

/*
 * 退款：已支付订单原路退回
 *   - 微信部分：cloudPay.refund 退回原支付账户
 *   - 余额部分：直接加回余额并记流水
 *   - 积分/券：扣回本单获得的积分、退还抵扣的积分、券恢复未使用
 * 幂等：refunding 抢占 + status 已退款直接返回，重复点击/并发不会退两次
 */
async function refundOrder(openid, no, byAdmin) {
  await ensureCollection(COL.payorders);
  const o = await db.collection(COL.orders).where(byAdmin ? { no } : { no, openid }).get().then(r => r.data[0]);
  if (!o) return { ok: false, msg: '订单不存在' };
  if (o.status === '已退款') return { ok: true, already: true, msg: '该订单已退款' };
  if (!o.paid) return { ok: false, msg: '未支付的订单无需退款，直接取消即可' };
  // 用户自助退款只在商家接单前；接单后出餐成本已产生，必须商家操作
  if (!byAdmin && ['制作中', '待取餐', '配送中', '已完成'].indexOf(o.status) > -1) {
    return { ok: false, msg: '商家已接单，请联系商家退款' };
  }
  if (o.refunding && Date.now() - Number(o.refundingAt || 0) < 60000) return { ok: false, msg: '退款处理中，请稍后刷新' };

  // 乐观锁：状态没变才算抢到（退款成功后状态会变成「已退款」，并发第二次抢不到）
  const claim = await db.collection(COL.orders).where({ _id: o._id, status: o.status })
    .update({ data: { refunding: true, refundingAt: Date.now() } });
  if (!claim.stats || !claim.stats.updated) return { ok: false, msg: '退款处理中，请稍后刷新' };

  const pos = (await db.collection(COL.payorders)
    .where({ bizType: 'order', bizNo: no, status: '已支付' }).get()).data;
  let wxRefunded = 0, balanceRefund = 0;
  try {
    if (!pos.length) {
      // 没有支付流水（极老的数据）：只能按支付方式粗略处理，微信支付的退不了
      if (o.payType === '余额支付') {
        balanceRefund = moneyFloor(o.total);
        await db.collection(COL.users).doc((await getUser(o.openid))._id).update({ data: { balance: _.inc(balanceRefund) } });
        await db.collection(COL.balancelogs).add({ data: { openid: o.openid, delta: balanceRefund, reason: '订单退款 · ' + no, method: '余额退回', time: nowStr() } });
      } else {
        throw new Error('找不到该订单的支付流水，无法自动退款（请到微信支付商户平台手动退款）');
      }
    }
    for (const po of pos) {
      // 微信部分原路退回；余额支付/模拟支付没有微信流水，跳过
      if (po.transactionId && Number(po.amount) > 0 && PAY.ENABLED && !po.mock) {
        const r = await wxpay.refund({
          outTradeNo: po.outTradeNo, total: po.amount, refund: po.amount,
          // 退款单号固定：重复调用微信侧天然幂等，不会退两笔
          outRefundNo: po.outTradeNo + 'R'
        });
        const okRefund = r && (r.resultCode === 'SUCCESS' || r.returnCode === 'SUCCESS' && r.resultCode !== 'FAIL');
        if (!okRefund) {
          const desc = String((r && (r.errCodeDes || r.returnMsg || r.errCode)) || '未知错误');
          const tip = /NOAUTH|权限|未开通|refund.*auth/i.test(desc)
            ? '（微信支付商户平台 → 产品中心 → 我的产品，开通「退款」权限后再试）' : '';
          throw new Error('微信退款失败：' + desc + tip);
        }
        wxRefunded = moneyFloor(wxRefunded + Number(po.amount || 0));
      }
      if (Number(po.balanceUse) > 0) {
        await db.collection(COL.users).where({ openid: po.openid }).update({ data: { balance: _.inc(Number(po.balanceUse)) } });
        await db.collection(COL.balancelogs).add({ data: {
          openid: po.openid, delta: Number(po.balanceUse), reason: '订单退款 · ' + no, method: '余额退回', time: nowStr()
        } });
        balanceRefund = moneyFloor(balanceRefund + Number(po.balanceUse));
      }
      await db.collection(COL.payorders).doc(po._id).update({ data: { status: '已退款', refundTime: Date.now() } });
    }
  } catch (e) {
    // 退款失败：解锁，让用户可以重试；微信侧失败通常需要商户平台介入
    await db.collection(COL.orders).doc(o._id).update({ data: { refunding: false, refundError: String(e.message || e) } });
    return { ok: false, msg: e.message || '退款失败' };
  }

  // 积分与券回滚（不追求分币精确，按本单金额反算）
  const rules = await getRules();
  const u = await getUser(o.openid);
  if (u) {
    const perYuan = rules.pointsPerYuan || 100;
    const earned = Math.round((o.total || 0) * (rules.earnPerYuan || 1));
    const usedPoints = Math.round((o.deduct || 0) * perYuan);
    const upd = {
      points: Math.max(0, (u.points || 0) - earned + usedPoints),
      total: moneyFloor(Math.max(0, (u.total || 0) - (o.total || 0)))
    };
    if (o.couponId) upd.couponList = (u.couponList || []).map(c => c.id === o.couponId ? Object.assign({}, c, { used: false }) : c);
    await db.collection(COL.users).doc(u._id).update({ data: upd });
    if (earned > 0) await db.collection(COL.pointlogs).add({ data: { openid: o.openid, delta: -earned, reason: '订单退款扣回积分 · ' + no, time: nowStr() } });
    if (usedPoints > 0) await db.collection(COL.pointlogs).add({ data: { openid: o.openid, delta: usedPoints, reason: '退款退回抵扣积分 · ' + no, time: nowStr() } });
  }

  const refundAmount = moneyFloor(wxRefunded + balanceRefund) || moneyFloor(o.total);
  await db.collection(COL.orders).doc(o._id).update({ data: {
    status: '已退款', refunding: false, refundTime: Date.now(), refundAmount,
    refundWx: wxRefunded, refundBalance: balanceRefund, refundBy: byAdmin ? '商家' : '用户'
  } });
  // 邀请奖励跟着撤：只有首单已完成且奖励已到账才有记录，普通退款是空操作
  await revokeInviteReward(o);
  return { ok: true, refundAmount, wxRefunded, balanceRefund, user: await getUser(o.openid) };
}

// ===== 桌码：小程序码生成 =====
// scene 只能是 32 字符内的自定义串，这里固定 t=桌号，点餐页启动时解析（见 miniprogram/app.js）
// 生成后上传云存储并缓存 fileID 到 tables 表，同一桌只生成一次
const TABLE_QR_PAGE = 'pages/menu/index';
async function makeTableQr(no) {
  if (!cloud.openapi || !cloud.openapi.wxacode || !cloud.openapi.wxacode.getUnlimited) {
    throw new Error('当前云函数版本不支持生成小程序码，请升级 wx-server-sdk 或改用控制台生成');
  }
  if (!TABLE_NO_QR_OK.test(no)) {
    throw new Error('桌号「' + no + '」不能生成小程序码：微信只支持字母、数字、下划线、短横线（如 A1、B12），不支持中文或空格');
  }
  // 开发/体验版调试：云函数环境变量 TABLE_QR_ENV=trial（或 develop）；不配默认正式版 release
  const envVersion = String(process.env.TABLE_QR_ENV || 'release');
  const scene = 't=' + no;
  if (scene.length > 32) throw new Error('桌号过长（scene 上限 32 字符）');
  const r = await cloud.openapi.wxacode.getUnlimited({
    scene,
    page: TABLE_QR_PAGE,
    checkPath: false, // 不校验页面是否已发布，避免未上线时一直报 41030
    envVersion,
    width: 430
  });
  const buf = r && (r.buffer || (r.data && r.data.buffer));
  if (!buf) throw new Error(JSON.stringify(r || {}));
  const up = await cloud.uploadFile({ cloudPath: 'qrcode/table_' + no + '.png', fileContent: buf });
  // 除了 fileID，也把图片内容带回去：客户端读云存储常被存储权限规则拦住（云函数上传的文件没有 openid 归属），
  // 前端拿到 base64 直接写本地文件，预览/保存都不再依赖 downloadFile
  return { fileID: up.fileID, base64: Buffer.from(buf).toString('base64') };
}

// ===== 邀请码：小程序码生成 =====
// 和桌码同一套云调用能力（config.json 已声明 wxacode.getUnlimited），scene = i=邀请码
// 顾客扫码 → 首页 onLoad 解析 scene → invite.bind，与分享链接同一条绑定链路
const INVITE_QR_PAGE = 'pages/home/index';
async function makeInviteQr(code) {
  if (!cloud.openapi || !cloud.openapi.wxacode || !cloud.openapi.wxacode.getUnlimited) {
    throw new Error('当前云函数版本不支持生成小程序码，请升级 wx-server-sdk 或在后台重新部署');
  }
  if (!/^[A-Za-z0-9]{4,16}$/.test(String(code || ''))) throw new Error('邀请码格式异常，无法生成小程序码');
  const scene = 'i=' + code;
  // 开发/体验版调试：云函数环境变量 INVITE_QR_ENV=trial（或 develop），未配沿用 TABLE_QR_ENV，默认正式版
  const envVersion = String(process.env.INVITE_QR_ENV || process.env.TABLE_QR_ENV || 'release');
  const r = await cloud.openapi.wxacode.getUnlimited({
    scene,
    page: INVITE_QR_PAGE,
    checkPath: false, // 不校验页面是否已发布，避免未上线时一直报 41030
    envVersion,
    width: 430
  });
  const buf = r && (r.buffer || (r.data && r.data.buffer));
  if (!buf) throw new Error(JSON.stringify(r || {}));
  const up = await cloud.uploadFile({ cloudPath: 'qrcode/invite_' + code + '.png', fileContent: buf });
  return { fileID: up.fileID, base64: Buffer.from(buf).toString('base64') };
}

// 老数据只有 fileID 时的兜底：服务端自己读云存储（不受客户端权限规则影响）再转 base64
async function qrBase64Of(fileID) {
  if (!fileID) return '';
  try {
    const f = await cloud.downloadFile({ fileID });
    const buf = f && f.fileContent;
    return buf ? Buffer.from(buf).toString('base64') : '';
  } catch (e) {
    console.warn('[qr] 读取已生成桌码失败', fileID, e && (e.errMsg || e.message));
    return '';
  }
}

exports.main = async (event) => {
  // 支付结果回调走这里：微信侧调用不带 action，必须最先拦截，否则会落到 default 分支
  if (isPayNotify(event)) return handlePayNotify(event);

  const { OPENID } = cloud.getWXContext();
  const { action, data = {} } = event;

  try {
    // 店长 / 店员名单里填手机号时，先解析成 openid（有 5 分钟缓存，未配手机号时零开销）
    await hydratePhoneRoles();
    // 店长在小程序内添加的店员（集合 staffs，30 秒缓存）
    await hydrateStaffRoster();
    switch (action) {

    /* ================= 用户 ================= */
    case 'user.login': {
      let u = await getUser(OPENID);
      if (!u) {
        // openID 唯一标识：无账号则自动创建
        u = await createUser(OPENID, data);
      } else if (data.phone && !u.phone) {
        u.phone = data.phone; // 首次授权手机号：补齐资料
        // 手机号撞车（同一号码已领过新人券）→ 撤销本账号未使用的新人券；否则按新人规则补发
        if (await phoneClaimedByOther(u.openid, u.phone)) revokeNewbie(u);
        else await ensureNewbie(u, await getRules());
        const list = u.couponList = u.couponList || [];
        u.coupons = list.filter(c => !c.used).length;
        await db.collection(COL.users).doc(u._id).update({ data: { phone: u.phone, coupons: u.coupons, couponList: list, nbIssued: !!u.nbIssued, nbBlocked: !!u.nbBlocked } });
        roster.at = 0;  // 刚补上手机号：店员管理里可能正好是这个号，下次调用重新解析
      }
      return { ok: true, user: u, isAdmin: isAdmin(OPENID), role: roleOf(OPENID) };
    }
    case 'user.bindPhone': {
      // 首次授权绑定：手机号（微信 getPhoneNumber 云端 getOpenData 解密）+ 昵称
      let phone = '';
      if (data.cloudID) {
        const od = await cloud.getOpenData({ list: [data.cloudID] }).catch(() => null);
        phone = (od && od.list && od.list[0] && od.list[0].data && od.list[0].data.phoneNumber) || '';
        if (!phone) return { ok: false, msg: '手机号解析失败，请重试' };
      } else if (/^1\d{10}$/.test(String(data.phone || ''))) {
        phone = data.phone; // 降级通道（演示模式/无 cloudID 时由客户端传明文）
      } else {
        return { ok: false, msg: '未获取到手机号授权' };
      }
      let u = await getUser(OPENID);
      if (!u) u = await createUser(OPENID, {});
      u.phone = phone;
      if (data.nick) u.nick = String(data.nick).slice(0, 20);
      // 绑定手机号是防重复领的关键一步：同号码已被别的账号领过 → 撤销本账号未使用的新人券
      if (await phoneClaimedByOther(OPENID, phone)) revokeNewbie(u);
      else await ensureNewbie(u, await getRules());
      const list = u.couponList = u.couponList || [];
      u.coupons = list.filter(c => !c.used).length;
      const upd = { phone, coupons: u.coupons, couponList: list, nbIssued: !!u.nbIssued, nbBlocked: !!u.nbBlocked };
      if (data.nick) upd.nick = u.nick;
      await db.collection(COL.users).doc(u._id).update({ data: upd });
      // 名单里配的是手机号时：刚绑完手机号立即重算一次，店员当次就能拿到身份（不用等 5 分钟缓存）
      if (phoneRoleEntries().length) { phoneRoleAt = 0; await hydratePhoneRoles(); }
      // 店员管理（staffs 集合）里如果正好是这个手机号，也要立刻认出来（不用等 30 秒）
      roster.at = 0;
      await hydrateStaffRoster();
      return { ok: true, user: u, isAdmin: isAdmin(OPENID), role: roleOf(OPENID) };
    }
    case 'user.get': {
      let u = await getUser(OPENID);
      if (!u) u = await createUser(OPENID, data); // 首次访问自动建号，返回新账号信息
      let ch = false;
      if (u) {
        const rules = await getRules();
        // 新人券（三类场景各自金额/有效期）补发 + 会员券按生效周期补发
        if (await ensureNewbie(u, rules)) ch = true;
        if (syncNewbie(u, rules)) ch = true; // 后台改面额后，未使用的券同步
        if (ensureCoupons(rules, u)) ch = true;
        if (ch) await db.collection(COL.users).doc(u._id).update({ data: { couponList: u.couponList, coupons: (u.couponList || []).filter(c => !c.used).length, nbIssued: !!u.nbIssued, nbBlocked: !!u.nbBlocked } });
      }
      return { ok: true, user: u, isAdmin: isAdmin(OPENID), role: roleOf(OPENID) };
    }
    case 'user.buyMember': {
      // 兼容旧调用：仅模拟支付模式下允许直接开通，避免客户端绕过支付白嫖会员
      if (PAY.ENABLED) return { ok: false, msg: '请通过 pay.create 发起支付', needPay: true };
      const r = await grantMember(OPENID);
      return { ok: true, memberExp: r.memberExp, fee: r.fee };
    }

    /* ================= 菜单/门店 ================= */
    case 'menu.get': {
      const [store, rules, guodi, zones, drinks, packs, banners, notices, extras] = await Promise.all([
        getStore(), getRules(),
        db.collection(COL.guodi).orderBy('sort', 'asc').get(),
        db.collection(COL.zones).orderBy('zone', 'asc').get(),
        db.collection(COL.drinks).get(),
        db.collection(COL.packs).get(),
        db.collection(COL.banners).orderBy('sort', 'asc').get(),
        db.collection(COL.notices).get(),
        // 主食（米饭）/ 打包盒：单独一类加购项，价格与售罄状态同样由服务端为准
        db.collection(COL.extras).get().catch(() => ({ data: [] }))
      ]);
      packs.data.sort((a, b) => (a.sort || 0) - (b.sort || 0)); // 活动套餐按商家排序展示
      return { ok: true, store: store.data || store, rules: rules.data || rules,
        guodi: guodi.data, zones: zones.data, drinks: drinks.data,
        packs: packs.data, banners: banners.data, notices: notices.data, extras: extras.data || [] };
    }
    case 'menu.seedExtras': {
      // 一键补种：老环境漏跑 init 时，extras 集合可能不存在或是空的，
      // 顾客端点餐页就会“看不到米饭 / 打包盒”。店长在「菜品 → 主食/打包」点一下即可写入，幂等。
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const seedRows = (require('./seed.js').extras || []);
      let has = [];
      try {
        const r = await db.collection(COL.extras).get();
        has = r.data || [];
      } catch (e) {
        // 集合不存在：先建出来，否则 add 会报 -502005
        try { await db.createCollection(COL.extras); } catch (e2) {}
      }
      let added = 0, existed = 0;
      for (const raw of seedRows) {
        const dup = has.find(x => x.name === raw.name && (x.cat || '') === (raw.cat || ''));
        if (dup) { existed++; continue; }
        const doc = Object.assign({}, raw);
        delete doc._id;
        try { await db.collection(COL.extras).add({ data: doc }); added++; } catch (e) {}
      }
      return { ok: true, added, existed, total: seedRows.length,
        msg: '已写入 ' + added + ' 项' + (existed ? '，跳过已存在 ' + existed + ' 项' : '') };
    }
    case 'menu.saveDish': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      const KINDS = ['guodi', 'drinks', 'packs', 'banners', 'extras'];
      if (KINDS.indexOf(data.kind) < 0) return { ok: false, msg: '非法类型' };
      // 店员只能维护菜品（锅底/饮料/主食与打包盒）；活动套餐、首页 banner 属于营销，仅店长
      if (!isOwner(OPENID) && ['guodi', 'drinks', 'extras'].indexOf(data.kind) < 0) return NO_OWNER;
      // 营销内容（套餐 / banner）改动需要设置密码
      if (['packs', 'banners'].indexOf(data.kind) > -1) {
        const p = checkPwd(data, OPENID);
        if (!p.ok) return p;
      }
      const { kind, item } = data; // kind: guodi/drinks/packs/banners
      const doc = Object.assign({}, item);
      const kid = doc._id;
      delete doc._id; // update data 不允许包含 _id，否则报错
      const col = db.collection(COL[kind]);
      if (kid) await col.doc(kid).update({ data: doc });
      else {
        // 新增：自动排在末尾（packs 按sort升序展示）
        if (!doc.sort) {
          const all = await col.get();
          doc.sort = all.data.reduce((m, x) => Math.max(m, x.sort || 0), 0) + 1;
        }
        await col.add({ data: doc });
      }
      return { ok: true };
    }
    case 'menu.sortPacks': {
      // 活动套餐排序：order 为 _id/id 顺序数组，按顺序写入 sort
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const pSort = checkPwd(data, OPENID);
      if (!pSort.ok) return pSort;
      const order = data.order || [];
      const all = await db.collection(COL.packs).get();
      for (let i = 0; i < all.data.length; i++) {
        const p = all.data[i];
        const idx = order.indexOf(p._id) > -1 ? order.indexOf(p._id) : order.indexOf(p.id);
        const sort = idx > -1 ? idx + 1 : (p.sort || i + 1);
        if (sort !== p.sort) await db.collection(COL.packs).doc(p._id).update({ data: { sort } });
      }
      return { ok: true };
    }
    case 'menu.saveBanners': {
      // 首页轮播图：店长在「营销 → 首页轮播图」里整组保存（图片 / 标题 / 跳转）
      // 整组覆盖写：按下标对齐旧文档（能复用 _id 就更新），多出来的删除，避免残留脏数据
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const pB = checkPwd(data, OPENID);
      if (!pB.ok) return pB;
      const LINKS = ['coupons', 'recharge', 'menu', 'member', 'points'];
      const MAX_BANNER = 5;
      const raw = Array.isArray(data.items) ? data.items.slice(0, MAX_BANNER) : [];
      const list = raw.map((it, i) => ({
        cap: String(it.cap || '').slice(0, 40),
        sub: String(it.sub || '').slice(0, 60),
        img: String(it.img || '').slice(0, 300),
        // 未指定跳转时按位置兜底：第 1 张优惠券、第 2 张充值、第 3 张外卖点餐
        link: LINKS.indexOf(it.link) > -1 ? it.link : (LINKS[i] || 'menu'),
        on: it.on !== false,
        sort: i + 1
      }));
      let olds = [];
      try {
        const r = await db.collection(COL.banners).get();
        olds = (r.data || []).slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
      } catch (e) {
        try { await db.createCollection(COL.banners); } catch (e2) {}
      }
      for (let i = 0; i < list.length; i++) {
        if (olds[i]) await db.collection(COL.banners).doc(olds[i]._id).update({ data: list[i] });
        else await db.collection(COL.banners).add({ data: list[i] });
      }
      for (let i = list.length; i < olds.length; i++) {
        await db.collection(COL.banners).doc(olds[i]._id).remove();
      }
      return { ok: true, count: list.length };
    }
    case 'menu.deleteDish': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID) && ['guodi', 'drinks', 'extras'].indexOf(data.kind) < 0) return NO_OWNER;
      if (['packs', 'banners'].indexOf(data.kind) > -1) {
        const p = checkPwd(data, OPENID);
        if (!p.ok) return p;
      }
      const kinds = ['guodi', 'drinks', 'packs', 'banners', 'extras'];
      if (kinds.indexOf(data.kind) < 0) return { ok: false, msg: '非法类型' };
      if (!data.id) return { ok: false, msg: '缺少 id' };
      await db.collection(COL[data.kind]).doc(data.id).remove();
      return { ok: true };
    }
    case 'menu.saveZone': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      const z = data.zone;
      const r = await db.collection(COL.zones).where({ zone: z.zone }).get();
      if (r.data[0]) await db.collection(COL.zones).doc(r.data[0]._id).update({ data: z });
      else await db.collection(COL.zones).add({ data: z });
      return { ok: true };
    }
    case 'settings.save': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      // 门店基础信息（营业开关/地址/配送）不敏感；规则类（充值档位、会员折扣、券面额）属营销与会员设置，
      // 改动前必须输入设置密码，防止手滑把 88 折改成 8 折、把 10 元券改成 100 元
      if (data.rules && Object.keys(data.rules).length) {
        const p = checkPwd(data, OPENID);
        if (!p.ok) return p;
      }
      // 两个部分各自独立更新：营销页只传 rules、设置页营业开关只传 store，
      // 以前无条件 update(data.store) 在只传 rules 时会抛 "Cannot convert undefined or null to object"
      if (data.store && Object.keys(data.store).length) {
        // 打包盒单价在服务端也夹紧 0–50 元：防止前端输入框被绕过，也防手误填个 100
        const s = Object.assign({}, data.store);
        ['packBigFee', 'packRiceFee'].forEach(k => {
          if (s[k] !== undefined) s[k] = Math.min(Math.max(0, Number(s[k]) || 0), 50);
        });
        if (s.deliveryFee !== undefined) s.deliveryFee = Math.max(0, Number(s.deliveryFee) || 0);
        await db.collection(COL.store).doc('store').update({ data: s });
      }
      if (data.rules && Object.keys(data.rules).length) {
        // 券面额/有效天数/邀请奖励在服务端也夹紧，别指望前端输入框挡住手误
        const r = Object.assign({}, data.rules);
        if (r.newUserCoupon !== undefined) r.newUserCoupon = Math.min(Math.max(0, Number(r.newUserCoupon) || 0), 100);
        NEWBIE_SCOPES.forEach(s => {
          if (r[s.amtKey] !== undefined) r[s.amtKey] = Math.min(Math.max(0, Number(r[s.amtKey]) || 0), NEWBIE_COUPON_MAX);
          if (r[s.daysKey] !== undefined) {
            const d = Math.floor(Number(r[s.daysKey]) || 0);
            r[s.daysKey] = Math.min(Math.max(1, d || NEWBIE_DAYS_DEFAULT), NEWBIE_DAYS_MAX);
          }
        });
        if (r.inviteReward !== undefined) r.inviteReward = Math.min(Math.max(0, Number(r.inviteReward) || 0), INVITE_REWARD_MAX);
        // 老的 100 积分奖励已下线：不再落库，避免后台改完又被旧字段覆盖
        delete r.inviterPoints;
        await db.collection(COL.store).doc('rules').update({ data: r });
      }
      return { ok: true };
    }

    /* ================= 订单 ================= */
    case 'order.create': {
      const store = await getStore();
      const rules = await getRules();
      if (!store.open) return { ok: false, msg: '门店已打烊，暂停接单' };
      const u = await getUser(OPENID);
      if (!u) return { ok: false, msg: '请先登录' };
      // 后台刚改过新人券面额时，按最新面额结算（否则会出现「券包显示10、实抵5」）
      const nbA = await ensureNewbie(u, rules), nbB = syncNewbie(u, rules);
      if (nbA || nbB) await db.collection(COL.users).doc(u._id).update({ data: { couponList: u.couponList, nbIssued: !!u.nbIssued } });

      // 服务端重新计价（不信任前端价格）
      const [guodi, zones, drinks, packs, extras] = await Promise.all([
        db.collection(COL.guodi).get(), db.collection(COL.zones).get(),
        db.collection(COL.drinks).get(), db.collection(COL.packs).get(),
        db.collection(COL.extras).get().catch(() => ({ data: [] }))
      ]);
      // 主食（米饭）/ 打包盒：按名称+分类取价（分类决定是主食还是打包盒，同名不同类不串价）
      const findExtra = it => (extras.data || []).find(x => x.name === it.name && (x.cat || '') === (it.cat || ''));
      // 售罄校验（独立循环，任一售罄即拒绝下单）
      const findSoldName = it => {
        if (it.cat === '锅底') { const g = guodi.data.find(x => x.name === it.name); return g && g.soldout ? g.name : null; }
        if (it.cat === '饮料') { const dk = drinks.data.find(x => x.name === it.name); return dk && dk.soldout ? dk.name : null; }
        if (it.cat === '套餐') { const pk = packs.data.find(x => x.name === it.name); return pk && pk.soldout ? pk.name : null; }
        if (it.cat === '主食' || it.cat === '打包盒') { const ex = findExtra(it); return ex && ex.soldout ? ex.name : null; }
        if (it.cat === '配菜柜') {
          const z = findZone(zones.data, it);
          if (!z) return null;
          const it2 = (z.items || []).find(x => (typeof x === 'string' ? x : x.name) === it.name);
          return it2 && typeof it2 === 'object' && it2.soldout ? it.name : null;
        }
        return null;
      };
      const itemsAll = data.items || [];
      for (let i = 0; i < itemsAll.length; i++) {
        const sn = findSoldName(itemsAll[i]);
        if (sn) return { ok: false, msg: sn + '已售罄，请调整购物车' };
      }
      // 锅底必选（套餐自带锅底，视为已选）
      if (!itemsAll.some(it => (it.cat === '锅底' || it.cat === '套餐') && it.qty > 0)) {
        return { ok: false, msg: '锅底为必选，请先选择锅底' };
      }
      let subtotal = 0;
      const items = [];
      for (const it of (data.items || [])) {
        let price = 0;
        if (it.cat === '锅底') {
          const g = guodi.data.find(x => x.name === it.name);
          price = g ? g.price : 0;
        } else if (it.cat === '配菜柜') {
          const z = findZone(zones.data, it);
          price = z ? z.price : 0;
        } else if (it.cat === '饮料') {
          const dk = drinks.data.find(x => x.name === it.name);
          price = dk ? dk.price : 0;
        } else if (it.cat === '套餐') {
          const pk = packs.data.find(x => x.name === it.name);
          price = pk ? pk.price : 0;
        } else if (it.cat === '主食' || it.cat === '打包盒') {
          const ex = findExtra(it);
          price = ex ? ex.price : 0;
        }
        // 价格兜底：查不到菜品/价格异常一律拒绝，避免伪造条目下 0 元单
        if (it.qty > 0 && (!(price > 0) || it.qty !== Math.floor(it.qty) || it.qty > 99)) {
          return { ok: false, msg: (it.name || '商品') + ' 价格异常，请返回菜单刷新后重试' };
        }
        subtotal = moneyFloor(subtotal + price * it.qty);
        items.push({ key: it.key, cat: it.cat, name: it.name, spec: it.spec || '', zone: it.zone || 0, price, qty: it.qty });
      }
      // 起送价仅外送订单校验（堂食/自提无起送限制）
      if (data.type === '外送' && subtotal < store.minOrder) return { ok: false, msg: '未达起送价 ' + store.minOrder + '元' };

      // 外送地址校验：仅支持门店 3 公里内配送（服务端复核距离）
      const STORE = { lat: 29.3565, lng: 105.9275, radius: 3000 };
      let address = data.address || '';
      if (data.type === '外送') {
        if (!address || !data.lat || !data.lng) return { ok: false, msg: '请选择配送地址' };
        const rad = x => x * Math.PI / 180;
        const dLa = rad(data.lat - STORE.lat), dLo = rad(data.lng - STORE.lng);
        const h = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(rad(STORE.lat)) * Math.cos(rad(data.lat)) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
        const dist = 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
        if (dist > STORE.radius) return { ok: false, msg: '所选地址超出门店 3 公里配送范围' };
      }

      // 测试单（debug.testDish 生成的「支付测试…」商品）不参与任何优惠：
      // 会员 88 折 / 积分抵扣 / 抵用券全部跳过，保证实付恒等于标价（0.01 元），金额可预期
      const isTestOrder = items.some(it => /^支付测试/.test(it.name || ''));

      // 一次只能用一张优惠券：客户端只传单个 couponId，这里对多张一起提交直接拒绝（防绕过）
      if (Array.isArray(data.couponIds) && data.couponIds.filter(Boolean).length > 1) {
        return { ok: false, msg: '一次只能使用一张优惠券' };
      }

      // 抵用券：会员券（周一/周三）限价抵一份 ≤券面额 配菜/饮料；新人券立抵面额但不抵套餐
      // 规则：套餐不参与任何优惠 —— 券只作用于非套餐商品，整单都是套餐时券不可用
      // 注意：这里只做「可用性校验 + 金额试算」，真正核销放到支付成功后的 settleOrder，
      //      否则用户下单不付款也会白扣一张券
      let couponOff = 0, couponName = '';
      if (data.couponId && !isTestOrder) {
        const c = (u.couponList || []).find(x => x.id === data.couponId);
        if (!c || c.used) return { ok: false, msg: '抵用券不可用' };
        const packSub = moneyFloor(items.filter(it => it.cat === '套餐').reduce((s, it) => s + it.price * it.qty, 0));
        const subNoPack = moneyFloor(subtotal - packSub);
        if (packSub > 0 && subNoPack <= 0) return { ok: false, msg: '套餐不参与优惠，本单仅含套餐，优惠券不可用' };
        if (c.wd === 0) {
          // 新人券分场景：堂食/自取/外送各一张，只在对应就餐方式可用；有效期按各自配置天数
          if (c.scope && c.scope !== data.type) return { ok: false, msg: '该券仅限' + c.scope + '订单使用' };
          if (c.exp && c.exp < dateStrOf(new Date())) return { ok: false, msg: '该新人券已过期（有效期至 ' + c.exp + '）' };
          // 法定节假日 / 情人节 / 圣诞节：新人券不可用（节假日客流高峰不做拉新让利）
          const hd = holidays.blockOf(dateStrOf(new Date()));
          if (hd) return { ok: false, msg: '今天是' + hd + '，新人券不可用（' + holidays.RULE_SCOPE + '）' };
          if (subNoPack <= 0) return { ok: false, msg: '套餐不参与优惠，优惠券不可用' };
          couponOff = Math.min(c.amt, subNoPack);
          couponName = '新人' + (c.scope === '外送' ? '外卖' : (c.scope || '')) + '券';
        } else {
          if (c.date !== dateStrOf(new Date())) return { ok: false, msg: '抵用券不可用（仅对应周一/周三当天可用）' };
          // 会员券只发给会员：到期后手上还剩的券不能再用（与小程序端结算页显示口径一致）
          if (!memberValid(u)) return { ok: false, msg: '会员已到期，会员抵用券不可用' };
          const q = items.filter(it => (it.cat === '配菜柜' || it.cat === '饮料') && it.price <= c.amt);
          if (!q.length) return { ok: false, msg: '订单中没有 ' + c.amt + ' 元及以内的配菜/饮料，抵用券不可用' };
          const best = q.reduce((b, it) => (it.price > b.price ? it : b), q[0]);
          couponOff = best.price;
          couponName = (c.wd === 1 ? '周一' : '周三') + c.amt + '元券（' + best.name + '）';
        }
      }
      // 会员优惠：券后余额 88 折，单次最高减 maxOff 元（默认 5 元）
      // 套餐为活动价不参与：券与折扣都只作用于非套餐商品，基数 = 非套餐小计 − 券抵扣（券已限死不超过非套餐小计）
      let memberOff = 0;
      const subNoPack2 = moneyFloor(items.filter(it => it.cat !== '套餐').reduce((s, it) => s + it.price * it.qty, 0));
      const noPackRemain = Math.max(0, moneyFloor(subNoPack2 - couponOff));
      if (!isTestOrder && memberValid(u) && rules.discount > 0 && rules.discount < 100 && noPackRemain > 0) {
        memberOff = Math.min(moneyFloor(noPackRemain * (100 - rules.discount) / 100), rules.maxOff, noPackRemain);
      }
      // 积分抵扣（只校验额度，支付成功后才扣）
      let deduct = 0;
      if (!isTestOrder && data.usePoints && u.points > 0) {
        const maxByPoints = u.points / rules.pointsPerYuan;
        const maxByRule = Math.max(0, subtotal - couponOff - memberOff) * rules.maxDeductRatio / 100;
        deduct = moneyFloor(Math.min(maxByPoints, maxByRule));
      }
      const fee = data.type === '外送' ? store.deliveryFee : 0;
      // 打包盒：每口锅 1 个大盒、每份米饭 1 个米饭盒，自提 / 外送收取，堂食不收；
      // 单价由商家设置（store.packBigFee / packRiceFee），与小程序端 util.packFeeOf 同口径
      const packBox = data.type === '堂食'
        ? { pot: 0, rice: 0 }
        : { pot: packPotCount(items, packs.data), rice: packRiceCount(items) };
      const packBig = packPrice(store.packBigFee, 2);
      const packRice = packPrice(store.packRiceFee, 1);
      const packFee = data.type === '堂食' ? 0 : moneyFloor(packBox.pot * packBig + packBox.rice * packRice);
      const total = moneyFloor(Math.max(0, subtotal - couponOff - memberOff - deduct + fee + packFee));

      // 单号：A + 序号（并发下做唯一性校验，避免 where({no}) 命中多单）
      let no = '';
      for (let i = 0; i < 5; i++) {
        no = 'A' + (1000 + await db.collection(COL.orders).count().then(r => r.total) + 1 + i);
        const dup = await db.collection(COL.orders).where({ no }).count();
        if (!dup.total) break;
      }
      // 取餐码：堂食/自提生成4位数字码，便于商家叫号取餐（外送无）
      const pickupCode = data.type === '外送' ? '' : String(1000 + Math.floor(Math.random() * 9000));
      // 桌号只对堂食有意义：外送/自理单即使前端多传也一律丢弃
      const tableNo = data.type === '堂食' ? normTable(data.tableNo) : '';
      const order = {
        no, openid: OPENID, type: data.type, tableNo, contact: data.contact || '', cname: data.cname || '', remark: data.remark || '',
        address, items, subtotal, couponOff, couponName, memberOff, deduct, fee, packFee, packPot: packBox.pot, packRice: packBox.rice, total, pickupCode,
        couponId: couponOff > 0 ? (data.couponId || '') : '',
        status: '待支付', time: nowStr(), createTime: Date.now(),
        expiredAt: Date.now() + PAY_TIMEOUT,
        paid: false, payType: '', balanceUse: 0
      };
      await db.collection(COL.orders).add({ data: order });

      // 外送订单自动保存地址簿（地址+联系人+电话完全相同则不重复，仅刷新时间置顶）
      if (data.type === '外送' && address) {
        const ex = await db.collection(COL.addresses).where({
          openid: OPENID, address, cname: data.cname || '', contact: data.contact || ''
        }).get();
        if (ex.data[0]) {
          await db.collection(COL.addresses).doc(ex.data[0]._id).update({ data: { createTime: Date.now(), lat: data.lat || 0, lng: data.lng || 0 } });
        } else {
          await db.collection(COL.addresses).add({ data: {
            openid: OPENID, cname: data.cname || '', contact: data.contact || '',
            address, lat: data.lat || 0, lng: data.lng || 0, createTime: Date.now()
          } });
        }
      }

      // 积分/额度/邀请奖励等一律在支付成功后结算（settleOrder），此处仅建单
      return { ok: true, no, total, tableNo, pickupCode, expiredAt: order.expiredAt };
    }
    /* ================= 支付 ================= */
    case 'pay.create': {
      return doPayCreate(OPENID, data);
    }
    case 'pay.debug': {
      if (!isOwner(OPENID)) return NO_OWNER;
      // 支付自检：用 1 分钱测试单直接请求微信，返回原始响应，快速定位「支付失败」
      // 返回里 hint 是可执行的中文修复建议，raw 是微信原始报文
      const r = (await wxpay.diagnose()) || { ok: false, hint: '云函数未部署最新代码' };
      r.openid = OPENID ? OPENID.slice(0, 8) + '...' : '(空，非小程序环境调用)';
      r.admin = isAdmin(OPENID);
      return r;
    }
    case 'debug.testDish': {
      if (!isOwner(OPENID)) return NO_OWNER;
      // 调试用：往「锅底」里加/删一条 0.01 元测试锅底，方便真机走一笔真实小额支付
      // （必须放在锅底：系统强制「锅底必选」，单点小额饮料凑不成 0.01 元订单）
      // 该商品下的单会自动跳过会员折扣/积分/券（见 order.create 的 isTestOrder），实付恒为 0.01
      // data.remove=true 时删除；上线前请把该 action 与前端 DEBUG 入口一起关掉
      const NAME = '支付测试锅底0.01元', PRICE = 0.01;
      const col = db.collection(COL.guodi);
      const all = (await col.get()).data;
      // 老版本的 0.1 元测试锅底一并纳入，避免页面上同时挂两个测试商品
      const ex = all.filter(d => d.id === 'gtest' || /^支付测试锅底/.test(d.name || ''));
      if (data.remove) {
        for (const d of ex) await col.doc(d._id).remove();
        return { ok: true, removed: ex.length };
      }
      if (ex.length) {
        await col.doc(ex[0]._id).update({ data: { name: NAME, price: PRICE, status: 'on' } });
        for (let i = 1; i < ex.length; i++) await col.doc(ex[i]._id).remove();
        return { ok: true, updated: true, name: NAME, price: PRICE };
      }
      await col.add({ data: {
        id: 'gtest', name: NAME, price: PRICE,
        sub: '真机支付验证用 · 测试后请删除', intro: '测试商品，不对外售卖',
        status: 'on', sort: 99, img: '/images/base/香辣啵啵鱼.jpg'
      } });
      return { ok: true, added: true, name: NAME, price: PRICE };
    }
    case 'pay.query': {
      // 前端支付完成后轮询确认（回调可能有 1~3 秒延迟，也可能因网络丢失）
      await ensureCollection(COL.payorders);
      let po = await db.collection(COL.payorders).where({ no: data.payNo, openid: OPENID }).get().then(r => r.data[0]);
      if (!po) return { ok: false, msg: '支付单不存在' };
      // 兜底：本地还是待支付，就主动找微信查一次真实交易状态
      if (po.status !== '已支付' && po.status !== '已关闭' && PAY.ENABLED && po.outTradeNo) {
        const q = await wxpay.queryOrder(po.outTradeNo).catch(() => null);
        const state = q && (q.tradeState || q.trade_state);
        if (q && q.returnCode === 'SUCCESS' && state === 'SUCCESS') {
          await handlePayNotify({
            returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: po.outTradeNo,
            totalFee: Math.round(po.amount * 100), transactionId: q.transactionId || ''
          });
          po = await db.collection(COL.payorders).where({ no: data.payNo, openid: OPENID }).get().then(r => r.data[0]);
        }
      }
      return { ok: true, status: po.status, bizType: po.bizType, bizNo: po.bizNo, amount: po.amount };
    }
    case 'order.pay': {
      // 兼容旧调用：等价于 pay.create(bizType=order)
      const useBalance = data.method === '余额' ? Number(data.balanceUse || 0) : (data.method === '余额+微信' ? Number(data.balanceUse || 0) : 0);
      return doPayCreate(OPENID, { bizType: 'order', no: data.no, useBalance });
    }
    case 'order.cancel': {
      return cancelOrder(OPENID, data.no);
    }
    case 'order.refund': {
      // 用户自助退款（商家接单前）；店长可对任意已支付订单退款
      // 店员没有退款权：退款只动钱、不改单，出错代价大，统一由店长操作
      if (roleOf(OPENID) === 'staff') return NO_OWNER;
      const byOwner = isOwner(OPENID);
      // 店长退「顾客的单」要过设置密码；退自己下的那单（店长本人也会点餐）不必输
      if (byOwner) {
        let own = 0;
        try { own = (await db.collection(COL.orders).where({ no: data.no, openid: OPENID }).count()).total; } catch (e) { own = 0; }
        if (!own) {
          const pRf = checkPwd(data, OPENID);
          if (!pRf.ok) return pRf;
        }
      }
      return refundOrder(OPENID, data.no, byOwner);
    }
    case 'order.list': {
      await sweepExpired(OPENID);
      const u = await getUser(OPENID);
      const r = await db.collection(COL.orders).where({ openid: OPENID }).orderBy('createTime', 'desc').limit(50).get();
      return { ok: true, orders: r.data, user: u };
    }
    case 'order.detail': {
      // 订单详情：sweepExpired 只是顺手清理超时单，失败不能连累详情页打不开
      try { await sweepExpired(OPENID); } catch (e) { console.warn('[order.detail] 清理超时单失败，忽略', e && e.message); }
      let order = await db.collection(COL.orders).where({ no: data.no, openid: OPENID }).get().then(r => r.data[0]);
      if (!order && data.no) {
        // 商家/管理员可以查看顾客的订单；普通用户仍只能看自己的
        const any = await db.collection(COL.orders).where({ no: data.no }).get().then(r => r.data[0]);
        if (any && isAdmin(OPENID)) order = any;
      }
      if (!order) return { ok: false, msg: '订单不存在，或不属于当前账号' };
      // 老数据 time 可能因云函数时区问题存错，统一按 createTime 重新格式化给前端
      order.timeText = order.createTime ? fmtTime(order.createTime) : (order.time || '');
      return { ok: true, order };
    }

    /* ================= 地址簿 ================= */
    case 'addr.list': {
      const r = await db.collection(COL.addresses).where({ openid: OPENID })
        .orderBy('createTime', 'desc').limit(20).get();
      return { ok: true, list: r.data };
    }
    case 'addr.delete': {
      const r = await db.collection(COL.addresses).where({ _id: data.id, openid: OPENID }).remove();
      return { ok: true, removed: r.stats ? r.stats.removed : 1 };
    }
    case 'order.updateStatus': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      // 商家端流转：待接单→制作中→待取餐→已完成
      await db.collection(COL.orders).where({ no: data.no }).update({ data: { status: data.status } });
      // 新人首单完成 → 老带新奖励到账（幂等：invites 状态已发放/发放中即跳过）
      if (data.status === '已完成') {
        const o = await db.collection(COL.orders).where({ no: data.no }).get().then(r => r.data[0]);
        if (o) await grantInviteReward(o);
      }
      return { ok: true };
    }

    /* ================= 桌码：堂食扫码点餐 =================
     * 商家在「桌码」页录入桌号 → 生成小程序码 → 打印贴桌
     * 顾客扫码 → App.captureTable 解析 scene=t=桌号 → 点餐/结算自动带桌号 → 订单 tableNo
     */
    case 'table.list': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      await ensureCollection(COL.tables);
      const r = await db.collection(COL.tables).orderBy('sort', 'asc').limit(100).get();
      return { ok: true, tables: r.data };
    }
    case 'table.save': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      await ensureCollection(COL.tables);
      const raw = data.numbers && data.numbers.length ? data.numbers : [data.no];
      const nos = [];
      raw.forEach(v => {
        const n = normTable(v);
        if (n && nos.indexOf(n) < 0) nos.push(n); // 同批去重（A1 / a1 / 桌A1 视为同一桌）
      });
      if (!nos.length) return { ok: false, msg: '请填写桌号' };
      if (nos.length > 50) return { ok: false, msg: '一次最多添加 50 个桌号' };
      // 中文/特殊字符的桌号能存但生不出小程序码，录入时就拦掉，避免商家录完再一张张报错
      const bad = nos.filter(n => !TABLE_NO_QR_OK.test(n));
      if (bad.length) return { ok: false, msg: '桌号只能用字母/数字/下划线/短横线（如 A1、B12）：小程序码不支持「' + bad[0] + '」这种写法' };
      const exist = await db.collection(COL.tables).limit(100).get();
      const has = exist.data.map(t => t.no);
      let maxSort = exist.data.reduce((m, t) => Math.max(m, t.sort || 0), 0);
      const added = [];
      for (const n of nos) {
        if (has.indexOf(n) > -1) continue;
        await db.collection(COL.tables).add({ data: { no: n, sort: ++maxSort, qrFileID: '', createTime: Date.now() } });
        added.push(n);
      }
      return { ok: true, added, skipped: nos.filter(n => has.indexOf(n) > -1) };
    }
    case 'table.remove': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      await ensureCollection(COL.tables);
      const t = await db.collection(COL.tables).where({ no: normTable(data.no) }).get().then(r => r.data[0]);
      if (!t) return { ok: true };
      await db.collection(COL.tables).doc(t._id).remove();
      return { ok: true };
    }
    case 'table.qrcode': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      await ensureCollection(COL.tables);
      const no = normTable(data.no);
      if (!no) return { ok: false, msg: '缺少桌号' };
      let t = await db.collection(COL.tables).where({ no }).get().then(r => r.data[0]);
      if (!t) {
        const add = await db.collection(COL.tables).add({ data: { no, sort: 99, qrFileID: '', createTime: Date.now() } });
        t = { _id: add._id, no, qrFileID: '' };
      }
      // 已生成过直接复用（小程序码内容不会变，重新生成只是浪费额度）
      // withData=false 时只要 fileID（批量场景），默认连图片内容一起回，前端可直接写本地文件
      if (t.qrFileID && !data.force) {
        if (data.withData === false) return { ok: true, no, fileID: t.qrFileID, cached: true, base64: '' };
        const cachedBuf = await qrBase64Of(t.qrFileID);
        // 读得到就当缓存用；读不到（文件被删 / 存储异常）当作没生成，往下重新生成一次自愈
        if (cachedBuf) return { ok: true, no, fileID: t.qrFileID, cached: true, base64: cachedBuf };
      }
      try {
        const qr = await makeTableQr(no);
        await db.collection(COL.tables).doc(t._id).update({ data: { qrFileID: qr.fileID, qrTime: Date.now() } });
        return { ok: true, no, fileID: qr.fileID, base64: data.withData === false ? '' : qr.base64 };
      } catch (e) {
        const msg = String((e && (e.errCode != null ? e.errCode : '')) + ' ' + ((e && (e.errMsg || e.message)) || e)).trim();
        let tip = '';
        if (/-604101|no permission to call this API/i.test(msg)) {
          tip = '（云函数没有云调用权限：确认 cloudfunctions/api/config.json 里声明了 "wxacode.getUnlimited"，然后重新上传部署云函数）';
        } else if (/41030|invalid page|page.*not exist/i.test(msg)) {
          tip = '（小程序码的页面路径不存在：pages/menu/index 需已发布；开发调试可把云函数环境变量 TABLE_QR_ENV 设为 trial）';
        } else if (/45009|reach max|limit/i.test(msg)) {
          tip = '（今天生成次数用完，明天再试；已生成过的桌码会直接复用，不会重复消耗）';
        }
        return { ok: false, msg: '生成小程序码失败：' + msg + tip };
      }
    }
    /* ================= 商家管理 ================= */
    case 'merchant.check': {
      // 商家身份验证：角色由调用者 openid 现算
      //   店长 = superman 名单；店员 = staff 名单；两边都没有 → 无权进入后台
      const role = roleOf(OPENID);
      return {
        ok: true,
        isAdmin: role !== '',
        role,                       // 'owner' | 'staff' | ''
        roleName: ROLE_NAME[role] || '',
        configured: adminOpenids().length > 0,
        pwdConfigured: managePwd() !== ''  // 是否配了设置密码（营销/会员/退款保存时要输）
      };
    }
    case 'merchant.verifyPwd': {
      // 设置密码校验：营销 / 会员 / 退单退款 保存前调用，通过后拿到 5 分钟短期凭证
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const pwd = managePwd();
      if (!pwd) return { ok: true, skipped: true, token: '', exp: 0, ttl: 0, msg: '云函数未配置设置密码（managePwd）' };
      if (String(data.pwd || '') !== pwd) return { ok: false, msg: '设置密码错误' };
      const exp = Date.now() + PWD_TTL;
      return { ok: true, token: makePwdToken(OPENID, exp), exp, ttl: PWD_TTL };
    }
    /* ================= 店员管理（店长在小程序内设置） ================= */
    case 'staff.list': {
      // 店员列表：店长专属。环境变量 staff 里配的老名单一起回显（标为云端配置，端内删不掉）
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      await ensureCollection(COL.staffs);
      const r = await db.collection(COL.staffs).limit(100).get();
      const rows = r.data.sort((a, b) => (b.createTime || 0) - (a.createTime || 0));
      // 手机号是否已经在小程序内授权过：授权过 = 店员用自己微信进后台就能直接认出来
      const phones = rows.map(x => x.phone).filter(isPhone);
      const bound = {};
      if (phones.length) {
        const u = await db.collection(COL.users).where({ phone: _.in(phones) }).limit(100).get().catch(() => ({ data: [] }));
        u.data.forEach(x => { if (x.phone && x.openid) bound[x.phone] = true; });
      }
      return {
        ok: true,
        list: rows.map(x => ({
          _id: x._id,
          name: String(x.name || '').slice(0, 12),
          phone: x.phone || '',
          enable: x.enable !== false,
          bound: !!bound[x.phone] || !!x.openid,
          createTime: x.createTime || 0
        })),
        env: staffOpenids().map(id => ({
          phone: isPhone(id) ? id : '',
          openidMasked: isPhone(id) ? '' : String(id).slice(0, 4) + '****' + String(id).slice(-4)
        })),
        max: STAFF_MAX
      };
    }
    case 'staff.save': {
      // 新增 / 修改店员：加人等于给后台权限，需设置密码确认
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const p = checkPwd(data, OPENID);
      if (!p.ok) return p;
      await ensureCollection(COL.staffs);
      const phone = String(data.phone || '').replace(/[^\d]/g, '');
      if (!isPhone(phone)) return { ok: false, msg: '请填写 11 位手机号' };
      const name = String(data.name || '').trim().slice(0, 12);
      const id = String(data._id || '');
      // 手机号唯一：一家店一个手机号一条记录（改自己那条不算重复）
      const dup = await db.collection(COL.staffs).where({ phone }).limit(5).get();
      if (dup.data.filter(x => x._id !== id).length) return { ok: false, msg: '该手机号已在店员列表里' };
      // 已授权过手机号的，顺手把 openid 记下来（店员以后换绑手机号也不掉权限）
      const u = await db.collection(COL.users).where({ phone }).limit(1).get().catch(() => ({ data: [] }));
      const openid = (u.data[0] && u.data[0].openid) || '';
      if (id) {
        const old = await db.collection(COL.staffs).doc(id).get().catch(() => null);
        if (!old || !old.data) return { ok: false, msg: '店员记录不存在，请刷新后重试' };
        await db.collection(COL.staffs).doc(id).update({ data: { phone, name, openid: openid || old.data.openid || '', updateTime: Date.now() } });
      } else {
        const cnt = await db.collection(COL.staffs).count();
        if (cnt.total >= STAFF_MAX) return { ok: false, msg: '最多添加 ' + STAFF_MAX + ' 名店员' };
        await db.collection(COL.staffs).add({ data: { phone, name, openid, enable: true, createTime: Date.now(), updateTime: Date.now() } });
      }
      roster.at = 0;  // 立即生效
      return { ok: true, phone, name, bound: !!openid, openidMasked: openid ? String(openid).slice(0, 4) + '****' + String(openid).slice(-4) : '' };
    }
    case 'staff.toggle': {
      // 停用 / 重新开通：开通是授予权限（要密码），停用是收回权限（直接生效）
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const id = String(data._id || '');
      if (!id) return { ok: false, msg: '缺少店员记录' };
      const enable = data.enable !== false;
      if (enable) {
        const p = checkPwd(data, OPENID);
        if (!p.ok) return p;
      }
      await ensureCollection(COL.staffs);
      const old = await db.collection(COL.staffs).doc(id).get().catch(() => null);
      if (!old || !old.data) return { ok: false, msg: '店员记录不存在，请刷新后重试' };
      await db.collection(COL.staffs).doc(id).update({ data: { enable, updateTime: Date.now() } });
      roster.at = 0;
      return { ok: true, enable };
    }
    case 'staff.remove': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const p = checkPwd(data, OPENID);
      if (!p.ok) return p;
      const id = String(data._id || '');
      if (!id) return { ok: false, msg: '缺少店员记录' };
      await ensureCollection(COL.staffs);
      await db.collection(COL.staffs).doc(id).remove().catch(() => null);
      roster.at = 0;
      return { ok: true };
    }
    case 'debug.whoami': {
      // 身份自检：返回完整 openid、是否管理员、superman 是否已配置，用于核对白名单
      const list = adminOpenids();
      return {
        ok: true,
        openid: OPENID,
        isAdmin: isAdmin(OPENID),
        role: roleOf(OPENID),
        roleName: ROLE_NAME[roleOf(OPENID)] || '',
        configured: list.length > 0,
        pwdConfigured: managePwd() !== '',
        adminCount: list.length,
        staffCount: staffOpenids().length,
        // 店长在小程序「店员管理」里加的店员条数（集合 staffs，已停用的不计）
        staffRosterCount: roster.count,
        // 名单里填手机号也能生效（老板不用追着店员要 openid），这里回显已配置的手机号条数
        phoneConfigured: phoneRoleEntries().length,
        // 只回显掩码，避免把别人的 openid 明文暴露给普通用户
        adminMasked: list.map(id => String(id).slice(0, 4) + '****' + String(id).slice(-4)),
        staffMasked: staffOpenids().map(id => String(id).slice(0, 4) + '****' + String(id).slice(-4)),
        env: process.env.TCB_ENV || process.env.SCF_NAMESPACE || ''
      };
    }
    case 'order.pending': {
      // 未处理订单提醒：客户端每分钟轮询一次，只回计数，不拉整张订单列表
      // 店长 / 店员都会收到（打开小程序即生效，不要求停在商家后台页面）
      if (!isAdmin(OPENID)) return NO_ADMIN;
      const r = await db.collection(COL.orders).where({ status: '待接单', paid: true }).count();
      return { ok: true, pending: r.total, role: roleOf(OPENID) };
    }
    case 'order.merchantList': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      // 未支付订单不进入商家视图，避免商家接了一堆没付钱的单
      const w = data.status && data.status !== '全部' ? { status: data.status, paid: true } : { paid: true };
      const r = await db.collection(COL.orders).where(w).orderBy('createTime', 'desc').limit(100).get();
      return { ok: true, orders: r.data };
    }

    /* ================= 营销：充值/积分/邀请 ================= */
    case 'user.recharge': {
      // 兼容旧调用：仅模拟支付模式下允许直接到账，正式环境必须走 pay.create
      if (PAY.ENABLED) return { ok: false, msg: '请通过 pay.create 发起支付', needPay: true };
      const u = await getUser(OPENID);
      if (!u) return { ok: false, msg: '请先登录' };
      const pay = moneyFloor(Number(data.pay) || 0);
      if (pay < 1) return { ok: false, msg: '充值金额不合法' };
      const r = await grantRecharge(OPENID, pay);
      return { ok: true, gift: r.gift, user: await getUser(OPENID) };
    }
    case 'user.rechargeLogs': {
      const r = await db.collection(COL.rechargelogs).where({ openid: OPENID }).orderBy('_id', 'desc').limit(30).get();
      return { ok: true, logs: r.data };
    }
    case 'user.balanceLogs': {
      const r = await db.collection(COL.balancelogs).where({ openid: OPENID }).orderBy('_id', 'desc').limit(30).get();
      return { ok: true, logs: r.data };
    }
    case 'user.pointsLog': {
      const r = await db.collection(COL.pointlogs).where({ openid: OPENID }).orderBy('_id', 'desc').limit(30).get();
      return { ok: true, logs: r.data };
    }
    case 'invite.info': {
      const u = await getUser(OPENID);
      const rules = await getRules();
      const amt = inviteRewardOf(rules);
      const r = await db.collection(COL.invites).where({ inviterOpenid: OPENID }).get();
      // 邀请记录要显示好友昵称：按 inviteeOpenid 一次查回来，避免前端只看到空名字
      const ids = r.data.map(x => x.inviteeOpenid).filter(Boolean);
      const names = {};
      if (ids.length) {
        const us = await db.collection(COL.users).where({ openid: _.in(ids) }).limit(100).get().catch(() => ({ data: [] }));
        us.data.forEach(x => { names[x.openid] = x.nick || '微信好友'; });
      }
      return {
        ok: true, code: u ? u.code : '',
        count: r.data.filter(x => x.status === '已发放').length,
        reward: amt,
        // 待首单的记录按当前配置显示，已发放的按实际到账金额（后台中途改奖励不会改写历史）
        records: r.data.map(x => Object.assign({}, x, {
          name: names[x.inviteeOpenid] || '微信好友',
          time: String(x.time || '').slice(5, 16),
          reward: x.status === '已发放' ? (x.reward || (x.rewardAmt ? x.rewardAmt + '元余额' : '无')) : (amt > 0 ? amt + '元余额' : '无')
        }))
      };
    }
    case 'invite.bind': {
      // 新用户登录后凭邀请码绑定（仅一层：只记录直邀人）
      const rules = await getRules();
      const inviter = await db.collection(COL.users).where({ code: data.code }).get();
      if (!inviter.data[0]) return { ok: false, msg: '邀请码无效' };
      if (inviter.data[0].openid === OPENID) return { ok: false, msg: '不能邀请自己' };
      const me = await getUser(OPENID);
      if (!me) return { ok: false, msg: '请先登录' };
      if (me.inviter) return { ok: false, msg: '您已有邀请人，不能重复绑定' };
      const exist = await db.collection(COL.invites).where({ inviteeOpenid: OPENID }).count();
      if (exist.total > 0) return { ok: false, msg: '您已被邀请过' };
      // 已消费过的老顾客不能再算「新人」被邀请，避免老客互相绑定刷奖励
      const paid = await db.collection(COL.orders).where({ openid: OPENID, paid: true }).count().catch(() => ({ total: 0 }));
      if (paid.total > 0) return { ok: false, msg: '您已完成过消费，不能再接受邀请' };
      const amt = inviteRewardOf(rules);
      await db.collection(COL.invites).add({ data: {
        inviterOpenid: inviter.data[0].openid, inviteeOpenid: OPENID, status: '待首单',
        rewardAmt: 0, reward: amt > 0 ? amt + '元余额' : '无', time: nowStr()
      } });
      await db.collection(COL.users).doc(me._id).update({ data: { inviter: inviter.data[0].openid } });
      return { ok: true };
    }
    case 'invite.qrcode': {
      // 生成「我的专属邀请小程序码」：同一用户只生成一次，之后复用云存储里的图
      const u = await getUser(OPENID);
      if (!u || !u.code) return { ok: false, msg: '请先登录' };
      if (u.inviteQrFileID && !data.force) {
        const cached = await qrBase64Of(u.inviteQrFileID);
        if (cached) return { ok: true, code: u.code, fileID: u.inviteQrFileID, base64: cached, cached: true };
      }
      try {
        const qr = await makeInviteQr(u.code);
        await db.collection(COL.users).doc(u._id).update({ data: { inviteQrFileID: qr.fileID, inviteQrTime: Date.now() } });
        return { ok: true, code: u.code, fileID: qr.fileID, base64: qr.base64 };
      } catch (e) {
        const msg = String((e && (e.errCode != null ? e.errCode : '')) + ' ' + ((e && (e.errMsg || e.message)) || e)).trim();
        let tip = '';
        if (/-604101|no permission to call this API/i.test(msg)) {
          tip = '（云函数没有云调用权限：确认 cloudfunctions/api/config.json 里声明了 "wxacode.getUnlimited"，然后重新上传部署云函数）';
        } else if (/41030|invalid page|page.*not exist/i.test(msg)) {
          tip = '（小程序码的页面路径不存在：pages/home/index 需已发布；开发调试可把云函数环境变量 INVITE_QR_ENV 设为 trial）';
        } else if (/45009|reach max|limit/i.test(msg)) {
          tip = '（今天生成次数用完，明天再试；已生成过的邀请码会直接复用）';
        }
        return { ok: false, msg: '生成邀请二维码失败：' + msg + tip };
      }
    }

    /* ================= 商家端 ================= */
    case 'admin.members': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const r = await db.collection(COL.users).orderBy('total', 'desc').limit(100).get();
      return { ok: true, members: r.data.map(x => ({ name: x.nick, phone: x.phone || '未绑定', points: x.points, total: x.total || 0, inviter: x.inviter ? '有' : '—' })) };
    }
    case 'admin.stats': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const orders = await db.collection(COL.orders).get();
      // 按东八区日期比较（o.time 是字符串，且老数据可能是云端时区写错的），优先用 createTime
      const todayKey = fmtTime(Date.now()).slice(0, 10);
      const dayOf = o => (o.createTime ? fmtTime(o.createTime).slice(0, 10) : String(o.time || '').slice(0, 10));
      const todays = orders.data.filter(o =>
        o.paid && dayOf(o) === todayKey && o.status !== '已取消' && o.status !== '已退款');
      const amount = moneyFloor(todays.reduce((s, o) => s + o.total, 0));
      const recharge = await db.collection(COL.rechargelogs).get();
      return { ok: true,
        today: { amount: fmtCn(amount), orders: todays.length, avg: fmtCn(todays.length ? amount / todays.length : 0), pending: orders.data.filter(o => o.status === '待接单').length },
        recharge: { total: fmtCn(recharge.data.reduce((s, x) => s + x.pay, 0)), gift: fmtCn(recharge.data.reduce((s, x) => s + x.gift, 0)), count: recharge.data.length, avg: fmtCn(recharge.data.length ? recharge.data.reduce((s, x) => s + x.pay, 0) / recharge.data.length : 0) },
        top: [] };
    }
    case 'admin.adjustPoints': {
      if (!isAdmin(OPENID)) return NO_ADMIN;
      if (!isOwner(OPENID)) return NO_OWNER;
      const pPt = checkPwd(data, OPENID); // 会员积分属于会员设置，改动需设置密码
      if (!pPt.ok) return pPt;
      const u = await db.collection(COL.users).where({ phone: data.phone }).get();
      if (u.data[0]) {
        await db.collection(COL.users).doc(u.data[0]._id).update({ data: { points: _.inc(data.delta) } });
        await db.collection(COL.pointlogs).add({ data: { openid: u.data[0].openid, delta: data.delta, reason: '商家调整', time: nowStr() } });
      }
      return { ok: true };
    }

    /* ================= 初始化（部署后手动调用一次 action=init） =================
     * 1) 自动创建全部业务集合（已存在则跳过，幂等可重复执行）
     * 2) 种子数据写入：固定 _id 的文档用 set 覆盖更新；无 _id 的集合仅在为空时写入
     * 调用方式：开发者工具 → 云开发 → 云函数 api → 测试 → { "action": "init" }
     */
    case 'init': {
      const seed = require('./seed.js');
      // 1. 建集合
      const created = [], existed = [], colFailed = [];
      for (const col of Object.values(COL)) {
        try { await db.createCollection(col); created.push(col); }
        catch (e) {
          const msg = String((e && (e.errMsg || e.message)) || e);
          if (/exists|-502001/i.test(msg)) existed.push(col);
          else colFailed.push(col + '：' + msg);
        }
      }
      // 2. 种子数据（幂等）
      const seeded = {}, skip = [];
      for (const col of Object.keys(seed)) {
        let cnt = null;
        try { cnt = await db.collection(col).count(); } catch (e) { skip.push(col + '：' + e.message); continue; }
        if (cnt.total > 0) { skip.push(col + '（已有 ' + cnt.total + ' 条，跳过）'); continue; }
        for (const raw of seed[col]) {
          const data = Object.assign({}, raw); // _id 不允许出现在 data 中，需剥离
          const id = data._id; delete data._id;
          if (id) await db.collection(col).doc(id).set({ data });
          else await db.collection(col).add({ data });
        }
        seeded[col] = seed[col].length + ' 条';
      }
      return { ok: colFailed.length === 0, created, existed, colFailed, seeded, skip, msg: '集合就绪 ' + (created.length + existed.length) + '/' + Object.keys(COL).length + '，种子数据 ' + JSON.stringify(seeded) };
    }
    default:
      return { ok: false, msg: '未知 action: ' + action };
    }
  } catch (e) {
    return { ok: false, msg: e.message };
  }
};

function fmtCn(v) { return moneyFloor(v).toFixed(2) + '元'; }

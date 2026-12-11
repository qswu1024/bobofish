// 演示模式数据层：未接入云开发时，用本地存储模拟全部业务
const util = require('./util');
const holidays = require('./holidays');
const SEED = {
  store: { open: true, hours: '10:00 - 21:30', minOrder: 20, deliveryFee: 0, packBigFee: 2, packRiceFee: 1, phone: '13882709647', addr: 'HMC华茂中心 F1', notice: '今日鲜鱼已到店！霸王辣啵啵鱼第二份锅底半价，欢迎下单～' },
  rules: { earnPerYuan: 1, pointsPerYuan: 20, maxDeductRatio: 50, newUserCoupon: 10, nbDineAmt: 10, nbPickAmt: 10, nbDeliverAmt: 10, nbDineDays: 30, nbPickDays: 30, nbDeliverDays: 30, inviteReward: 5, discount: 88, maxOff: 5, fee: 8, mon: 3, wed: 5, rcOn: true, rcTiers: [{ r: 100, g: 6 }, { r: 200, g: 15 }, { r: 300, g: 25 }] },
  guodi: [
    { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on', img: '/images/base/霸王辣啵啵鱼.jpg' },
    { id: 'g2', name: '香辣啵啵鱼', price: 19, sub: '香辣浓郁 · 经典口味', intro: '香辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/香辣啵啵鱼.jpg' },
    { id: 'g3', name: '川味火锅', price: 23, sub: '川味麻辣 · 好滋味', intro: '川味麻辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/川味啵啵鱼.jpg' },
    { id: 'g4', name: '酱香啵啵鱼', price: 24, sub: '酱香浓郁 · 老少皆宜', intro: '酱香锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/酱香啵啵鱼.jpg' },
    { id: 'g5', name: '酸菜辣啵啵鱼', price: 27, sub: '酸辣爽口 · 够味', intro: '酸菜辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/酸菜辣啵啵鱼.jpg' },
    { id: 'g6', name: '泡椒啵啵鱼', price: 23, sub: '鲜酸开胃 · 泡椒香', intro: '泡椒锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/泡椒啵啵鱼.jpg' },
    { id: 'g7', name: '藤椒啵啵鱼', price: 26, sub: '藤椒麻香 · 够劲爽', intro: '藤椒锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/藤椒啵啵鱼.jpg' },
    { id: 'g8', name: '番茄辣啵啵鱼', price: 27, sub: '酸甜浓郁 · 不辣', intro: '番茄辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/番茄辣啵啵鱼.jpg' },
    { id: 'g9', name: '咖喱啵啵鱼', price: 26, sub: '浓香咖喱 · 好滋味', intro: '咖喱锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', img: '/images/base/咖喱啵啵鱼.jpg' }
  ],
  zones: [
    { zone: 2, price: 2, ico: '🥬', items: ['小白菜', '生菜', '油麦菜', '娃娃菜', '黄豆芽', '冬瓜', '南瓜', '粉丝', '宽粉', '兰花干', '年糕', '老豆腐', '腐竹', '花菜', '豆泡', '魔芋', '土豆', '土豆粉', '方便面'].map(n => ({ name: n, soldout: false })) },
    { zone: 3, price: 3, ico: '🥔', items: ['藕片', '香菇', '虾饺', '西兰花', '平菇', '火腿', '山药', '油豆皮', '千张', '豆干', '黄花', '干豇豆', '鸡蛋豆腐', '金针菇', '海鲜菇', '木耳', '小油条', '黄素毛肚'].map(n => ({ name: n, soldout: false })) },
    { zone: 4, price: 4, ico: '🍄', items: ['包心鱼丸', '午餐肉', '培根', '小酥肉', '广味香肠', '撒尿牛丸', '水晶包', '海带丝', '炸丸子', '炸蛋', '腰花肠', '藕盒', '虾丸', '蟹柳', '鱼豆腐', '鹌鹑蛋', '黄金蛋饺'].map(n => ({ name: n, soldout: false })) },
    { zone: 10, price: 10, ico: '🥩', items: ['千层肚', '卤肥肠', '奥尔良鸡排', '嫩牛肉', '虾滑', '麻辣肉片'].map(n => ({ name: n, soldout: false })) }
  ],
  drinks: [
    { id: 'd1', name: '可口可乐', price: 4, ico: '🥤', status: 'on' }, { id: 'd2', name: '雪碧', price: 4, ico: '🍶', status: 'on' },
    { id: 'd3', name: '芬达', price: 4, ico: '🍹', status: 'on' }, { id: 'd4', name: '醒目苹果味', price: 4, ico: '🍏', status: 'on' },
    { id: 'd5', name: '矿泉水', price: 3, ico: '💧', status: 'on' }
  ],
  // 主食 / 打包盒：锅底自带 2 人份主食，这里卖「额外加购」的米饭和打包盒
  extras: [
    { id: 'x1', cat: '主食', name: '米饭', price: 2, unit: '份', ico: '🍚', status: 'on', soldout: false, sort: 1 },
    { id: 'x2', cat: '打包盒', name: '啵啵鱼大号打包盒', price: 2, unit: '个', ico: '📦', status: 'on', soldout: false, sort: 2 },
    { id: 'x3', cat: '打包盒', name: '打包盒', price: 1, unit: '个', ico: '🥡', status: 'on', soldout: false, sort: 3 }
  ],
  packs: [
    { id: 'p1', name: '第二份锅底半价 · 双锅盛宴', tag: '', desc: '任意锅底×2 · 4人份主食任选', img: '/images/base/p1-shuangguo.png', price: 39.9, orig: 54, calc: { pot: 2, sides: [], drinks: 0 }, detail: ['任意锅底 ×2（第二份锅底半价）', '4人份主食任选（米饭/馒头自由组合）', '砂锅现做'] },
    { id: 'p2', name: '单人尝鲜套餐', tag: '', desc: '香辣锅底 · 2元素菜×2 · 主食1人份', img: '/images/base/p2-danren.png', price: 18.8, orig: 23, calc: { pot: 1, potFixed: true, sides: [[2, 2]], drinks: 0 }, detail: ['香辣啵啵鱼锅底', '2 元区素菜 ×2', '主食 1 人份任选（米饭/馒头）'] },
    { id: 'p3', name: '家庭欢享4人餐', tag: '立省14元', desc: '任意锅底×2 · 10元区配菜×3 · 饮料×4', img: '/images/base/all.jpg', price: 86, orig: 100, calc: { pot: 2, sides: [[10, 3]], drinks: 4 }, detail: ['任意锅底 ×2（各含2人主食）', '10元区配菜 ×3（肥牛卷/虾滑等任选）', '饮料 ×4'] },
    { id: 'p4', name: '闺蜜双人餐', tag: '人气TOP1', desc: '任意锅底×1 · 4元区配菜×4 · 饮料×2', img: '/images/base/all.jpg', price: 42, orig: 51, calc: { pot: 1, sides: [[4, 4]], drinks: 2 }, detail: ['任意锅底 ×1（含2人主食）', '4元区配菜 ×4（虾饺/藕片/山药等任选）', '饮料 ×2'] },
    { id: 'p5', name: '兄弟聚会4人餐', tag: '聚会首选', desc: '任意锅底×2 · 10元区×4 · 4元区×4 · 饮料×4', img: '/images/base/all.jpg', price: 99, orig: 126, calc: { pot: 2, sides: [[10, 4], [4, 4]], drinks: 4 }, detail: ['任意锅底 ×2（各含2人主食）', '10元区配菜 ×4（肥牛卷/毛肚等任选）', '4元区配菜 ×4', '饮料 ×4'] },
    { id: 'p6', name: '全家福3人餐', tag: '老少皆宜', desc: '任意锅底×1 · 3元区×4 · 4元区×4 · 饮料×3', img: '/images/base/all.jpg', price: 55, orig: 67, calc: { pot: 1, sides: [[3, 4], [4, 4]], drinks: 3 }, detail: ['任意锅底 ×1（含2人主食）', '3元区配菜 ×4', '4元区配菜 ×4', '饮料 ×3'] }
  ],
  banners: [
    { img: '/images/base/霸王辣啵啵鱼.jpg', cap: '招牌 · 霸王辣啵啵鱼', sub: '鲜辣入魂 · 含2人主食 23.00元/锅', link: 'coupons' },
    { img: '/images/base/番茄辣啵啵鱼.jpg', cap: '番茄辣啵啵鱼 · 酸甜不辣', sub: '老人小孩都爱吃', link: 'recharge' },
    { img: '/images/base/all.jpg', cap: '自选配菜柜 · 分区计价', sub: '2/3/4/10 元 · 按份自选', link: 'menu' }
  ],
  notices: [
    { title: '门店最新公告', time: '今日', content: '今日鲜鱼已到店！霸王辣啵啵鱼第二份锅底半价，欢迎下单～' },
    { title: '每周会员抵用券 · 周一/周三', time: '长期有效', content: '会员生效日起一个月内，每周一发一张 3.00元、每周三发一张 5.00元 抵用券，仅对应日期可用，限抵一份券面额内的配菜或饮料（无符合条件则不可用）；可与88折叠加：先抵扣，后享88折。' },
    { title: '充值优惠进行中', time: '长期有效', content: '充 100 送 6、充 200 送 15、充 300 送 25，充值金额即时到账、长期有效。' },
    { title: '邀请好友 · 双方有礼', time: '长期有效', content: '好友通过您的专属邀请码完成首单：好友得新人券（堂食/自提/外卖各一张，金额与有效期以门店设置为准），好友首单完成后您得 5.00元余额。同一手机号/微信号仅可被邀请一次。' }
  ]
};

// 金额取整：与云端 / util.moneyFloor 同口径（先四舍五入到分，去掉浮点噪声后再向下取到分）
const mf = v => Math.floor(Math.round(v * 1000) / 10) / 100;
const KEY = 'laxn_mock_db_v9'; // v9：新人券改为三类独立金额/天数 + 邀请奖励改余额，强制重建旧缓存
// 配菜条目查所属分区：优先 zone 字段，其次从规格「X元区/份」解析，最后按菜名全库反查（兼容老订单 zone=0）
function findZone(d, it) {
  const matchName = v => (typeof v === 'string' ? v : v.name) === it.name;
  let z = d.zones.find(x => x.zone === it.zone);
  if (!z) z = d.zones.find(x => x.zone === (parseInt(it.spec, 10) || -1));
  if (!z) z = d.zones.find(x => (x.items || []).some(matchName));
  return z;
}
// 抵用券发放：从 from 到 until 内的每周一一张 mon 元券、每周三一张 wed 元券（仅对应日期可用）
function buildCoupons(rules, from, until) {
  const list = [], p = n => (n < 10 ? '0' + n : '' + n);
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const endD = until ? new Date(until.getFullYear(), until.getMonth(), until.getDate()) : new Date(start.getFullYear(), start.getMonth(), start.getDate() + 30);
  for (let dt = new Date(start); dt.getTime() <= endD.getTime(); dt.setDate(dt.getDate() + 1)) {
    const wd = dt.getDay();
    if (wd !== 1 && wd !== 3) continue;
    const amt = wd === 1 ? rules.mon : rules.wed;
    if (!amt || amt <= 0) continue;
    list.push({ id: 'c' + (dt.getMonth() + 1) + 'm' + dt.getDate(), amt: amt, wd: wd, date: dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()), used: false });
  }
  return list;
}
// 新人券：堂食 / 自提 / 外送 各一张（每张抵一单），套餐不参与优惠（只抵非套餐商品），每单限用一张
// 金额与有效天数按场景独立取后台配置：金额 0 = 该场景停发；天数从领取当天起算
const NEWBIE_COUPON_DEFAULT = 10;
const NEWBIE_COUPON_MAX = 100;
const NEWBIE_DAYS_DEFAULT = 30;
const NB_SCOPES = [
  { id: 'nb_dine', scope: '堂食', amtKey: 'nbDineAmt', daysKey: 'nbDineDays' },
  { id: 'nb_pick', scope: '自提', amtKey: 'nbPickAmt', daysKey: 'nbPickDays' },
  { id: 'nb_deliver', scope: '外送', amtKey: 'nbDeliverAmt', daysKey: 'nbDeliverDays' }
];
function nbAmtOf(rules, s) {
  let v = rules && rules[s.amtKey];
  if (v === undefined || v === null || v === '') v = rules && rules.newUserCoupon;
  if (v === undefined || v === null || v === '') v = NEWBIE_COUPON_DEFAULT;
  const n = Number(v);
  if (!isFinite(n) || n < 0) return NEWBIE_COUPON_DEFAULT;
  return Math.min(Math.floor(n * 100) / 100, NEWBIE_COUPON_MAX);
}
function nbDaysOf(rules, s) {
  const n = Number(rules && rules[s.daysKey]);
  if (!isFinite(n) || n <= 0) return NEWBIE_DAYS_DEFAULT;
  return Math.min(Math.floor(n), 365);
}
function addDaysStr(base, days) {
  const d = base instanceof Date ? new Date(base.getTime()) : new Date(base || Date.now());
  d.setDate(d.getDate() + (Number(days) || 0));
  const p = x => (x < 10 ? '0' + x : '' + x);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function newbieCoupons(rules, base) {
  const out = [];
  NB_SCOPES.forEach(s => {
    const amt = nbAmtOf(rules, s);
    if (!amt) return;
    out.push({ id: s.id, amt, wd: 0, date: '', exp: addDaysStr(base, nbDaysOf(rules, s)), scope: s.scope, used: false });
  });
  return out;
}
// 发放/迁移：每人只发一次（用掉或过期都不再补发）；老数据那张通用 newbie 券换成三张分场景券
function ensureNewbie(u, rules) {
  if (!u) return false;
  const list = u.couponList = u.couponList || [];
  const legacy = list.find(c => c.id === 'newbie');
  if (legacy) {
    list.splice(list.indexOf(legacy), 1);
    if (!legacy.used) {
      NB_SCOPES.forEach(s => {
        const amt = nbAmtOf(rules, s) || Number(legacy.amt) || 0; // 该场景停发时保留原面额
        if (!amt || list.some(x => x.id === s.id)) return;
        list.push({ id: s.id, amt, wd: 0, date: '', exp: addDaysStr(null, nbDaysOf(rules, s)), scope: s.scope, used: false });
      });
    }
    u.nbIssued = true;
    return true;
  }
  if (u.nbIssued) return false;
  // 演示层的「新人判断」：已经消费过的账号不再补发（真实云端还会查手机号是否领过）
  if ((u.total || 0) > 0) { u.nbIssued = true; return true; }
  const fresh = newbieCoupons(rules);
  if (!fresh.length) return false;
  fresh.forEach(c => { if (!list.some(x => x.id === c.id)) list.push(c); });
  u.nbIssued = true;
  return true;
}
// 未使用的新人券面额跟随后台最新配置（后台改成 10 元，老用户手里的券也跟着变）
function syncNewbie(u, rules) {
  if (!u) return false;
  let changed = false;
  (u.couponList || []).forEach(c => {
    if (c.used || !/^nb_/.test(c.id)) return;
    const s = NB_SCOPES.find(x => x.id === c.id);
    if (!s) return;
    const amt = nbAmtOf(rules, s);
    if (amt > 0 && c.amt !== amt) { c.amt = amt; changed = true; }
  });
  return changed;
}
// 会员是否在有效期内（member 标记不会自动过期，以 memberExp 为准），与云端 memberValid 同口径
function memberValid(u) {
  if (!u || !u.member) return false;
  if (!u.memberExp) return true;
  return u.memberExp >= todayStr();
}
// 会员券持续补发：会员有效期内，每个生效周期覆盖未来一个月（至多到会员到期日）的周一/周三券，保留已用标记
function ensureCoupons(rules, u) {
  if (!u.member || !u.memberExp) return false;
  if (u.memberExp < todayStr()) return false; // 会员过期不再发
  const list = u.couponList = u.couponList || [];
  const end = new Date(); end.setDate(end.getDate() + 30);
  const exp = new Date(u.memberExp.replace(/-/g, '/'));
  if (exp < end) end.setTime(exp.getTime());
  let changed = false;
  buildCoupons(rules, new Date(), end).forEach(c => { if (!list.some(x => x.id === c.id)) { list.push(c); changed = true; } });
  return changed;
}
function todayStr() {
  const t = new Date(), p = n => (n < 10 ? '0' + n : '' + n);
  return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate());
}
function db() {
  let d = wx.getStorageSync(KEY);
  if (!d) {
    d = JSON.parse(JSON.stringify(SEED));
    // 演示用户会员到期日：今天起30天后动态生成（避免写死日期随时间过期导致发券/会员状态漂移）
    const mt = new Date(Date.now() + 30 * 24 * 3600 * 1000), mp = n => (n < 10 ? '0' + n : '' + n);
    const memberExp = mt.getFullYear() + '-' + mp(mt.getMonth() + 1) + '-' + mp(mt.getDate());
    d.user = { logged: true, phone: '133****7787', nick: '演示用户', points: 1286, balance: 26.5, member: true, memberExp, coupons: 2, invited: 3, code: 'BB8888', isAdmin: true };
    d.orders = [];
    d.addresses = [];
    d.pointlogs = [{ delta: 68, reason: '下单消费获得 · 订单A032', time: '10-19 18:22' }, { delta: 500, reason: '邀请奖励', time: '10-18 12:00' }, { delta: 96, reason: '下单消费获得 · 订单A028', time: '10-16 19:03' }];
    d.rechargelogs = [{ pay: 100, gift: 6, time: '10-19 18:22' }, { pay: 200, gift: 15, time: '10-05 12:03' }];
    wx.setStorageSync(KEY, d);
  }
  return d;
}
function save(d) { wx.setStorageSync(KEY, d); }

// 设置密码：店长在营销 / 会员 / 退单退款 保存前要输的密码（云端 = 环境变量 managePwd）
// 演示模式写死 888888，校验通过后发 5 分钟短期凭证，后续同类操作免重复输入
const MOCK_MANAGE_PWD = '888888';
const MOCK_PWD_TTL = 5 * 60 * 1000;
function checkPwd(data) {
  const raw = String((data && data.pwdToken) || '');
  if (raw) {
    const i = raw.indexOf('.');
    const exp = Number(raw.slice(0, i));
    if (exp > Date.now() && raw.slice(i + 1) === 'demo-sig') return null;
  }
  if (String((data && data.managePwd) || '') === MOCK_MANAGE_PWD) return null;
  return { ok: false, msg: '设置密码错误或已过期，请重新输入', pwdRequired: true };
}

// 商家角色：演示模式按登录页选的账号（店长/店员）；没有 wx 环境（Node 测试）按店长
// 与云端同口径：店长全开，店员只有订单 / 菜品 / 配菜柜
const OWNER_ONLY_ACTIONS = [
  'settings.save', 'menu.sortPacks', 'menu.saveBanners', 'table.save', 'table.remove', 'table.qrcode',
  'admin.members', 'admin.stats', 'admin.adjustPoints', 'pay.debug', 'debug.testDish',
  'staff.list', 'staff.save', 'staff.toggle', 'staff.remove', 'menu.seedExtras'
];
function demoRole() {
  try {
    const r = wx.getStorageSync('merchantRole');
    return r === 'staff' ? 'staff' : 'owner';
  } catch (e) { return 'owner'; }
}
function denyByRole(action, data) {
  if (demoRole() !== 'staff') return null;
  if (OWNER_ONLY_ACTIONS.indexOf(action) > -1) return { ok: false, msg: '仅店长可操作（当前为店员）' };
  // 活动套餐 / 首页 banner 属营销，店员只能维护锅底与饮料
  if ((action === 'menu.saveDish' || action === 'menu.deleteDish')
    && ['guodi', 'drinks', 'extras'].indexOf(data && data.kind) < 0) {
    return { ok: false, msg: '仅店长可操作（当前为店员）' };
  }
  if (action === 'order.refund') return { ok: false, msg: '仅店长可操作（当前为店员）' };
  return null;
}

function handle(action, data) {
  const d = db();
  if (!d.addresses) d.addresses = []; // 兼容旧本地库（地址簿功能上线前创建）
  if (!Array.isArray(d.extras)) d.extras = JSON.parse(JSON.stringify(SEED.extras)); // 主食/打包盒（旧库无此表）
  const denied = denyByRole(action, data);
  if (denied) return denied;
  // 营销 / 会员 / 退单退款：保存前必须过设置密码（与云端同口径）
  const needPwd = (action === 'menu.sortPacks' || action === 'admin.adjustPoints' || action === 'menu.saveBanners')
    || ((action === 'menu.saveDish' || action === 'menu.deleteDish') && ['packs', 'banners'].indexOf(data && data.kind) > -1)
    || (action === 'settings.save' && data && data.rules && Object.keys(data.rules).length > 0)
    || (action === 'order.refund' && data && data.byShop)
    // 店员管理：加人 / 删除 / 重新开通都要过设置密码（停用是收回权限，直接生效）
    || action === 'staff.save' || action === 'staff.remove'
    || (action === 'staff.toggle' && data && data.enable !== false);
  if (needPwd) {
    const bad = checkPwd(data);
    if (bad) return bad;
  }
  switch (action) {
    case 'menu.get': {
      // 自愈：旧缓存数据中锅底/饮料缺 id 时自动补齐并落库（菜品管理按 id 定位更新，缺 id 会被误判为新增）
      let healed = false;
      ['guodi', 'drinks'].forEach(k => (d[k] || []).forEach((x, idx) => {
        if (!x.id && !x._id) { x.id = k[0] + Date.now().toString(36) + '_' + idx; healed = true; }
      }));
      if (healed) save(d);
      return { store: d.store, rules: d.rules, guodi: d.guodi, zones: d.zones, drinks: d.drinks, packs: d.packs, banners: d.banners, notices: d.notices, extras: d.extras || [], sideStatus: {} };
    }
    case 'menu.seedExtras': {
      // 一键补种主食/打包盒（与云端同口径：按 名称+分类 判重，幂等）
      const rows = JSON.parse(JSON.stringify(SEED.extras || []));
      if (!Array.isArray(d.extras)) d.extras = [];
      let added = 0, existed = 0;
      rows.forEach(raw => {
        const dup = d.extras.find(x => x.name === raw.name && (x.cat || '') === (raw.cat || ''));
        if (dup) { existed++; return; }
        d.extras.push(raw); added++;
      });
      if (added) save(d);
      return { ok: true, added, existed, total: rows.length, msg: '已写入 ' + added + ' 项' + (existed ? '，跳过已存在 ' + existed + ' 项' : '') };
    }
    case 'user.get':
      if (d.user.logged) {
        let ch = false;
        // 新人三张券（堂食/自取/外送各一张）补发，兼容存量用户
        if (ensureNewbie(d.user, d.rules)) ch = true;
        if (syncNewbie(d.user, d.rules)) ch = true;
        // 会员券：有效期内按生效周期持续补发
        if (ensureCoupons(d.rules, d.user)) ch = true;
        if (ch) save(d);
      }
      return { user: d.user };
    case 'user.login': {
      d.user.logged = true;
      d.user.isAdmin = true; // 演示模式：演示账号视为管理员
      if (data && data.phone) d.user.phone = data.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
      save(d);
      return { user: d.user, isAdmin: true };
    }
    case 'merchant.check': {
      // 演示模式：角色来自登录页选的账号（云端由云函数按 superman / staff 名单验证）
      const r = demoRole();
      return { ok: true, isAdmin: true, role: r, roleName: r === 'staff' ? '店员' : '店长', configured: true, pwdConfigured: true };
    }
    case 'merchant.verifyPwd': {
      if (demoRole() !== 'owner') return { ok: false, msg: '仅店长可操作（当前为店员）' };
      if (String((data && data.pwd) || '') !== MOCK_MANAGE_PWD) return { ok: false, msg: '设置密码错误' };
      const exp = Date.now() + MOCK_PWD_TTL;
      return { ok: true, token: exp + '.demo-sig', exp, ttl: MOCK_PWD_TTL };
    }
    case 'user.bindPhone': {
      // 首次授权绑定：手机号 + 昵称写入用户
      d.user.logged = true;
      d.user.isAdmin = true;
      if (data && data.nick) d.user.nick = data.nick;
      if (data && data.phone) d.user.phone = data.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
      save(d);
      return { ok: true, user: d.user, isAdmin: true };
    }
    case 'user.buyMember': {
      const base = d.user.member && d.user.memberExp ? new Date(d.user.memberExp.replace(/-/g, '/')) : new Date();
      base.setDate(base.getDate() + 30);
      d.user.member = true;
      const p = n => (n < 10 ? '0' + n : '' + n);
      d.user.memberExp = base.getFullYear() + '-' + p(base.getMonth() + 1) + '-' + p(base.getDate());
      // 会员生效日发券：生效日起一个月内（至多到新有效期）每周一3元/周三5元，保留已用标记
      const cap = new Date(); cap.setDate(cap.getDate() + 30);
      const until = base < cap ? base : cap;
      const listC = d.user.couponList = d.user.couponList || [];
      buildCoupons(d.rules, new Date(), until).forEach(c => { if (!listC.some(x => x.id === c.id)) listC.push(c); });
      save(d);
      return { user: d.user };
    }
    case 'user.recharge': {
      const tier = d.rules.rcTiers.find(t => t.r === data.pay);
      const gift = d.rules.rcOn && tier ? tier.g : 0;
      d.user.balance = Math.floor((d.user.balance + data.pay + gift) * 100) / 100;
      d.rechargelogs.unshift({ pay: data.pay, gift, time: '刚刚' });
      save(d);
      return { user: d.user, gift, logs: d.rechargelogs };
    }
    case 'user.rechargeLogs':
      return { logs: d.rechargelogs };
    case 'user.balanceLogs':
      return { logs: d.balancelogs || [] };
    case 'user.pointsLog':
      return { logs: d.pointlogs };
    case 'order.create': {
      // 售罄校验：锅底/饮料/套餐/配菜/主食/打包盒 任一售罄则拒绝下单
      const extraOf = it => (d.extras || []).find(x => x.name === it.name && (x.cat || '') === (it.cat || ''));
      const sold = (data.items || []).find(it => {
        if (it.cat === '锅底') { const g = d.guodi.find(x => x.name === it.name); return g && g.soldout ? g : null; }
        if (it.cat === '饮料') { const dk = d.drinks.find(x => x.name === it.name); return dk && dk.soldout ? dk : null; }
        if (it.cat === '套餐') { const pk = d.packs.find(x => x.name === it.name); return pk && pk.soldout ? pk : null; }
        if (it.cat === '主食' || it.cat === '打包盒') { const ex = extraOf(it); return ex && ex.soldout ? ex : null; }
        if (it.cat === '配菜柜') {
          const z = findZone(d, it);
          if (!z) return null;
          const it2 = (z.items || []).find(x => (typeof x === 'string' ? x : x.name) === it.name);
          return it2 && typeof it2 === 'object' && it2.soldout ? { name: it.name } : null;
        }
        return null;
      });
      if (sold) return { ok: false, msg: (sold.name || '部分商品') + '已售罄，请调整购物车' };
      // 锅底必选（套餐自带锅底，视为已选）
      if (!(data.items || []).some(it => (it.cat === '锅底' || it.cat === '套餐') && it.qty > 0)) {
        return { ok: false, msg: '锅底为必选，请先选择锅底' };
      }
      // 服务端计价：按当前菜单价格重算，为每个条目补 price（与云端行为一致）
      const priceOf = it => {
        if (it.cat === '锅底') { const g = d.guodi.find(x => x.name === it.name); return g ? g.price : 0; }
        if (it.cat === '配菜柜') { const z = findZone(d, it); return z ? z.price : 0; }
        if (it.cat === '饮料') { const dk = d.drinks.find(x => x.name === it.name); return dk ? dk.price : 0; }
        if (it.cat === '套餐') { const pk = d.packs.find(x => x.name === it.name); return pk ? pk.price : 0; }
        if (it.cat === '主食' || it.cat === '打包盒') { const ex = extraOf(it); return ex ? ex.price : 0; }
        return 0;
      };
      const items = (data.items || []).map(it => Object.assign({}, it, { price: priceOf(it) }));
      const subtotal = mf(items.reduce((s, i) => s + i.price * i.qty, 0));
      // 打包盒：每口锅 1 个大盒、每份米饭 1 个米饭盒，自提/外送收，堂食不收（与云端同口径）
      const packBox = data.type === '堂食'
        ? { pot: 0, rice: 0 }
        : util.packBoxesOf(items, d.packs || []);
      const packFee = util.packFeeOf(d.store, data.type, items, d.packs || []);
      // 抵用券：会员券（周一/周三）限价抵一份 ≤券面额 配菜/饮料；新人券立抵面额但不抵套餐
      // 规则：套餐不参与任何优惠 —— 券只作用于非套餐商品，整单都是套餐时券不可用；一次只能用一张
      if (Array.isArray(data.couponIds) && data.couponIds.filter(Boolean).length > 1) {
        return { ok: false, msg: '一次只能使用一张优惠券' };
      }
      let couponOff = 0, couponName = '';
      let memberOff = (typeof data.memberOff === 'number') ? data.memberOff : 0;
      let total = (typeof data.total === 'number') ? data.total : 0;
      if (data.couponId && d.user.logged) {
        const c = (d.user.couponList || []).find(x => x.id === data.couponId);
        if (!c || c.used) return { ok: false, msg: '抵用券不可用' };
        const packSub = mf(items.filter(it => it.cat === '套餐').reduce((s, i) => s + i.price * i.qty, 0));
        const subNoPack = mf(subtotal - packSub);
        if (packSub > 0 && subNoPack <= 0) return { ok: false, msg: '套餐不参与优惠，本单仅含套餐，优惠券不可用' };
        if (c.wd === 0) {
          // 新人券分场景：堂食/自取/外送各一张，只在对应就餐方式可用；有效期按各自配置天数
          if (c.scope && c.scope !== data.type) return { ok: false, msg: '该券仅限' + c.scope + '订单使用' };
          if (c.exp && c.exp < todayStr()) return { ok: false, msg: '该新人券已过期（有效期至 ' + c.exp + '）' };
          // 法定节假日 / 情人节 / 圣诞节：新人券不可用（与云端 order.create 同口径）
          const hd = holidays.blockOf(todayStr());
          if (hd) return { ok: false, msg: '今天是' + hd + '，新人券不可用（' + holidays.RULE_SCOPE + '）' };
          if (subNoPack <= 0) return { ok: false, msg: '套餐不参与优惠，优惠券不可用' };
          couponOff = Math.min(c.amt, subNoPack);
          couponName = '新人' + (c.scope === '外送' ? '外卖' : (c.scope || '')) + '券';
        } else {
          if (c.date !== todayStr()) return { ok: false, msg: '抵用券不可用（仅对应周一/周三当天可用）' };
          if (!memberValid(d.user)) return { ok: false, msg: '会员已到期，会员抵用券不可用' };
          const q = items.filter(it => (it.cat === '配菜柜' || it.cat === '饮料') && it.price <= c.amt);
          if (!q.length) return { ok: false, msg: '订单中没有 ' + c.amt + ' 元及以内的配菜/饮料，抵用券不可用' };
          const best = q.reduce((b, it) => (it.price > b.price ? it : b), q[0]);
          couponOff = best.price;
          couponName = (c.wd === 1 ? '周一' : '周三') + c.amt + '元券（' + best.name + '）';
        }
        c.used = true;
        // 券后余额 = 非套餐小计 − 券抵扣（与云端同口径：套餐不参与券与折）
        const noPackRemain = Math.max(0, mf(subNoPack - couponOff));
        if (memberValid(d.user) && d.rules.discount > 0 && d.rules.discount < 100 && noPackRemain > 0) {
          const cap = (typeof d.rules.maxOff === 'number') ? d.rules.maxOff : 5;
          memberOff = Math.min(mf(noPackRemain * (100 - d.rules.discount) / 100), cap, noPackRemain);
        } else memberOff = 0;
        const fee = data.type === '外送' ? (d.store.deliveryFee || 0) : (typeof data.fee === 'number' ? data.fee : 0);
        total = mf(Math.max(0, subtotal - couponOff - memberOff - (data.deduct || 0) + fee + packFee));
      }
      const no = 'A0' + (36 + d.orders.length + 1);
      // 取餐码：堂食/自提生成4位数字码，便于商家叫号取餐（外送无）
      const pickupCode = data.type === '外送' ? '' : String(1000 + Math.floor(Math.random() * 9000));
      // 桌号只对堂食有意义，与云端 order.create 口径一致
      const tableNo = data.type === '堂食' ? String(data.tableNo || '') : '';
      d.orders.unshift(Object.assign({}, data, { tableNo, items, subtotal, couponOff, couponName, memberOff, packFee, packPot: packBox.pot, packRice: packBox.rice, total, no, pickupCode, status: '待支付', time: '刚刚', paid: false, payType: '', balanceUse: 0 }));
      // 外送订单自动保存地址簿（地址+联系人+电话完全相同则不重复，仅置顶）
      if (data.type === '外送' && data.address) {
        const ex = (d.addresses || []).find(a => a.address === data.address && a.cname === (data.cname || '') && a.contact === (data.contact || ''));
        if (ex) { ex.createTime = Date.now(); d.addresses.sort((a, b) => b.createTime - a.createTime); }
        else d.addresses.unshift({ id: 'a' + (d.addresses.length + 1), cname: data.cname || '', contact: data.contact || '', address: data.address, lat: data.lat || 0, lng: data.lng || 0, createTime: Date.now() });
      }
      if (d.user.logged) {
        d.user.points = d.user.points - Math.round((data.deduct || 0) * d.rules.pointsPerYuan) + Math.round(total * d.rules.earnPerYuan);
        d.pointlogs.unshift({ delta: Math.round(total * d.rules.earnPerYuan), reason: '下单消费获得 · 订单' + no, time: '刚刚' });
        if (data.deduct > 0) d.pointlogs.unshift({ delta: -Math.round(data.deduct * d.rules.pointsPerYuan), reason: '积分抵扣 · 订单' + no, time: '刚刚' });
      }
      save(d);
      return { ok: true, no, total, tableNo, pickupCode };
    }
    case 'pay.create': {
      // 演示模式：不产生真实扣款，直接视为支付成功（与云端 PAY.ENABLED=false 行为一致）
      const t = data.bizType;
      if (t === 'order') {
        const o = d.orders.find(x => x.no === data.no);
        if (!o) return { ok: false, msg: '订单不存在' };
        if (o.paid) return { ok: false, msg: '订单已支付' };
        const use = Math.min(Math.floor((Number(data.useBalance) || 0) * 100) / 100, Math.max(0, o.total || 0));
        if (use > 0) {
          if ((d.user.balance || 0) < use) return { ok: false, msg: '余额不足，请改选微信支付' };
          d.user.balance = Math.floor((d.user.balance - use) * 100) / 100;
          if (!d.balancelogs) d.balancelogs = [];
          d.balancelogs.unshift({ delta: -use, reason: '订单支付 · ' + o.no, method: '余额支付', time: '刚刚' });
        }
        o.paid = true;
        o.status = '待接单';
        o.balanceUse = use;
        o.payType = use > 0 ? (use >= o.total ? '余额支付' : '余额+微信支付') : '微信支付';
        save(d);
        return { ok: true, settled: true, payNo: 'P' + o.no, amount: Math.max(0, o.total - use), user: d.user };
      }
      if (t === 'member') {
        const base = d.user.member && d.user.memberExp ? new Date(d.user.memberExp.replace(/-/g, '/')) : new Date();
        base.setDate(base.getDate() + 30);
        d.user.member = true;
        const p = n => (n < 10 ? '0' + n : '' + n);
        d.user.memberExp = base.getFullYear() + '-' + p(base.getMonth() + 1) + '-' + p(base.getDate());
        const cap = new Date(); cap.setDate(cap.getDate() + 30);
        const until = base < cap ? base : cap;
        const listC = d.user.couponList = d.user.couponList || [];
        buildCoupons(d.rules, new Date(), until).forEach(c => { if (!listC.some(x => x.id === c.id)) listC.push(c); });
        save(d);
        return { ok: true, settled: true, payNo: 'PM' + Date.now(), user: d.user };
      }
      if (t === 'recharge') {
        const pay = Math.floor(Number(data.pay) || 0);
        if (pay < 1) return { ok: false, msg: '充值金额不合法' };
        const tier = (d.rules.rcTiers || []).find(x => x.r === pay);
        const gift = d.rules.rcOn && tier ? tier.g : 0;
        d.user.balance = Math.floor((d.user.balance + pay + gift) * 100) / 100;
        d.rechargelogs.unshift({ pay, gift, time: '刚刚' });
        save(d);
        return { ok: true, settled: true, payNo: 'PR' + Date.now(), user: d.user, gift };
      }
      return { ok: false, msg: '未知支付类型' };
    }
    case 'pay.query':
      return { ok: true, status: '已支付', payNo: data.payNo };
    case 'order.cancel': {
      const o = d.orders.find(x => x.no === data.no);
      if (!o) return { ok: false, msg: '订单不存在' };
      if (o.paid) return { ok: false, msg: '已支付订单不能取消' };
      o.status = '已取消';
      save(d);
      return { ok: true };
    }
    case 'order.pay': {
      // 支付订单：余额支付 / 微信支付 / 余额+微信（余额部分即时扣减并记流水）
      const o = d.orders.find(x => x.no === data.no);
      if (!o) return { ok: false, msg: '订单不存在' };
      if (o.paid) return { ok: true, user: d.user };
      const use = Math.min(Math.round((Number(data.balanceUse) || 0) * 100) / 100, Math.max(0, o.total));
      if (use > 0) {
        if ((d.user.balance || 0) < use) return { ok: false, msg: '余额不足，请选择微信支付' };
        d.user.balance = Math.floor((d.user.balance - use) * 100) / 100;
        if (!d.balancelogs) d.balancelogs = [];
        d.balancelogs.unshift({ delta: -use, reason: '订单支付 · ' + o.no, method: data.method, time: '刚刚' });
      }
      o.paid = true;
      o.payType = data.method === '余额' ? '余额支付' : (data.method === '余额+微信' ? '余额+微信支付' : '微信支付');
      o.balanceUse = use;
      save(d);
      return { ok: true, user: d.user };
    }
    case 'order.refund': {
      // 演示模式退款：直接标记已退款，余额支付把金额加回余额
      const o = d.orders.find(x => x.no === data.no);
      if (!o) return { ok: false, msg: '订单不存在' };
      if (o.status === '已退款') return { ok: true, already: true, refundAmount: o.total };
      if (!o.paid) return { ok: false, msg: '未支付的订单无需退款' };
      if (o.payType === '余额支付' || (o.balanceUse || 0) > 0) {
        d.user.balance = Math.floor((d.user.balance + (o.balanceUse || o.total)) * 100) / 100;
      }
      o.status = '已退款';
      o.refundTime = Date.now();
      o.refundAmount = o.total;
      save(d);
      return { ok: true, refundAmount: o.total, user: d.user };
    }
    case 'order.list':
    case 'order.merchantList':
      return { orders: d.orders };
    case 'order.pending':
      // 未处理订单提醒：与云端同口径（仅已支付的「待接单」）
      return { ok: true, pending: (d.orders || []).filter(o => o.status === '待接单' && o.paid !== false).length };
    case 'order.detail': {
      const o = d.orders.find(x => x.no === data.no);
      return { order: o };
    }
    case 'addr.list':
      return { list: d.addresses || [] };
    case 'addr.delete': {
      const i = (d.addresses || []).findIndex(a => a.id === data.id);
      if (i >= 0) d.addresses.splice(i, 1);
      save(d);
      return { ok: true };
    }
    case 'order.updateStatus': {
      const o = d.orders.find(x => x.no === data.no);
      if (o) o.status = data.status;
      save(d);
      return { ok: true };
    }
    /* 桌码：演示模式没有云存储，无法真正生成小程序码，只维护桌号列表 */
    case 'table.list': {
      d.tables = d.tables || [];
      return { ok: true, tables: d.tables };
    }
    case 'table.save': {
      d.tables = d.tables || [];
      const raw = (data.numbers && data.numbers.length) ? data.numbers : [data.no];
      const list = raw.map(v => String(v || '').trim().toUpperCase()).filter(Boolean);
      // 与云端同口径：小程序码 scene 不支持中文/空格，录入时就拦掉
      const bad = list.filter(no => !/^[0-9A-Za-z_-]{1,10}$/.test(no));
      if (bad.length) return { ok: false, msg: '桌号只能用字母/数字/下划线/短横线（如 A1、B12）：小程序码不支持「' + bad[0] + '」这种写法' };
      const added = [];
      list.forEach(no => {
        if (no && !d.tables.some(t => t.no === no)) {
          d.tables.push({ no, sort: d.tables.length + 1, qrFileID: '' });
          added.push(no);
        }
      });
      save(d);
      return { ok: true, added, skipped: [] };
    }
    case 'table.remove': {
      d.tables = (d.tables || []).filter(t => t.no !== String(data.no || '').trim().toUpperCase());
      save(d);
      return { ok: true };
    }
    case 'table.qrcode':
      return { ok: false, msg: '演示模式不支持生成小程序码，请接入云开发后使用' };
    /* 店员管理：演示模式存本地数组，口径与云端一致（店长专属 + 加人需密码） */
    case 'staff.list':
      d.staffs = d.staffs || [];
      return { ok: true, list: d.staffs.map(x => Object.assign({}, x, { bound: true })), env: [], max: 20 };
    case 'staff.save': {
      d.staffs = d.staffs || [];
      const phone = String((data && data.phone) || '').replace(/\D/g, '');
      if (!/^1\d{10}$/.test(phone)) return { ok: false, msg: '请填写 11 位手机号' };
      const name = String((data && data.name) || '').trim().slice(0, 12);
      const id = (data && data._id) || '';
      if (d.staffs.some(x => x.phone === phone && x._id !== id)) return { ok: false, msg: '该手机号已在店员列表里' };
      if (id) {
        const i = d.staffs.findIndex(x => x._id === id);
        if (i < 0) return { ok: false, msg: '店员记录不存在，请刷新后重试' };
        d.staffs[i] = Object.assign({}, d.staffs[i], { phone, name });
      } else {
        if (d.staffs.length >= 20) return { ok: false, msg: '最多添加 20 名店员' };
        d.staffs.push({ _id: 'sf' + Date.now().toString(36), phone, name, enable: true, createTime: Date.now() });
      }
      save(d);
      return { ok: true, phone, name, bound: true };
    }
    case 'staff.toggle': {
      d.staffs = d.staffs || [];
      const i = d.staffs.findIndex(x => x._id === (data && data._id));
      if (i < 0) return { ok: false, msg: '店员记录不存在，请刷新后重试' };
      d.staffs[i].enable = data.enable !== false;
      save(d);
      return { ok: true, enable: d.staffs[i].enable };
    }
    case 'staff.remove':
      d.staffs = (d.staffs || []).filter(x => x._id !== (data && data._id));
      save(d);
      return { ok: true };
    case 'invite.info': {
      const amt = Math.max(0, Number(d.rules.inviteReward) || 0);
      return {
        code: d.user.code, count: d.user.invited, reward: amt,
        records: [{ name: '微信用户_7788', time: '10-18', status: '已发放', reward: (amt || 5) + '元余额' }]
      };
    }
    case 'invite.qrcode':
      // 演示模式没有云调用权限，生成不了真实小程序码；给出明确指引而不是假图
      return { ok: false, msg: '演示模式无法生成小程序码，请用体验版/正式版打开「邀请有礼」页生成' };
    case 'admin.members':
      return { members: [
        { name: '张女士', phone: '138****6621', points: 1286, total: 1286, inviter: '—' },
        { name: '微信用户_7788', phone: '159****3302', points: 500, total: 96, inviter: '张女士' },
        { name: '李朋友', phone: '186****0917', points: 320, total: 322, inviter: '—' }
      ] };
    case 'admin.stats':
      return { today: { amount: '1,286.00元', orders: 38, avg: '33.80元', pending: d.orders.filter(o => o.status === '待接单').length },
        recharge: { total: '2,614.00元', gift: '214.00元', count: 23, avg: '114.00元' },
        top: [{ name: '霸王辣啵啵鱼（含主食）', num: '26 锅', amt: '588.00元' }, { name: '川味啵啵鱼（含主食）', num: '21 锅', amt: '483.00元' }, { name: '配菜柜·4元区', num: '74 份', amt: '296.00元' }] };
    case 'settings.save': {
      Object.assign(d.store, data.store || {});
      const r = Object.assign({}, data.rules || {});
      // 与云端同口径夹紧：金额 0–100、有效天数 1–365、邀请奖励 0–200；旧积分字段不再落库
      NB_SCOPES.forEach(s => {
        if (r[s.amtKey] !== undefined) r[s.amtKey] = Math.min(Math.max(0, Number(r[s.amtKey]) || 0), NEWBIE_COUPON_MAX);
        if (r[s.daysKey] !== undefined) r[s.daysKey] = Math.min(Math.max(1, Math.floor(Number(r[s.daysKey]) || 0) || NEWBIE_DAYS_DEFAULT), 365);
      });
      if (r.inviteReward !== undefined) r.inviteReward = Math.min(Math.max(0, Number(r.inviteReward) || 0), 200);
      delete r.inviterPoints;
      Object.assign(d.rules, r);
      save(d);
      return { ok: true };
    }
    case 'menu.saveBanners': {
      // 首页轮播图整组保存（与云端同口径：最多 5 张，按数组顺序 = 展示顺序，未指定跳转按位置兜底）
      const LINKS = ['coupons', 'recharge', 'menu', 'member', 'points'];
      const rows = (Array.isArray(data.items) ? data.items : []).slice(0, 5).map((it, i) => ({
        cap: String(it.cap || '').slice(0, 40),
        sub: String(it.sub || '').slice(0, 60),
        img: String(it.img || '').slice(0, 300),
        link: LINKS.indexOf(it.link) > -1 ? it.link : (LINKS[i] || 'menu'),
        on: it.on !== false,
        sort: i + 1
      }));
      d.banners = rows;
      save(d);
      return { ok: true, count: rows.length };
    }
    case 'menu.saveDish': {
      const list = d[data.kind];
      const key = data.item._id || data.item.id;
      // 兼容无 id 的旧数据（如历史饮料种子）：优先按「编辑前的原名称 srcName」兜底匹配（改名保存时不至于匹配失败），否则按当前名称
      const fallbackName = data.srcName || data.item.name;
      let i = key ? list.findIndex(x => (x._id || x.id) === key)
        : list.findIndex(x => !x._id && !x.id && x.name === fallbackName);
      if (i >= 0) list[i] = Object.assign({}, list[i], data.item);
      else list.push(Object.assign({
        id: 'pu' + Date.now().toString(36) + Math.floor(Math.random() * 100), // 新增自动生成 id（排序/编辑依赖）
        sort: list.reduce((m, x) => Math.max(m, x.sort || 0), 0) + 1
      }, data.item));
      save(d);
      return { ok: true };
    }
    case 'menu.sortPacks': {
      const order = data.order || [];
      d.packs.sort((a, b) => {
        const ia = order.indexOf(a._id || a.id), ib = order.indexOf(b._id || b.id);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
      save(d);
      return { ok: true };
    }
    case 'menu.deleteDish': {
      const list = d[data.kind];
      if (!list) return { ok: false, msg: '非法类型' };
      const i = list.findIndex(x => (x._id || x.id || x.name) === data.id || x.name === data.id);
      if (i >= 0) list.splice(i, 1);
      save(d);
      return { ok: true };
    }
    case 'menu.saveZone': {
      const z = d.zones.find(x => x.zone === data.zone.zone);
      if (z) Object.assign(z, data.zone);
      save(d);
      return { ok: true };
    }
    case 'invite.bind':
      if (data && data.code && data.code !== d.user.code) d.user.inviteBound = data.code;
      save(d);
      return { ok: true };
    case 'admin.adjustPoints': {
      d.user.points = d.user.points + (data.delta || 0);
      d.pointlogs.unshift({ delta: data.delta || 0, reason: '商家调整', time: '刚刚' });
      save(d);
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}
module.exports = { handle, db };

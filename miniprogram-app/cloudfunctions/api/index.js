// 云函数 api —— 统一业务入口（action 路由）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// ===== 支付：配置集中在 pay.js（ENABLED / MCH_ID / ENV_ID / CALLBACK_FN）=====
const wxpay = require('./pay.js');
const PAY = wxpay.PAY;
const PAY_TIMEOUT = PAY.TIMEOUT_MIN * 60 * 1000;

// ===== 商家管理：管理员 openid 白名单 =====
// 来源：云函数配置中的环境变量 superman（多个管理员 openid 以英文逗号 "," 分割）
// 所有管理接口均按调用者 openid 逐一验证；客户端 token 仅作页面展示用，不作为鉴权依据
function adminOpenids() {
  return String(process.env.superman || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
}
function isAdmin(openid) { return adminOpenids().indexOf(openid) > -1; }

const COL = {
  store: 'settings', users: 'users', guodi: 'guodi', zones: 'zones', drinks: 'drinks',
  packs: 'packs', banners: 'banners', notices: 'notices', orders: 'orders',
  pointlogs: 'pointlogs', rechargelogs: 'rechargelogs', invites: 'invites', addresses: 'addresses', balancelogs: 'balancelogs',
  payorders: 'payorders'
};

function moneyFloor(v) {
  const cents = Math.floor(Math.round(v * 1000) / 10);
  return cents / 100;
}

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
async function getRules() {
  const r = await db.collection(COL.store).doc('rules').get().catch(() => null);
  return r ? r.data : null;
}
async function getUser(openid) {
  const r = await db.collection(COL.users).where({ openid }).get();
  return r.data[0] || null;
}
// 以微信 openID 为唯一标识自动创建账号（首次访问静默注册，手机号后续绑定）
async function createUser(openid, data) {
  data = data || {};
  const u = {
    openid, phone: data.phone || '', nick: data.nick || '微信用户',
    points: 0, balance: 0, member: false, memberExp: '',
    coupons: data.phone ? 1 : 0, invited: 0, code: memberCode(), total: 0,
    couponList: [Object.assign({}, NEWBIE_COUPON)],
    createTime: nowStr()
  };
  await db.collection(COL.users).add({ data: u });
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
// 新人体验券：新注册用户一张，下单立抵 5 元（可与套餐同用，不抵套餐费用），不限日期
const NEWBIE_COUPON = { id: 'newbie', amt: 5, wd: 0, date: '', used: false };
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
  if (!list.some(c => c.id === 'newbie')) list.push(Object.assign({}, NEWBIE_COUPON));
  buildCoupons(rules, new Date(), until).forEach(c => { if (!list.some(x => x.id === c.id)) list.push(c); });
  await db.collection(COL.users).doc(u._id).update({ data: { member: true, memberExp: exp, couponList: list } });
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

// 订单支付成功后的结算：核销券 + 扣积分 + 累计消费 + 返积分 + 首单邀请奖励
// 所有「花钱才该给的东西」都放在这里，未支付订单不再预扣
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
  // 4) 首单邀请奖励
  if (u.inviter && !u.firstDone) {
    const inv = await db.collection(COL.invites).where({ inviteeOpenid: order.openid }).get();
    if (inv.data[0] && inv.data[0].status !== '已发放') {
      await db.collection(COL.invites).doc(inv.data[0]._id).update({ data: { status: '已发放', time: order.time } });
      await db.collection(COL.users).where({ openid: u.inviter }).update({ data: { points: _.inc(rules.inviterPoints), invited: _.inc(1) } });
      await db.collection(COL.pointlogs).add({ data: { openid: u.inviter, delta: rules.inviterPoints, reason: '邀请好友完成首单', time: order.time } });
    }
    await db.collection(COL.users).doc(u._id).update({ data: { firstDone: true } });
  }

  // 5) 订单转「待接单」，进入商家视野
  await db.collection(COL.orders).doc(order._id).update({
    data: { payType: order.payType || '微信支付', status: '待接单', settling: false }
  });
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
  return { ok: true, refundAmount, wxRefunded, balanceRefund, user: await getUser(o.openid) };
}

exports.main = async (event) => {
  // 支付结果回调走这里：微信侧调用不带 action，必须最先拦截，否则会落到 default 分支
  if (isPayNotify(event)) return handlePayNotify(event);

  const { OPENID } = cloud.getWXContext();
  const { action, data = {} } = event;

  try {
    switch (action) {

    /* ================= 用户 ================= */
    case 'user.login': {
      let u = await getUser(OPENID);
      if (!u) {
        // openID 唯一标识：无账号则自动创建
        u = await createUser(OPENID, data);
      } else if (data.phone && !u.phone) {
        u.phone = data.phone; u.coupons = (u.coupons || 0) + 1; // 首次授权手机号送新人券
        // 新注册用户发放新人体验券（兼容存量用户）
        const list = u.couponList = u.couponList || [];
        if (!list.some(c => c.id === 'newbie')) list.push(Object.assign({}, NEWBIE_COUPON));
        await db.collection(COL.users).doc(u._id).update({ data: { phone: u.phone, coupons: u.coupons, couponList: list } });
      }
      return { ok: true, user: u, isAdmin: isAdmin(OPENID) };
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
      const upd = { phone };
      if (data.nick) upd.nick = String(data.nick).slice(0, 20);
      await db.collection(COL.users).doc(u._id).update({ data: upd });
      u.phone = phone;
      if (data.nick) u.nick = upd.nick;
      return { ok: true, user: u, isAdmin: isAdmin(OPENID) };
    }
    case 'user.get': {
      let u = await getUser(OPENID);
      if (!u) u = await createUser(OPENID, data); // 首次访问自动建号，返回新账号信息
      let ch = false;
      if (u) {
        // 新人体验券补发（兼容存量用户） + 会员券有效期内按生效周期持续补发
        if (!(u.couponList || []).some(c => c.id === 'newbie')) { (u.couponList = u.couponList || []).push(Object.assign({}, NEWBIE_COUPON)); ch = true; }
        const rules = await getRules();
        if (ensureCoupons(rules, u)) ch = true;
        if (ch) await db.collection(COL.users).doc(u._id).update({ data: { couponList: u.couponList } });
      }
      return { ok: true, user: u, isAdmin: isAdmin(OPENID) };
    }
    case 'user.buyMember': {
      // 兼容旧调用：仅模拟支付模式下允许直接开通，避免客户端绕过支付白嫖会员
      if (PAY.ENABLED) return { ok: false, msg: '请通过 pay.create 发起支付', needPay: true };
      const r = await grantMember(OPENID);
      return { ok: true, memberExp: r.memberExp, fee: r.fee };
    }

    /* ================= 菜单/门店 ================= */
    case 'menu.get': {
      const [store, rules, guodi, zones, drinks, packs, banners, notices] = await Promise.all([
        getStore(), getRules(),
        db.collection(COL.guodi).orderBy('sort', 'asc').get(),
        db.collection(COL.zones).orderBy('zone', 'asc').get(),
        db.collection(COL.drinks).get(),
        db.collection(COL.packs).get(),
        db.collection(COL.banners).orderBy('sort', 'asc').get(),
        db.collection(COL.notices).get()
      ]);
      packs.data.sort((a, b) => (a.sort || 0) - (b.sort || 0)); // 活动套餐按商家排序展示
      return { ok: true, store: store.data || store, rules: rules.data || rules,
        guodi: guodi.data, zones: zones.data, drinks: drinks.data,
        packs: packs.data, banners: banners.data, notices: notices.data };
    }
    case 'menu.saveDish': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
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
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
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
    case 'menu.deleteDish': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
      const kinds = ['guodi', 'drinks', 'packs', 'banners'];
      if (kinds.indexOf(data.kind) < 0) return { ok: false, msg: '非法类型' };
      if (!data.id) return { ok: false, msg: '缺少 id' };
      await db.collection(COL[data.kind]).doc(data.id).remove();
      return { ok: true };
    }
    case 'menu.saveZone': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
      const z = data.zone;
      const r = await db.collection(COL.zones).where({ zone: z.zone }).get();
      if (r.data[0]) await db.collection(COL.zones).doc(r.data[0]._id).update({ data: z });
      else await db.collection(COL.zones).add({ data: z });
      return { ok: true };
    }
    case 'settings.save': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
      await db.collection(COL.store).doc('store').update({ data: data.store });
      await db.collection(COL.store).doc('rules').update({ data: data.rules });
      return { ok: true };
    }

    /* ================= 订单 ================= */
    case 'order.create': {
      const store = await getStore();
      const rules = await getRules();
      if (!store.open) return { ok: false, msg: '门店已打烊，暂停接单' };
      const u = await getUser(OPENID);
      if (!u) return { ok: false, msg: '请先登录' };

      // 服务端重新计价（不信任前端价格）
      const [guodi, zones, drinks, packs] = await Promise.all([
        db.collection(COL.guodi).get(), db.collection(COL.zones).get(),
        db.collection(COL.drinks).get(), db.collection(COL.packs).get()
      ]);
      // 售罄校验（独立循环，任一售罄即拒绝下单）
      const findSoldName = it => {
        if (it.cat === '锅底') { const g = guodi.data.find(x => x.name === it.name); return g && g.soldout ? g.name : null; }
        if (it.cat === '饮料') { const dk = drinks.data.find(x => x.name === it.name); return dk && dk.soldout ? dk.name : null; }
        if (it.cat === '套餐') { const pk = packs.data.find(x => x.name === it.name); return pk && pk.soldout ? pk.name : null; }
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

      // 抵用券：会员券（周一/周三）限价抵一份 ≤券面额 配菜/饮料；新人券立抵5元但不抵套餐费用；先抵扣，再按非套餐剩余部分享88折
      // 注意：这里只做「可用性校验 + 金额试算」，真正核销放到支付成功后的 settleOrder，
      //      否则用户下单不付款也会白扣一张券
      let couponOff = 0, couponName = '';
      if (data.couponId && !isTestOrder) {
        const c = (u.couponList || []).find(x => x.id === data.couponId);
        if (!c || c.used) return { ok: false, msg: '抵用券不可用' };
        const packSub = moneyFloor(items.filter(it => it.cat === '套餐').reduce((s, it) => s + it.price * it.qty, 0));
        const subNoPack = moneyFloor(subtotal - packSub);
        if (c.wd === 0) {
          if (subNoPack <= 0) return { ok: false, msg: '新人体验券不可抵扣套餐费用' }; 
          couponOff = Math.min(c.amt, subNoPack);
          couponName = '新人体验券';
        } else {
          if (c.date !== dateStrOf(new Date())) return { ok: false, msg: '抵用券不可用（仅对应周一/周三当天可用）' };
          const q = items.filter(it => (it.cat === '配菜柜' || it.cat === '饮料') && it.price <= c.amt);
          if (!q.length) return { ok: false, msg: '订单中没有 ' + c.amt + ' 元及以内的配菜/饮料，抵用券不可用' };
          const best = q.reduce((b, it) => (it.price > b.price ? it : b), q[0]);
          couponOff = best.price;
          couponName = (c.wd === 1 ? '周一' : '周三') + c.amt + '元券（' + best.name + '）';
        }
      }
      // 会员优惠：88折最高减 maxOff —— 套餐为活动价，不参与会员折扣；券先抵，按非套餐剩余部分打折
      let memberOff = 0;
      const subNoPack2 = moneyFloor(items.filter(it => it.cat !== '套餐').reduce((s, it) => s + it.price * it.qty, 0));
      const noPackRemain = Math.max(0, Math.min(subNoPack2, moneyFloor(subtotal - couponOff)));
      if (!isTestOrder && u.member && rules.discount > 0 && rules.discount < 100 && noPackRemain > 0) {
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
      const total = moneyFloor(Math.max(0, subtotal - couponOff - memberOff - deduct + fee));

      // 单号：A + 序号（并发下做唯一性校验，避免 where({no}) 命中多单）
      let no = '';
      for (let i = 0; i < 5; i++) {
        no = 'A' + (1000 + await db.collection(COL.orders).count().then(r => r.total) + 1 + i);
        const dup = await db.collection(COL.orders).where({ no }).count();
        if (!dup.total) break;
      }
      // 取餐码：堂食/自提生成4位数字码，便于商家叫号取餐（外送无）
      const pickupCode = data.type === '外送' ? '' : String(1000 + Math.floor(Math.random() * 9000));
      const order = {
        no, openid: OPENID, type: data.type, tableNo: data.tableNo || '', contact: data.contact || '', cname: data.cname || '', remark: data.remark || '',
        address, items, subtotal, couponOff, couponName, memberOff, deduct, fee, total, pickupCode,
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
      return { ok: true, no, total, expiredAt: order.expiredAt };
    }
    /* ================= 支付 ================= */
    case 'pay.create': {
      return doPayCreate(OPENID, data);
    }
    case 'pay.debug': {
      // 支付自检：用 1 分钱测试单直接请求微信，返回原始响应，快速定位「支付失败」
      // 返回里 hint 是可执行的中文修复建议，raw 是微信原始报文
      const r = (await wxpay.diagnose()) || { ok: false, hint: '云函数未部署最新代码' };
      r.openid = OPENID ? OPENID.slice(0, 8) + '...' : '(空，非小程序环境调用)';
      r.admin = isAdmin(OPENID);
      return r;
    }
    case 'debug.testDish': {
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
      // 用户自助退款（商家接单前）；管理员/商家可对任意已支付订单退款
      return refundOrder(OPENID, data.no, isAdmin(OPENID));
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
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
      // 商家端流转：待接单→制作中→待取餐→已完成
      await db.collection(COL.orders).where({ no: data.no }).update({ data: { status: data.status } });
      return { ok: true };
    }
    /* ================= 商家管理 ================= */
    case 'merchant.check': {
      // 管理员身份验证：调用者 openid 是否在云函数环境变量 superman 白名单内
      return { ok: true, isAdmin: isAdmin(OPENID), configured: adminOpenids().length > 0 };
    }
    case 'debug.whoami': {
      // 身份自检：返回完整 openid、是否管理员、superman 是否已配置，用于核对白名单
      const list = adminOpenids();
      return {
        ok: true,
        openid: OPENID,
        isAdmin: isAdmin(OPENID),
        configured: list.length > 0,
        adminCount: list.length,
        // 只回显掩码，避免把别人的 openid 明文暴露给普通用户
        adminMasked: list.map(id => String(id).slice(0, 4) + '****' + String(id).slice(-4)),
        env: process.env.TCB_ENV || process.env.SCF_NAMESPACE || ''
      };
    }
    case 'order.merchantList': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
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
      const r = await db.collection(COL.invites).where({ inviterOpenid: OPENID }).get();
      return { ok: true, code: u ? u.code : '', count: r.data.filter(x => x.status === '已发放').length, records: r.data };
    }
    case 'invite.bind': {
      // 新用户登录后凭邀请码绑定（仅一层：只记录直邀人）
      const rules = await getRules();
      const inviter = await db.collection(COL.users).where({ code: data.code }).get();
      if (!inviter.data[0]) return { ok: false, msg: '邀请码无效' };
      if (inviter.data[0].openid === OPENID) return { ok: false, msg: '不能邀请自己' };
      const exist = await db.collection(COL.invites).where({ inviteeOpenid: OPENID }).count();
      if (exist.total > 0) return { ok: false, msg: '您已被邀请过' };
      await db.collection(COL.invites).add({ data: { inviterOpenid: inviter.data[0].openid, inviteeOpenid: OPENID, status: '待首单', reward: rules.inviterPoints + '积分', time: nowStr() } });
      await db.collection(COL.users).doc((await getUser(OPENID))._id).update({ data: { inviter: inviter.data[0].openid } });
      return { ok: true };
    }

    /* ================= 商家端 ================= */
    case 'admin.members': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
      const r = await db.collection(COL.users).orderBy('total', 'desc').limit(100).get();
      return { ok: true, members: r.data.map(x => ({ name: x.nick, phone: x.phone || '未绑定', points: x.points, total: x.total || 0, inviter: x.inviter ? '有' : '—' })) };
    }
    case 'admin.stats': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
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
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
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

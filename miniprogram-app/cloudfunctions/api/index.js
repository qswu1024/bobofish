// 云函数 api —— 统一业务入口（action 路由）
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// ===== 支付配置：商户号开通后填写，并将 PAY_MOCK 改为 false =====
const PAY = {
  MOCK: true,            // true=模拟支付（下单直接成功）；false=走微信支付
  SUB_MCH_ID: '',        // 商户号
  ENV_ID: ''             // 云环境 ID（回调需要）
};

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
  pointlogs: 'pointlogs', rechargelogs: 'rechargelogs', invites: 'invites', addresses: 'addresses', balancelogs: 'balancelogs'
};

function moneyFloor(v) {
  const cents = Math.floor(Math.round(v * 1000) / 10);
  return cents / 100;
}
// 取餐码：堂食2xx/自提6xx/外卖8xx，按同类订单数递增，满100进百位（299后为300）
function genPickupCode(type, sameTypeCount) {
  const base = type === '堂食' ? 200 : (type === '自提' ? 600 : 800);
  return String(base + sameTypeCount);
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
    createTime: new Date().toLocaleString('zh-CN', { hour12: false })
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
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const endD = until ? new Date(until.getFullYear(), until.getMonth(), until.getDate()) : new Date(start.getFullYear(), start.getMonth(), start.getDate() + 30);
  for (let dt = new Date(start); dt.getTime() <= endD.getTime(); dt.setDate(dt.getDate() + 1)) {
    const wd = dt.getDay();
    if (wd !== 1 && wd !== 3) continue;
    const amt = wd === 1 ? rules.mon : rules.wed;
    if (!amt || amt <= 0) continue;
    list.push({ id: 'c' + (dt.getMonth() + 1) + 'm' + dt.getDate(), amt, wd, date: dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()), used: false });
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
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
// 配菜条目查所属分区：优先 zone 字段，其次从规格「X元区/份」解析，最后按菜名全库反查（兼容老订单 zone=0）
function findZone(zones, it) {
  const matchName = v => (typeof v === 'string' ? v : v.name) === it.name;
  let z = zones.find(x => x.zone === it.zone);
  if (!z) z = zones.find(x => x.zone === (parseInt(it.spec, 10) || -1));
  if (!z) z = zones.find(x => (x.items || []).some(matchName));
  return z;
}

exports.main = async (event) => {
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
      const u = await getUser(OPENID);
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
      return { ok: true, memberExp: exp, fee: rules.fee };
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
      (data.items || []).forEach(it => {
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
        subtotal = moneyFloor(subtotal + price * it.qty);
        items.push({ key: it.key, cat: it.cat, name: it.name, spec: it.spec || '', zone: it.zone || 0, price, qty: it.qty });
      });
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

      // 抵用券：会员券（周一/周三）限价抵一份 ≤券面额 配菜/饮料；新人券立抵5元但不抵套餐费用；先抵扣，再按非套餐剩余部分享88折
      let couponOff = 0, couponName = '';
      if (data.couponId) {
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
      if (u.member && rules.discount > 0 && rules.discount < 100 && noPackRemain > 0) {
        memberOff = Math.min(moneyFloor(noPackRemain * (100 - rules.discount) / 100), rules.maxOff, noPackRemain);
      }
      // 积分抵扣
      let deduct = 0;
      if (data.usePoints && u.points > 0) {
        const maxByPoints = u.points / rules.pointsPerYuan;
        const maxByRule = Math.max(0, subtotal - couponOff - memberOff) * rules.maxDeductRatio / 100;
        deduct = moneyFloor(Math.min(maxByPoints, maxByRule));
      }
      const fee = data.type === '外送' ? store.deliveryFee : 0;
      const total = moneyFloor(Math.max(0, subtotal - couponOff - memberOff - deduct + fee));

      // 核销抵用券
      if (couponOff > 0) {
        const newList = (u.couponList || []).map(x => x.id === data.couponId ? Object.assign({}, x, { used: true }) : x);
        await db.collection(COL.users).doc(u._id).update({ data: { couponList: newList } });
      }
      const no = 'A' + (1000 + await db.collection(COL.orders).count().then(r => r.total) + 1);
      // 取餐码：堂食2xx/自提6xx/外卖8xx，按同类订单数递增，满100进百位（299后为300）
      const sameTypeCount = await db.collection(COL.orders).where({ type: data.type }).count().then(r => r.total);
      const pickupCode = genPickupCode(data.type, sameTypeCount);
      const order = {
        no, openid: OPENID, type: data.type, tableNo: data.tableNo || '', contact: data.contact || '', cname: data.cname || '', remark: data.remark || '',
        address, items, subtotal, couponOff, couponName, memberOff, deduct, fee, total, pickupCode,
        status: '待接单', time: new Date().toLocaleString('zh-CN', { hour12: false }), createTime: Date.now(),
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

      // 扣积分 + 累积分
      const earned = Math.round(total * rules.earnPerYuan);
      await db.collection(COL.users).doc(u._id).update({
        data: { points: _.inc(earned - Math.round(deduct * rules.pointsPerYuan)), total: _.inc(total) }
      });
      if (earned > 0) await db.collection(COL.pointlogs).add({ data: { openid: OPENID, delta: earned, reason: '下单消费获得 · ' + no, time: order.time } });
      if (deduct > 0) await db.collection(COL.pointlogs).add({ data: { openid: OPENID, delta: -Math.round(deduct * rules.pointsPerYuan), reason: '积分抵扣 · ' + no, time: order.time } });

      // 下线消费，上线享受同等积分（每笔都返，并记录流水）
      if (u.inviter && earned > 0) {
        const up = await db.collection(COL.users).where({ openid: u.inviter }).get();
        if (up.data[0]) {
          await db.collection(COL.users).doc(up.data[0]._id).update({ data: { points: _.inc(earned) } });
          await db.collection(COL.pointlogs).add({ data: { openid: u.inviter, delta: earned, reason: '下线消费返积分 · 订单' + no, time: order.time } });
        }
      }

      // 首单邀请奖励
      if (u.inviter && !u.firstDone) {
        const inv = await db.collection(COL.invites).where({ inviteeOpenid: OPENID }).get();
        if (inv.data[0] && inv.data[0].status !== '已发放') {
          await db.collection(COL.invites).doc(inv.data[0]._id).update({ data: { status: '已发放', time: order.time } });
          await db.collection(COL.users).where({ openid: u.inviter }).update({ data: { points: _.inc(rules.inviterPoints), invited: _.inc(1) } });
          await db.collection(COL.pointlogs).add({ data: { openid: u.inviter, delta: rules.inviterPoints, reason: '邀请好友完成首单', time: order.time } });
        }
        await db.collection(COL.users).doc(u._id).update({ data: { firstDone: true } });
      }

      // 支付
      if (PAY.MOCK) return { ok: true, no, total, mockPay: true, user: await getUser(OPENID) };
      const payRes = await cloud.cloudPay.unifiedOrder({
        body: '辣想想啵啵鱼-' + no,
        outTradeNo: no + 'T' + Date.now(),
        spbillCreateIp: '127.0.0.1',
        subMchId: PAY.SUB_MCH_ID,
        totalFee: Math.round(total * 100),
        envId: PAY.ENV_ID,
        functionName: 'api'
      });
      return { ok: true, no, total, payment: payRes.payment };
    }
    case 'order.pay': {
      // 支付订单：余额支付 / 微信支付 / 余额+微信（余额部分即时扣减并记流水）
      const pr = await db.collection(COL.orders).where({ no: data.no, openid: OPENID }).get();
      const order = pr.data[0];
      if (!order) return { ok: false, msg: '订单不存在' };
      if (order.paid) return { ok: true, user: await getUser(OPENID) };
      const use = Math.min(Math.round((Number(data.balanceUse) || 0) * 100) / 100, Math.max(0, order.total));
      const payType = data.method === '余额' ? '余额支付' : (data.method === '余额+微信' ? '余额+微信支付' : '微信支付');
      // 纯微信支付且接入了 cloudPay：走微信下单，回调后置 paid
      if (!PAY.MOCK && payType === '微信支付') {
        const payRes = await cloud.cloudPay.unifiedOrder({
          body: '辣想想啵啵鱼-' + order.no,
          outTradeNo: order.no + 'T' + Date.now(),
          spbillCreateIp: '127.0.0.1',
          subMchId: PAY.SUB_MCH_ID,
          totalFee: Math.round(order.total * 100),
          envId: PAY.ENV_ID,
          functionName: 'api'
        });
        return { ok: true, no: order.no, total: order.total, payment: payRes.payment };
      }
      if (use > 0) {
        const pu = await getUser(OPENID);
        if ((pu.balance || 0) < use) return { ok: false, msg: '余额不足，请选择微信支付' };
        await db.collection(COL.users).doc(pu._id).update({ data: { balance: _.inc(-use) } });
        await db.collection(COL.balancelogs).add({ data: { openid: OPENID, delta: -use, reason: '订单支付 · ' + order.no, method: payType, time: order.time } });
      }
      await db.collection(COL.orders).where({ no: data.no, openid: OPENID }).update({
        data: { paid: true, payType, balanceUse: use }
      });
      return { ok: true, user: await getUser(OPENID) };
    }
    case 'order.payCallback': {
      // 微信支付回调（cloudPay 回调进入本函数，event 里带 returnCode；outTradeNo = 单号T时间戳）
      if (event.returnCode === 'SUCCESS' && event.resultCode === 'SUCCESS') {
        const out = String(event.outTradeNo || '');
        const i = out.indexOf('T');
        const no = i > 0 ? out.slice(0, i) : out;
        if (/^A\d+$/.test(no)) await db.collection(COL.orders).where({ no }).update({ data: { status: '待接单', paid: true } });
      }
      return { errcode: 0, errmsg: 'OK' };
    }
    case 'order.list': {
      const u = await getUser(OPENID);
      const r = await db.collection(COL.orders).where({ openid: OPENID }).orderBy('createTime', 'desc').limit(50).get();
      return { ok: true, orders: r.data, user: u };
    }
    case 'order.detail': {
      const r = await db.collection(COL.orders).where({ no: data.no, openid: OPENID }).get();
      return { ok: true, order: r.data[0] || null };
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
    case 'order.merchantList': {
      if (!isAdmin(OPENID)) return { ok: false, msg: '无商家权限' };
      const w = data.status && data.status !== '全部' ? { status: data.status } : {};
      const r = await db.collection(COL.orders).where(w).orderBy('createTime', 'desc').limit(100).get();
      return { ok: true, orders: r.data };
    }

    /* ================= 营销：充值/积分/邀请 ================= */
    case 'user.recharge': {
      const rules = await getRules();
      const u = await getUser(OPENID);
      if (!u) return { ok: false, msg: '请先登录' };
      const tier = (rules.rcTiers || []).find(t => t.r === data.pay);
      const gift = rules.rcOn && tier ? tier.g : 0;
      await db.collection(COL.users).doc(u._id).update({ data: { balance: _.inc(data.pay + gift) } });
      await db.collection(COL.rechargelogs).add({ data: { openid: OPENID, pay: data.pay, gift, time: new Date().toLocaleString('zh-CN', { hour12: false }) } });
      return { ok: true, gift, user: await getUser(OPENID) };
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
      await db.collection(COL.invites).add({ data: { inviterOpenid: inviter.data[0].openid, inviteeOpenid: OPENID, status: '待首单', reward: rules.inviterPoints + '积分', time: new Date().toLocaleString('zh-CN', { hour12: false }) } });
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
      const today = new Date().toDateString();
      const todays = orders.data.filter(o => new Date(o.time).toDateString() === today && o.status !== '已取消');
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
        await db.collection(COL.pointlogs).add({ data: { openid: u.data[0].openid, delta: data.delta, reason: '商家调整', time: new Date().toLocaleString('zh-CN', { hour12: false }) } });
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

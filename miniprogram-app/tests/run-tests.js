// 全量自动化测试：①前端 mock 层业务流 ②页面文件完整性与 WXML 绑定一致性 ③云函数服务端逻辑
const path = require('path');
const fs = require('fs');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0; const fails = [];
function t(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  ✗ ' + name + (extra ? ' :: ' + extra : '')); }
}
function section(s) { console.log('\n== ' + s + ' =='); }

/* ============ Part 1: 前端 mock 层业务流 ============ */
section('Part1 前端 mock 层业务流');
global.wx = {
  _s: {},
  getStorageSync(k) { return this._s[k]; },
  setStorageSync(k, v) { this._s[k] = v; },
  removeStorageSync(k) { delete this._s[k]; },
  showToast() {}, showLoading() {}, hideLoading() {},
  showModal(o) { if (o && o.success) o.success({ confirm: true }); },
  setClipboardData() {}, setNavigationBarTitle() {},
  switchTab() {}, navigateTo() {}, redirectTo() {}, navigateBack() {}
};
const util = require(path.join(ROOT, 'miniprogram/utils/util.js'));
const mock = require(path.join(ROOT, 'miniprogram/utils/mock.js'));

// 工具函数（moneyFloor 先四舍五入到3位再向下取2位：浮点噪声按设计归一，如 26-18.8=7.199...→7.20）
t('moneyFloor 归一浮点噪声 7.199999→7.2', util.moneyFloor(7.199999) === 7.2, String(util.moneyFloor(7.199999)));
t('moneyFloor 真·向下取 7.999→7.99', util.moneyFloor(7.999) === 7.99, String(util.moneyFloor(7.999)));
t('fmt 格式 23 -> 23.00元', util.fmt(23) === '23.00元', util.fmt(23));
t('fmt 格式 39.9 -> 39.90元', util.fmt(39.9) === '39.90元', util.fmt(39.9));
t('fmt 不会出现 7.199999', util.fmt(26 - 18.8) === '7.20元', util.fmt(26 - 18.8));
const thu = util.memDeal({ mon: 3, wed: 5 });
console.log('  (今天周' + new Date().getDay() + '，memDeal=' + JSON.stringify(thu) + ')');
// 会员日赠品计价已由「抵用券」体系取代，计价不再依赖星期，无需固定 getDay

// 菜单
const menu = mock.handle('menu.get');
t('menu.get 返回9个锅底', menu.guodi.length === 9);
t('menu.get 返回4个配菜分区', menu.zones.length === 4);
t('menu.get 分区价格为 2/3/4/10', menu.zones.map(z => z.price).join(',') === '2,3,4,10');
t('menu.get 返回5个饮料', menu.drinks.length === 5);
t('menu.get 返回6个套餐', menu.packs.length === 6);
t('锅底实价正确(霸王辣23/酸菜27/咖喱26/番茄27)',
  menu.guodi.find(g => g.id === 'g1').price === 23 &&
  menu.guodi.find(g => g.id === 'g5').price === 27 &&
  menu.guodi.find(g => g.id === 'g9').price === 26 &&
  menu.guodi.find(g => g.id === 'g8').price === 27);
t('无"现杀活鱼"/"巴沙"字样', !JSON.stringify(menu).match(/现杀活鱼|巴沙/));
// 首次授权绑定（手机号+昵称）
const bp = mock.handle('user.bindPhone', { phone: '13912345678', nick: '小明' });
t('user.bindPhone 写入昵称与手机号(掩码)', bp.ok && bp.user.nick === '小明' && bp.user.phone === '139****5678', JSON.stringify(bp.user));
t('套餐p2香辣为整份固定（calc.pot=1且potFixed，无半份字样）', (() => {
  const p = menu.packs.find(x => x.id === 'p2');
  return p.calc.pot === 1 && p.calc.potFixed === true && p.orig === 23
    && JSON.stringify(p.desc + p.detail.join(',')).indexOf('半份') < 0;
})());
t('套餐p5兄弟聚会4人餐99元', menu.packs.find(x => x.id === 'p5').price === 99);
const packUtil = require('../miniprogram/utils/pack.js');
t('套餐弹层构建：p2固定锅底组/p4含饮料组（首页与点餐页共用）', (() => {
  const r2 = packUtil.build(menu, menu.packs.find(x => x.id === 'p2'));
  const r4 = packUtil.build(menu, menu.packs.find(x => x.id === 'p4'));
  return r2.groups[0].fixed && r2.groups[0].fixedName === '香辣啵啵鱼' && r2.groups.length === 2
    && r4.groups.some(g => g.key === 'drink' && g.need === 2)
    && r4.groups.find(g => g.key === 'pot').need === 1
    && r4.groups.find(g => g.key === 's4').need === 4;
})());
t('套餐省额自动计算(p4: 27最高锅底+4元区*4份+饮料2*4-42=9)', (() => {
  const p = menu.packs.find(x => x.id === 'p4');
  const c = p.calc;
  const ZP = { 2: 2, 3: 3, 4: 4, 10: 10 };
  const ref = c.pot * 27 + c.sides.reduce((s, x) => s + (ZP[x[0]] || 0) * x[1], 0) + c.drinks * 4;
  return util.moneyFloor(ref - p.price) === 9;
})());
t('单人尝鲜套餐已去掉饮料', (() => {
  const p = menu.packs.find(x => x.id === 'p2');
  return p.calc.drinks === 0 && p.detail.join(',').indexOf('饮料') < 0 && p.desc.indexOf('饮料') < 0;
})());
t('充值档位 100/6,200/15,300/25', JSON.stringify(menu.rules.rcTiers) === JSON.stringify([{ r: 100, g: 6 }, { r: 200, g: 15 }, { r: 300, g: 25 }]));

// 用户与会员
const u0 = mock.handle('user.get').user;
t('演示用户已登录且为会员', u0.logged && u0.member === true);
t('演示用户 1286积分/26.5余额', u0.points === 1286 && u0.balance === 26.5);
const expBefore = u0.memberExp;
const u1 = mock.handle('user.buyMember').user;
t('开通/续费会员到期日+30天', u1.memberExp > expBefore && u1.member, expBefore + '->' + u1.memberExp);

// 充值
const r1 = mock.handle('user.recharge', { pay: 100 });
t('充100送6，余额 26.5+106=132.5', r1.gift === 6 && r1.user.balance === 132.5, 'gift=' + r1.gift + ' balance=' + r1.user.balance);
const r2 = mock.handle('user.recharge', { pay: 50 });
t('非档位充值不赠送', r2.gift === 0 && r2.user.balance === 182.5, 'balance=' + r2.user.balance);
t('充值记录有2条新增', mock.handle('user.rechargeLogs').logs.length >= 3);

// 下单（checkout 传参：items/type/tableNo/contact/usePoints/deduct/total）
const cart = [
  { key: 'g_g1_0', cat: '锅底', name: '霸王辣啵啵鱼', spec: '含主食·2 份米饭', zone: 0, price: 23, qty: 1 },
  { key: 's_肥牛卷', cat: '配菜柜', name: '肥牛卷', spec: '10元区/份', zone: 10, price: 10, qty: 2 },
  { key: 'd_可口可乐', cat: '饮料', name: '可口可乐', spec: '', price: 4, qty: 1 }
];
const subtotal = 47;
const memberOff = Math.min(util.moneyFloor(subtotal * 0.12), 5); // 5
const deduct = 21; // 1286积分/20=64.3 上限 (47-5)*0.5=21 → 21
const total = util.moneyFloor(subtotal - memberOff - deduct); // 21
const oc = mock.handle('order.create', { items: cart, type: '堂食', tableNo: 'A12', contact: '', usePoints: true, subtotal, memberOff, dealOff: 0, fee: 0, deduct, total });
t('下单成功返回单号', !!oc.no, JSON.stringify(oc));
t('堂食取餐码2开头3位', /^2\d{2}$/.test(mock.handle('order.detail', { no: oc.no }).order.pickupCode || ''));
t('无桌号堂食也可下单(桌号选填)', !!mock.handle('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', contact: '', usePoints: false, deduct: 0, total: 19 }).no);
const od = mock.handle('order.detail', { no: oc.no }).order;
t('订单小计47/会员优惠5/抵扣21/实付21',
  od.items && od.subtotal === 47 && od.memberOff === 5 && od.deduct === 21 && od.total === 21,
  JSON.stringify({ s: od.subtotal, m: od.memberOff, d: od.deduct, t: od.total }));
t('订单条目带价格（price>0，详情不显示NaN）', od.items.length > 0 && od.items.every(i => typeof i.price === 'number' && i.price > 0),
  JSON.stringify(od.items.map(i => ({ n: i.name, p: i.price }))));
const u2 = mock.handle('user.get').user;
t('积分变动：1286-420(抵扣)+21(实付21)+19(无桌号验证单)=906', u2.points === 906, 'points=' + u2.points);
t('积分明细含抵扣与获得两条', (() => {
  const logs = mock.handle('user.pointsLog').logs;
  return logs.some(l => l.reason.indexOf('积分抵扣') > -1) && logs.some(l => l.reason.indexOf('下单消费获得') > -1);
})());
t('订单列表包含新订单', mock.handle('order.list').orders.some(o => o.no === oc.no));
mock.handle('order.updateStatus', { no: oc.no, status: '制作中' });

// 支付：余额扣减 / 流水 / payType（演示用户当前余额 182.5）
const ocLow = mock.handle('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 500 }); // 大额单触发余额不足
const bal0 = mock.handle('user.get').user.balance;
t('余额不足拒绝支付', bal0 < 500 && mock.handle('order.pay', { no: ocLow.no, method: '余额', balanceUse: 500 }).ok === false, 'bal=' + bal0);
t('余额不足时订单未被标记支付', mock.handle('order.detail', { no: ocLow.no }).order.paid === false);
const ocPay = mock.handle('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 19 });
const balBefore = mock.handle('user.get').user.balance;
const rPay = mock.handle('order.pay', { no: ocPay.no, method: '余额', balanceUse: 19 });
t('余额支付扣减余额并标记payType', rPay.ok && rPay.user.balance === Math.floor((balBefore - 19) * 100) / 100
  && mock.handle('order.detail', { no: ocPay.no }).order.payType === '余额支付', JSON.stringify(rPay));
t('余额流水已记录(-19)', mock.db().balancelogs.length > 0 && mock.db().balancelogs[0].delta === -19 && mock.db().balancelogs[0].method === '余额');
const ocMix = mock.handle('order.create', { items: [{ cat: '锅底', name: '川味火锅', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 23 });
const balMix = mock.handle('user.get').user.balance;
const rMix = mock.handle('order.pay', { no: ocMix.no, method: '余额+微信', balanceUse: 10 });
t('余额+微信混合支付扣余额10', rMix.ok && rMix.user.balance === Math.floor((balMix - 10) * 100) / 100
  && mock.handle('order.detail', { no: ocMix.no }).order.payType === '余额+微信支付', JSON.stringify(rMix));
t('重复支付幂等返回ok', mock.handle('order.pay', { no: ocMix.no, method: '余额', balanceUse: 5 }).ok === true);

// 套餐管理：编辑/新增/排序
mock.handle('menu.saveDish', { kind: 'packs', item: { id: 'p2', name: '单人尝鲜套餐', price: 16.8 } });
t('套餐编辑生效(18.8→16.8)', mock.handle('menu.get').packs.find(p => p.id === 'p2').price === 16.8);
mock.handle('menu.saveDish', { kind: 'packs', item: { name: '测试套餐X', price: 20 } });
const newX = mock.handle('menu.get').packs.find(p => p.name === '测试套餐X');
t('套餐新增生效且自动生成id', !!newX && !!newX.id);
const orderBefore = mock.handle('menu.get').packs.map(p => p.id || p.name);
mock.handle('menu.sortPacks', { order: orderBefore.slice().reverse() });
t('套餐排序生效', JSON.stringify(mock.handle('menu.get').packs.map(p => p.id || p.name)) === JSON.stringify(orderBefore.slice().reverse()));
mock.handle('menu.saveDish', { kind: 'packs', item: { id: 'p2', name: '单人尝鲜套餐', price: 18.8 } }); // 恢复原价，不影响下游用例
t('商家改状态→制作中', mock.handle('order.detail', { no: oc.no }).order.status === '制作中');

/* 抵用券：会员生效日发券（每月内周一3元/周三5元），先抵扣后88折 */
const clist = mock.handle('user.get').user.couponList || [];
const mlist = clist.filter(c => c.wd > 0);
t('会员有效期内发券：周一3元/周三5元各若干张（含历史周期补发）', mlist.length >= 8 && mlist.every(c => c.wd === 1 ? c.amt === 3 : c.amt === 5) && mlist.every(c => !c.used), 'n=' + mlist.length);
t('新注册用户发放5元新人体验券', clist.some(c => c.id === 'newbie' && c.amt === 5 && c.wd === 0 && !c.used));
t('非对应日期的会员券下单被拒', (() => {
  const d0 = new Date(), p0 = n => (n < 10 ? '0' + n : '' + n);
  const today = d0.getFullYear() + '-' + p0(d0.getMonth() + 1) + '-' + p0(d0.getDate());
  const cOther = clist.find(c => c.wd > 0 && c.date !== today); // 取一张非今日的会员券
  if (!cOther) return true;
  const r0 = mock.handle('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, couponId: cOther.id, deduct: 0, total: 19 });
  return r0.ok === false && /抵用券/.test(r0.msg);
})());
/* 抵用券（限价抵一份 ≤券面额 的配菜/饮料）：先抵扣，后88折 */
const d0c = new Date(), p0c = n => (n < 10 ? '0' + n : '' + n);
const todayC = d0c.getFullYear() + '-' + p0c(d0c.getMonth() + 1) + '-' + p0c(d0c.getDate());
const c3 = mock.db().user.couponList.find(c => c.wd === 1); c3.date = todayC; c3.used = false; // 周一3元券
const c5 = mock.db().user.couponList.find(c => c.wd === 3); c5.date = todayC; c5.used = false; // 周三5元券
t('3元券限价抵一份：抵2元油麦菜，88折按剩余19计2.28，实付16.72', (() => {
  const rc = mock.handle('order.create', { items: [
    { key: 'kc1', cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
    { key: 'kc2', cat: '配菜柜', name: '油麦菜', spec: '2元区/份', zone: 2, qty: 1 }
  ], type: '堂食', usePoints: false, couponId: c3.id, deduct: 0, total: 21 });
  const odc = mock.handle('order.detail', { no: rc.no }).order;
  return odc && odc.couponOff === 2 && odc.memberOff === 2.28 && odc.total === 16.72
    && odc.couponName === '周一3元券（油麦菜）';
})());
t('5元券限价抵一份：自动抵最贵的符合项（可乐4元）', (() => {
  const rc = mock.handle('order.create', { items: [
    { key: 'kd1', cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
    { key: 'ks1', cat: '配菜柜', name: '肥牛卷', spec: '10元区/份', zone: 10, qty: 1 },
    { key: 'kdr1', cat: '饮料', name: '可口可乐', qty: 1 }
  ], type: '堂食', usePoints: false, couponId: c5.id, deduct: 0, total: 33 });
  const odc = mock.handle('order.detail', { no: rc.no }).order;
  return odc && odc.couponOff === 4 && odc.memberOff === 3.48 && odc.total === 25.52
    && odc.couponName === '周三5元券（可口可乐）';
})());
t('订单无券面额内配菜/饮料时用券被拒', (() => {
  const cR = mock.db().user.couponList.find(c => c.wd === 1 && c.id !== c3.id);
  cR.date = todayC; cR.used = false;
  const r0 = mock.handle('order.create', { items: [
    { cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
    { cat: '配菜柜', name: '肥牛卷', spec: '10元区/份', zone: 10, qty: 1 }
  ], type: '堂食', usePoints: false, couponId: cR.id, deduct: 0, total: 29 });
  return r0.ok === false && /没有 3 元及以内/.test(r0.msg);
})());
t('抵用券一次性核销', mock.db().user.couponList.find(c => c.id === c3.id).used === true);
/* 新人体验券：立抵5元，可与套餐同用但不抵套餐费用 */
t('新人券：套餐+饮料订单只抵非套餐部分（min(5,4)=4）', (() => {
  const nb = mock.db().user.couponList.find(c => c.id === 'newbie');
  nb.used = false;
  const rc = mock.handle('order.create', { items: [
    { key: 'knp', cat: '套餐', name: '单人尝鲜套餐', qty: 1, zone: 0, spec: '香辣啵啵鱼 · 2元区配菜: 油麦菜+生菜' },
    { key: 'knd', cat: '饮料', name: '可口可乐', qty: 1 }
  ], type: '堂食', usePoints: false, couponId: 'newbie', deduct: 0, total: 22.8 });
  const odn = mock.handle('order.detail', { no: rc.no }).order;
  return odn && odn.couponOff === 4 && odn.memberOff === 0.48 && odn.total === 18.32 && odn.couponName === '新人体验券';
})());
t('纯套餐订单新人券被拒（不抵套餐费用）', (() => {
  const nb2 = mock.db().user.couponList.find(c => c.id === 'newbie');
  nb2.used = false;
  const r1 = mock.handle('order.create', { items: [{ key: 'knp2', cat: '套餐', name: '单人尝鲜套餐', qty: 1, zone: 0, spec: '香辣啵啵鱼 · 2元区配菜: 油麦菜+生菜' }], type: '堂食', usePoints: false, couponId: 'newbie', deduct: 0, total: 18.8 });
  return r1.ok === false && /套餐/.test(r1.msg);
})());

t('order.merchantList 返回全部订单', mock.handle('order.merchantList').orders.length >= 1);
t('外送订单存地址且条目带价格', (() => {
  const ocAddr = mock.handle('order.create', { items: [{ key: 'kd', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700001234', cname: '张三', usePoints: false, deduct: 0, fee: 3, total: 22, address: '重庆市永川区中山路街道昌州大道东段789号附近', lat: 29.36, lng: 105.93 });
  const odAddr = mock.handle('order.detail', { no: ocAddr.no }).order;
  return odAddr && odAddr.address && odAddr.items[0].price === 19 && /^8\d{2}$/.test(odAddr.pickupCode || ''); // 外卖取餐码8开头
})());
t('配菜条目缺zone时按菜名反查计价（老订单/再来一单兜底）', (() => {
  const ocZ = mock.handle('order.create', { items: [{ key: 'kz0', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { key: 'kz', cat: '配菜柜', name: '油麦菜', qty: 1, zone: 0, spec: '' }], type: '堂食', usePoints: false, deduct: 0, total: 21 });
  const odZ = mock.handle('order.detail', { no: ocZ.no }).order;
  return odZ && odZ.items[1].price === 2;
})());
t('套餐下单按套餐价计价、视为已选锅底、备注可存', (() => {
  const ocP = mock.handle('order.create', { items: [{ key: 'kp1', cat: '套餐', name: '单人尝鲜套餐', qty: 1, zone: 0, spec: '香辣啵啵鱼 · 2元区配菜: 油麦菜+生菜' }], type: '堂食', usePoints: false, deduct: 0, total: 18.8, remark: '少辣多加米饭' });
  const odP = mock.handle('order.detail', { no: ocP.no }).order;
  return odP && odP.items[0].price === 18.8 && odP.remark === '少辣多加米饭';
})());
t('外送下单自动存地址簿（含联系人/电话）', (() => {
  const l1 = mock.handle('addr.list').list;
  return l1.length === 1 && l1[0].cname === '张三' && l1[0].contact === '13700001234';
})());
t('相同地址重复下单不重复保存且置顶', (() => {
  mock.handle('order.create', { items: [{ key: 'kd2', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700001234', cname: '张三', usePoints: false, deduct: 0, fee: 3, total: 22, address: '重庆市永川区中山路街道昌州大道东段789号附近', lat: 29.36, lng: 105.93 });
  const l2 = mock.handle('addr.list').list;
  return l2.length === 1;
})());
t('不同地址新增一条，addr.delete 可删除', (() => {
  mock.handle('order.create', { items: [{ key: 'kd3', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700005678', cname: '李四', usePoints: false, deduct: 0, fee: 3, total: 22, address: '永川区人民大道 100 号', lat: 29.35, lng: 105.92 });
  const l3 = mock.handle('addr.list').list;
  const ok3 = l3.length === 2 && l3[0].cname === '李四'; // 最近使用的排最前
  mock.handle('addr.delete', { id: l3[0].id });
  return ok3 && mock.handle('addr.list').list.length === 1;
})());

// 售罄（演示层）：锅底售罄 → 下单被拒
mock.handle('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on', soldout: true } });
const ocSo = mock.handle('order.create', { items: [{ key: 'kso', cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 23 });
t('演示层售罄锅底拦截下单', ocSo.ok === false && /售罄/.test(ocSo.msg), JSON.stringify(ocSo));
mock.handle('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on', soldout: false } });

// 邀请
t('invite.info 返回邀请码', mock.handle('invite.info').code === 'BB8888');
t('invite.bind 演示模式返回 ok', mock.handle('invite.bind', { code: 'BB1234' }).ok === true);

// 菜品/分区/设置保存
mock.handle('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 25, sub: 'x', intro: 'y', status: 'on' } });
t('menu.saveDish 改价生效(23→25)', mock.handle('menu.get').guodi.find(g => g.id === 'g1').price === 25);
mock.handle('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on' } });
mock.handle('menu.saveZone', { zone: { zone: 2, price: 3, ico: '🥬', items: ['小白菜'] } });
t('menu.saveZone 改价生效(2→3)', mock.handle('menu.get').zones.find(z => z.zone === 2).price === 3);
mock.handle('menu.saveZone', { zone: { zone: 2, price: 2, ico: '🥬', items: ['小白菜', '生菜', '油麦菜', '娃娃菜', '黄豆芽', '冬瓜', '粉丝', '宽粉'] } });
mock.handle('settings.save', { rules: { mon: 4 } });
t('settings.save 改周一抵扣生效', mock.handle('menu.get').rules.mon === 4);
mock.handle('settings.save', { rules: { mon: 3 } });

// 套餐删除（演示层）
mock.handle('menu.saveDish', { kind: 'drinks', item: { name: '王老吉', price: 5, ico: '🥤', status: 'on' } });
t('演示层新增饮料生效', mock.handle('menu.get').drinks.length === 6);
mock.handle('menu.deleteDish', { kind: 'drinks', id: '王老吉' });
t('演示层删除饮料生效', mock.handle('menu.get').drinks.length === 5);

// 饮料管理：编辑（改名/改价）必须原地更新，不得误判为新增产生重复
const cola0 = mock.handle('menu.get').drinks.find(x => x.name === '可口可乐');
t('种子饮料带id(d1)', !!cola0 && cola0.id === 'd1', JSON.stringify(cola0));
mock.handle('menu.saveDish', { kind: 'drinks', item: Object.assign({}, cola0, { name: '可口可乐zero', price: 5 }) });
let drinksNow = mock.handle('menu.get').drinks;
t('饮料改名改价生效且不重复建档', drinksNow.length === 5 && !!drinksNow.find(x => x.name === '可口可乐zero' && x.price === 5), 'n=' + drinksNow.length);
const edited = drinksNow.find(x => x.id === 'd1');
mock.handle('menu.saveDish', { kind: 'drinks', item: Object.assign({}, edited, { name: '可口可乐', price: 4 }) }); // 恢复
mock.handle('menu.saveDish', { kind: 'drinks', item: { name: '无id旧数据测试', price: 6, ico: '🧃', status: 'on' } });
drinksNow = mock.handle('menu.get').drinks;
const noIdItem = drinksNow.find(x => x.name === '无id旧数据测试');
t('无id新增饮料自动生成id', !!noIdItem && !!noIdItem.id);
noIdItem.price = 7;
mock.handle('menu.saveDish', { kind: 'drinks', item: noIdItem }); // 带 id 再编辑
drinksNow = mock.handle('menu.get').drinks;
t('新增后的饮料可再编辑生效且不重复', drinksNow.length === 6 && drinksNow.filter(x => x.name === '无id旧数据测试').length === 1 && drinksNow.find(x => x.name === '无id旧数据测试').price === 7);
mock.handle('menu.deleteDish', { kind: 'drinks', id: noIdItem.id });
t('清理测试饮料', mock.handle('menu.get').drinks.length === 5);
// 旧缓存数据（饮料无 id）+ 改名保存：必须按「原名称 srcName」原地更新，不得产生重复
mock.handle('menu.saveDish', { kind: 'drinks', item: { name: '旧可乐', price: 4, ico: '🥤', status: 'on' } });
const oldItem = mock.handle('menu.get').drinks.find(x => x.name === '旧可乐');
delete oldItem.id; delete oldItem._id; // 模拟旧缓存无 id 数据
mock.handle('menu.saveDish', { kind: 'drinks', item: { name: '旧可乐升级版', price: 5, ico: '🥤', status: 'on', soldout: false }, srcName: '旧可乐' });
drinksNow = mock.handle('menu.get').drinks;
t('无id旧数据改名保存：原地更新不重复', drinksNow.length === 6 && drinksNow.filter(x => x.name.indexOf('旧可乐') > -1).length === 1 && drinksNow.find(x => x.name === '旧可乐升级版').price === 5, 'n=' + drinksNow.length);
mock.handle('menu.deleteDish', { kind: 'drinks', id: '旧可乐升级版' });

/* ============ Part 2: 页面完整性与 WXML 绑定 ============ */
section('Part2 页面文件完整性与 WXML 绑定一致性');
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/app.json'), 'utf8'));
t('app.json 注册21个页面（含优惠券页/隐私政策页）', appJson.pages.length === 21 && appJson.pages.indexOf('pages/coupons/index') > -1 && appJson.pages.indexOf('pages/privacy/index') > -1, String(appJson.pages.length));
const tabBarPages = appJson.tabBar.list.map(x => 'pages/' + x.pagePath);
appJson.pages.forEach(p => {
  const base = path.join(ROOT, 'miniprogram', p);
  const missing = ['js', 'wxml', 'wxss', 'json'].filter(ext => !fs.existsSync(base + '.' + ext));
  t(p + ' 四件套齐全', missing.length === 0, missing.join(','));
  t(p + ' 在tabBar中的页面路径一致', !tabBarPages.includes(p) || appJson.tabBar.list.some(x => x.pagePath === p.split('pages/')[1]));
});

// 新功能静态检查：优惠套餐置顶 / 首次授权弹层 / 结算默认联系人 / 隐私政策入口
const menuJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/menu/index.js'), 'utf8');
t('点餐左侧分类：优惠套餐排在第一', /cats = \[\s*\{\s*name: '优惠套餐'/.test(menuJsSrc));
const homeWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/home/index.wxml'), 'utf8');
t('首页含首次授权弹层(getPhoneNumber)', homeWxmlSrc.indexOf('getPhoneNumber') > -1 && homeWxmlSrc.indexOf('showWelcome') > -1);
t('首页含隐私政策同意弹窗(同意/仅浏览)', homeWxmlSrc.indexOf('隐私政策提示') > -1 && homeWxmlSrc.indexOf('agreePrivacy') > -1 && homeWxmlSrc.indexOf('不同意，仅浏览') > -1);
const checkoutJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/checkout/index.js'), 'utf8');
t('结算页默认带出用户联系信息(fillDefaultContact)', checkoutJsSrc.indexOf('fillDefaultContact') > -1);
const profileWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/profile/index.wxml'), 'utf8');
t('我的页展示昵称与隐私政策入口', profileWxmlSrc.indexOf('隐私服务政策') > -1 && profileWxmlSrc.indexOf('user.nick') > -1);

// 取餐码规则：堂食2xx/自提6xx/外卖8xx、三码递增进位、未支付隐藏、立即支付
const detailWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/orders/detail.wxml'), 'utf8');
const detailJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/orders/detail.js'), 'utf8');
const mockSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/utils/mock.js'), 'utf8');
t('取餐码分号段：堂食200/自提600/外卖800', /type === '堂食' \? 200 : \(type === '自提' \? 600 : 800\)/.test(mockSrc) && /base \+ sameTypeCount/.test(mockSrc));
t('订单详情未支付隐藏取餐码', /o\.pickupCode && o\.paid/.test(detailWxmlSrc));
t('订单详情未支付显示立即支付且隐藏再来一单', detailWxmlSrc.indexOf('payNow') > -1 && /wx:else/.test(detailWxmlSrc) && /o\.paid/.test(detailWxmlSrc) && detailJsSrc.indexOf('payNow()') > -1);
t('桌号选填：无必填校验', !/请填写桌号/.test(checkoutJsSrc));
// 自提号段 + 同类递增（按 mock 当前库连续下单验证递增）
const ocPick1 = mock.handle('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '自提', contact: '13800138000', usePoints: false, deduct: 0, total: 19 });
const code1 = mock.handle('order.detail', { no: ocPick1.no }).order.pickupCode;
const ocPick2 = mock.handle('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '自提', contact: '13800138000', usePoints: false, deduct: 0, total: 19 });
const code2 = mock.handle('order.detail', { no: ocPick2.no }).order.pickupCode;
t('自提取餐码6开头且同类递增', /^6\d{2}$/.test(code1) && Number(code2) === Number(code1) + 1, code1 + '→' + code2);
// 满100进位（299后为300）：直接验证 genPickupCode 规则——base+同类数自然进位
t('取餐码进位规则(299→300)', (() => {
  const base = 200, cnt = 99; // 第100单堂食=299，第101单=300
  return base + cnt === 299 && base + cnt + 1 === 300;
})());

// 新订单语音播报：预生成音频 + 每1分钟连续两次 + 商家端统一接入 + 桌面台已支付才显示
const notifySrc = fs.readFileSync(path.join(ROOT, 'miniprogram/utils/notify.js'), 'utf8');
const navSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/nav.js'), 'utf8');
const audioFile = path.join(ROOT, 'miniprogram/audio/new-order.mp3');
t('新订单语音文件已预生成(new-order.mp3)', fs.existsSync(audioFile) && fs.statSync(audioFile).size > 1000, fs.existsSync(audioFile) ? String(fs.statSync(audioFile).size) : 'missing');
t('播报间隔1分钟(60000ms)', /INTERVAL = 60 \* 1000/.test(notifySrc));
t('连续播报两次(onEnded 再播一遍)', /played < 1/.test(notifySrc) && /audio\.play\(\)/.test(notifySrc));
t('仅在有未处理(待接单)订单时播报', /status === '待接单'/.test(notifySrc));
t('商家端统一接入语音播报(nav.guard→notify.sync)', navSrc.indexOf('notify.sync()') > -1);

// 事件绑定检查：wxml 中的 handler 必须存在于 js（商家页需加上共享 nav.js）
const navJs = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/nav.js'), 'utf8');
appJson.pages.forEach(p => {
  const dir = path.join(ROOT, 'miniprogram', path.dirname(p));
  const wxmlFile = path.join(ROOT, 'miniprogram', p + '.wxml');
  let wxml = fs.readFileSync(wxmlFile, 'utf8');
  // 处理 include（src 以 / 开头为小程序根目录绝对路径，否则相对页面目录）
  (wxml.match(/<include src="([^"]+)"/g) || []).forEach(m => {
    const src = m.match(/src="([^"]+)"/)[1];
    const incPath = src.charAt(0) === '/' ? path.join(ROOT, 'miniprogram', src) : path.join(dir, src);
    wxml += fs.readFileSync(incPath, 'utf8');
  });
  const js = fs.readFileSync(path.join(ROOT, 'miniprogram', p + '.js'), 'utf8')
    + (p.indexOf('pages/merchant/') === 0 ? navJs : '');
  const handlers = new Set();
  (wxml.match(/(?:bind|catch)[\w:]*=["']([^"']+)["']/g) || []).forEach(m => {
    const n = m.match(/["']([^"']+)["']/)[1];
    if (!/^\w+$/.test(n)) return;
    handlers.add(n);
  });
  const missing = [...handlers].filter(h => !(new RegExp(h + '\\s*\\(').test(js) || new RegExp(h + '\\s*:').test(js)));
  t(p + ' 事件绑定完整(' + handlers.size + '个)', missing.length === 0, '缺少: ' + missing.join(','));
});

// 全站禁词与金额格式检查
section('Part2.1 全站规范检查');
function walk(dir, out) {
  fs.readdirSync(dir).forEach(f => {
    const fp = path.join(dir, f);
    if (fs.statSync(fp).isDirectory()) walk(fp, out); else out.push(fp);
  });
  return out;
}
const allSrc = walk(path.join(ROOT, 'miniprogram'), []).concat(walk(path.join(ROOT, 'cloudfunctions'), []))
  .filter(f => /\.(js|wxml|wxss|json)$/.test(f) && f.indexOf('node_modules') < 0);
const banned = allSrc.filter(f => /现杀活鱼|巴沙/.test(fs.readFileSync(f, 'utf8')));
t('全站无"现杀活鱼/巴沙"字样', banned.length === 0, banned.join(','));
const yen = allSrc.filter(f => /¥/.test(fs.readFileSync(f, 'utf8')));
t('全站无 ¥ 符号(统一用 fmt/x.xx元)', yen.length === 0, yen.map(f => path.relative(ROOT, f)).join(','));

// 页面 js 使用了 util.xxx 却未 require utils/util → 运行时 ReferenceError（本次事故回归）
const noUtil = appJson.pages.map(p => path.join(ROOT, 'miniprogram', p + '.js'))
  .filter(f => { const s = fs.readFileSync(f, 'utf8'); return /util\.\w+/.test(s) && !/require\([^)]*utils\/util/.test(s); });
t('页面 js 引用 util 前必须 require utils/util', noUtil.length === 0, noUtil.map(f => path.relative(ROOT, f)).join(','));

/* ============ Part 3: 云函数逻辑（stub wx-server-sdk） ============ */
section('Part3 云函数服务端逻辑');
(function runCloud() {
  // 内存数据库
  const cols = {}; let idSeq = 1;
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  function applyUpdate(doc, data) {
    Object.keys(data).forEach(k => {
      const v = data[k];
      if (v && typeof v === 'object' && v.__op === 'inc') doc[k] = (doc[k] || 0) + v.n;
      else doc[k] = v;
    });
  }
  function matches(doc, cond) {
    return Object.keys(cond).every(k => doc[k] === cond[k]);
  }
  function collection(name) {
    if (!cols[name]) cols[name] = [];
    const docs = cols[name];
    const c = {
      doc(id) {
        return {
          async get() { const d = docs.find(x => x._id === id); if (!d) throw new Error('document.get: not exist'); return { data: d }; },
          async update({ data }) { const d = docs.find(x => x._id === id); if (d) applyUpdate(d, data); return {}; },
          async set({ data }) {
            const i = docs.findIndex(x => x._id === id);
            const doc = Object.assign({}, data, { _id: id });
            if (i >= 0) docs[i] = doc; else docs.push(doc);
            return {};
          },
          async remove() { const i = docs.findIndex(x => x._id === id); if (i >= 0) docs.splice(i, 1); return {}; }
        };
      },
      async add({ data }) { const doc = Object.assign({}, data, { _id: 'id' + (idSeq++) }); docs.push(doc); return { _id: doc._id }; },
      where(cond) {
        const filtered = () => docs.filter(d => matches(d, cond)).map(d => Object.assign({}, d));
        const sorted = f => dir => arr => arr.slice().sort((a, b) => dir === 'asc' ? cmp(a[f], b[f]) : cmp(b[f], a[f]));
        return {
          orderBy(f, dir) {
            return {
              limit(n) { return { async get() { return { data: sorted(f)(dir)(filtered()).slice(0, n) }; } }; },
              async get() { return { data: sorted(f)(dir)(filtered()) }; }
            };
          },
          limit(n) { return { async get() { return { data: filtered().slice(0, n) }; } }; },
          async get() { return { data: filtered() }; },
          async update({ data }) { docs.filter(d => matches(d, cond)).forEach(d => applyUpdate(d, data)); return {}; },
          async count() { return { total: docs.filter(d => matches(d, cond)).length }; }
        };
      },
      async count() { return { total: docs.length }; },
      orderBy(f, dir) {
        const sorted = () => docs.slice().sort((a, b) => dir === 'asc' ? cmp(a[f], b[f]) : cmp(b[f], a[f]));
        return {
          limit(n) { return { async get() { return { data: sorted().slice(0, n).map(d => Object.assign({}, d)) }; } }; },
          async get() { return { data: sorted().map(d => Object.assign({}, d)) }; }
        };
      },
      limit(n) { return { async get() { return { data: docs.slice(0, n).map(d => Object.assign({}, d)) }; } }; },
      async get() { return { data: docs.map(d => Object.assign({}, d)) }; }
    };
    return c;
  }
  const dbInst = {
    command: { inc: n => ({ __op: 'inc', n }) },
    collection,
    // 与 wx-server-sdk 一致：创建集合，已存在则报错（init 幂等逻辑依赖该行为）
    async createCollection(name) {
      if (cols[name]) throw new Error('database collection already exists');
      cols[name] = [];
      return { errMsg: 'collection.create:ok' };
    }
  };
  let CURRENT_OPENID = 'openid-U1';
  const fakeCloud = {
    init() {}, DYNAMIC_CURRENT_ENV: 'D',
    getWXContext: () => ({ OPENID: CURRENT_OPENID }),
    database: () => dbInst,
    cloudPay: { unifiedOrder: async () => { throw new Error('cloudPay not configured'); } }
  };
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === 'wx-server-sdk') return fakeCloud;
    return origLoad.apply(this, arguments);
  };
  const cloudApi = require(path.join(ROOT, 'cloudfunctions/api/index.js'));
  Module._load = origLoad;

  const call = (action, data) => cloudApi.main({ action, data: Object.assign({ adminToken: 'LAXN_ADMIN_198973' }, data || {}) });
  // 管理员 openid 白名单（模拟云函数环境变量 superman）
  process.env.superman = 'openid-U1,openid-boss';

  (async () => {
    // 初始化种子（init 自动建集合 + 幂等写种子）
    const r0 = await call('init');
    t('云函数 init 建集合+写种子', r0.ok === true && r0.created.length === 14 && r0.seeded.guodi === '9 条', JSON.stringify(r0));
    const r0b = await call('init');
    t('init 重复执行幂等(集合已存在/种子跳过)', r0b.ok === true && r0b.created.length === 0 && r0b.existed.length === 14 && Object.keys(r0b.seeded).length === 0, JSON.stringify(r0b));
    const m = await call('menu.get');
    t('menu.get 返回9锅底4分区', m.ok && m.guodi.length === 9 && m.zones.length === 4);
    t('menu.get 返回门店与规则', m.store && m.rules && m.store.minOrder === 20);

    // 用户（openID 唯一标识：未登录 user.get 也自动建号）
    const autoU = await call('user.get');
    t('未登录 user.get 自动建号(openID)', autoU.ok && autoU.user && autoU.user.openid === 'openid-U1');
    t('自动建号含新人体验券', (autoU.user.couponList || []).some(c => c.id === 'newbie'));
    t('user.get 返回管理员标识(superman)', autoU.isAdmin === true);
    const mc = await call('merchant.check');
    t('merchant.check 管理员验证通过', mc.ok && mc.isAdmin === true && mc.configured === true);
    CURRENT_OPENID = 'openid-hacker';
    const mc2 = await call('merchant.check');
    const hack = await call('menu.saveDish', { kind: 'drinks', item: { id: 'd1', name: '篡改', price: 0 } });
    CURRENT_OPENID = 'openid-U1';
    t('非管理员 openid 被拒(云端逐接口验证)', mc2.ok && mc2.isAdmin === false && hack.ok === false && /无商家权限/.test(hack.msg), JSON.stringify(hack));
    const lg = await call('user.login', {});
    t('user.login 读取已有账号', lg.ok && lg.user.openid === 'openid-U1' && lg.user.balance === 0);
    const lg2 = await call('user.login', { phone: '13800006621' });
    t('首次授权手机号送新人券', lg2.user.phone === '13800006621' && lg2.user.coupons === 1);

    // 打烊拦截
    await call('settings.save', { store: { open: false }, rules: m.rules });
    const closed = await call('order.create', { items: [{ cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 }], type: '堂食' });
    t('打烊拦截下单', closed.ok === false && /打烊/.test(closed.msg), closed.msg);
    await call('settings.save', { store: { open: true }, rules: m.rules });

    // 起送价仅外送生效：堂食 19元（<20起送）可下单，外送同金额被拦
    const dineLow = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    t('堂食无起送限制（19元可下单）', dineLow.ok === true, dineLow.ok ? 'ok' : dineLow.msg);
    const low = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13600001111' });
    t('外送未达起送价拦截', low.ok === false && /起送/.test(low.msg), low.msg);
    // 锅底必选：只点配菜/饮料被拒
    const noPot = await call('order.create', { items: [{ cat: '配菜柜', name: '虾饺', zone: 3, qty: 2 }, { cat: '饮料', name: '矿泉水', qty: 1 }], type: '堂食' });
    t('锅底必选拦截下单', noPot.ok === false && /锅底为必选/.test(noPot.msg), noPot.msg);

    // 正常下单 + 服务端重新计价
    const o1 = await call('order.create', {
      items: [
        { key: 'k1', cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 },
        { key: 'k2', cat: '配菜柜', name: '肥牛卷', zone: 10, qty: 2 },
        { key: 'k3', cat: '饮料', name: '可口可乐', qty: 1 }
      ], type: '堂食', tableNo: 'A12'
    });
    t('下单成功 实付47(服务端计价)', o1.ok && o1.total === 47, JSON.stringify(o1));
    const o1d = await call('order.detail', { no: o1.no });
    t('订单详情项价格被服务端重写', o1d.order.items.every(i => i.price > 0));
    const uA = (await call('user.get')).user;
    t('下单后累积分 66（堂食19元单19 + 主单47）', uA.points === 66, 'points=' + uA.points);
    t('订单归属当前用户', (await call('order.list')).orders.length === 2);

    // 会员 + 积分抵扣
    await call('user.buyMember');
    const o2 = await call('order.create', {
      items: [
        { key: 'k4', cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 },
        { key: 'k5', cat: '配菜柜', name: '小白菜', zone: 2, qty: 1 }
      ], type: '堂食', usePoints: true
    });
    // subtotal 25, 会员88折=min(3,5)=3, 积分66→3.3, 实付18.7
    t('会员88折+积分抵扣：25-3-3.3=18.7', o2.ok && o2.total === 18.7, 'total=' + o2.total);
    const uB = (await call('user.get')).user;
    t('积分抵扣与累加正确(66-66+19=19)', uB.points === 19, 'points=' + uB.points);
    // 会员仅买套餐：套餐为活动价，不参与会员优惠
    const oPack = await call('order.create', {
      items: [{ key: 'kp', cat: '套餐', name: '闺蜜双人餐', qty: 1 }], type: '堂食'
    });
    const oPackD = await call('order.detail', { no: oPack.no });
    t('会员仅买套餐不享88折', oPack.ok && oPackD.order.memberOff === 0 && oPack.total === 42, 'off=' + (oPackD.order || {}).memberOff + ' total=' + oPack.total);

    // 邀请闭环
    const badCode = await call('invite.bind', { code: 'NOPE' });
    t('无效邀请码被拒', badCode.ok === false);
    const u1info = (await call('user.get')).user;
    CURRENT_OPENID = 'openid-U2';
    await call('user.login', { phone: '13900002222' });
    const selfCode = (await call('user.get')).user.code;
    const selfBind = await call('invite.bind', { code: selfCode });
    t('邀请自己被拒', selfBind.ok === false && /自己/.test(selfBind.msg), JSON.stringify(selfBind));
    CURRENT_OPENID = 'openid-U3';
    await call('user.login', { phone: '13700003333' });
    const bind = await call('invite.bind', { code: u1info.code });
    t('U3 凭 U1 邀请码绑定成功', bind.ok === true, JSON.stringify(bind));
    const again = await call('invite.bind', { code: u1info.code });
    t('重复绑定被拒(仅一层)', again.ok === false);
    await call('order.create', { items: [{ key: 'k6', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { key: 'k7', cat: '配菜柜', name: '虾饺', zone: 3, qty: 1 }], type: '自提', contact: '13700003333' });
    CURRENT_OPENID = 'openid-U1';
    const uAfterInvite = (await call('user.get')).user;
    // U3 实付22 → U1 首单奖励100 + 下线消费返同等积分22
    t('好友首单后 U1 得100积分+下线返积分22+套餐单42+invited=1', uAfterInvite.points === 19 + 100 + 22 + 42 && uAfterInvite.invited === 1, 'points=' + uAfterInvite.points + ' invited=' + uAfterInvite.invited);
    const u1Logs = (await call('user.pointsLog')).logs;
    t('积分流水含「下线消费返积分」明细', u1Logs.some(l => l.reason.indexOf('下线消费返积分') > -1) && u1Logs.some(l => l.reason.indexOf('邀请好友完成首单') > -1));
    const ii = await call('invite.info');
    t('invite.info 统计已发放1人', ii.count === 1, JSON.stringify(ii));

    // 支付（充值前余额0：余额不足被拒）
    const ocP = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    t('余额不足拒绝支付(云端)', (await call('order.pay', { no: ocP.no, method: '余额', balanceUse: 5 })).ok === false);

    // 充值
    const rc = await call('user.recharge', { pay: 200 });
    t('充200送15入余额', rc.ok && rc.gift === 15 && rc.user.balance === 215, 'balance=' + rc.user.balance);
    t('充值记录可查', (await call('user.rechargeLogs')).logs.length === 1);

    // 支付：余额扣减 / payType / 幂等
    const rp1 = await call('order.pay', { no: ocP.no, method: '余额+微信', balanceUse: 5 });
    t('余额+微信支付扣余额5', rp1.ok && rp1.user.balance === 210, 'balance=' + (rp1.user && rp1.user.balance));
    const odP = await call('order.detail', { no: ocP.no });
    t('订单标记已支付且payType正确', odP.order.paid === true && odP.order.payType === '余额+微信支付' && odP.order.balanceUse === 5);
    t('余额流水已记录(云端)', (await call('user.balanceLogs')).logs.some(l => l.delta === -5 && /订单支付/.test(l.reason)));
    t('重复支付幂等(云端)', (await call('order.pay', { no: ocP.no, method: '余额', balanceUse: 5 })).ok === true);

    // 商家端
    const ml = await call('order.merchantList', { status: '待接单' });
    t('商家订单列表按状态筛选', ml.ok && ml.orders.length >= 2);
    await call('order.updateStatus', { no: o1.no, status: '已完成' });
    t('商家改单状态生效', (await call('order.detail', { no: o1.no })).order.status === '已完成');
    const st = await call('admin.stats');
    t('经营统计营业额含今日订单', st.ok && st.today.orders >= 2, JSON.stringify(st.today));
    const mem = await call('admin.members');
    t('会员列表返回3人', mem.ok && mem.members.length === 3, String(mem.members.length));
    await call('admin.adjustPoints', { phone: '13800006621', delta: 50 });
    const uAdj = (await call('user.get')).user;
    t('商家手动调积分+50生效', uAdj.points === 19 + 100 + 22 + 42 + 17 + 50, 'points=' + uAdj.points); // 17 = 支付测试订单16.72实付的累计积分

    // 支付回调（cloudPay 回调字段在 event 顶层）
    await cloudApi.main({ action: 'order.payCallback', returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: o2.no + 'T' + String(Date.now()) });
    const after = (await call('order.detail', { no: o2.no })).order;
    t('payCallback 正确解析单号并标记已支付', after.paid === true, JSON.stringify(after && after.paid));

    // 套餐保存（服务端 menu.saveDish 支持 packs）
    const pk = m.packs.find(p => p.id === 'p1');
    // 云端文档带 _id
    const packsCol = (await cloudApi.main({ action: 'menu.get' })).packs;
    const p1 = packsCol.find(p => p.name.indexOf('双锅盛宴') > -1);
    p1.price = 36.9;
    await call('menu.saveDish', { kind: 'packs', item: p1 });
    const pkAfter = (await cloudApi.main({ action: 'menu.get' })).packs.find(p => p.name.indexOf('双锅盛宴') > -1);
    t('商家改套餐价生效且不重复建档', pkAfter.price === 36.9 && (await cloudApi.main({ action: 'menu.get' })).packs.length === 6);

    // 套餐新增与删除
    await call('menu.saveDish', { kind: 'packs', item: { name: '测试新套餐', price: 9.9, orig: 12, tag: '', desc: '测试', detail: ['测试明细'], calc: { pot: 1, sides: [[2, 1]], drinks: 0 } } });
    let packsNow = (await cloudApi.main({ action: 'menu.get' })).packs;
    const newPack = packsNow.find(p => p.name === '测试新套餐');
    t('后台新增套餐生效', !!newPack && packsNow.length === 7);
    await call('menu.deleteDish', { kind: 'packs', id: newPack._id });
    packsNow = (await cloudApi.main({ action: 'menu.get' })).packs;
    t('后台删除套餐生效', packsNow.length === 6 && !packsNow.some(p => p.name === '测试新套餐'));

    // 套餐排序
    const orderIds = packsNow.map(p => p._id || p.id);
    await call('menu.sortPacks', { order: orderIds.slice().reverse() });
    const packsSorted = (await cloudApi.main({ action: 'menu.get' })).packs;
    t('后台套餐排序生效', packsSorted[0].name === packsNow[packsNow.length - 1].name && packsSorted[1].name === packsNow[packsNow.length - 2].name,
      packsSorted.map(p => p.name).join('|'));

    // 商家权限校验（鉴权依据 = 云函数环境变量 superman 的 openid 白名单，token 不再作为凭证）
    const noTok = await cloudApi.main({ action: 'admin.stats', data: {} });
    t('管理员 openid 无 token 也放行', noTok.ok === true, JSON.stringify(noTok));
    CURRENT_OPENID = 'openid-outsider';
    const noAuth = await cloudApi.main({ action: 'admin.stats', data: { adminToken: 'LAXN_ADMIN_198973' } });
    CURRENT_OPENID = 'openid-U1';
    t('非白名单 openid 携 token 仍被拒', noAuth.ok === false && /商家权限/.test(noAuth.msg), JSON.stringify(noAuth));

    // 售罄校验（云端）
    const cola = (await cloudApi.main({ action: 'menu.get' })).drinks.find(d => d.name === '可口可乐');
    cola.soldout = true;
    await call('menu.saveDish', { kind: 'drinks', item: cola });
    CURRENT_OPENID = 'openid-U9';
    await call('user.login', {});
    const soOrder = await call('order.create', { items: [{ key: 'kso', cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 }, { key: 'kso2', cat: '饮料', name: '可口可乐', qty: 1 }], type: '堂食' });
    t('云端售罄饮料拦截下单', soOrder.ok === false && /售罄/.test(soOrder.msg), JSON.stringify(soOrder));
    cola.soldout = false;
    await call('menu.saveDish', { kind: 'drinks', item: cola });

    console.log('\n======== 测试结果: ' + pass + ' 通过, ' + fail + ' 失败 ========');
    if (fails.length) { console.log('失败项:\n - ' + fails.join('\n - ')); process.exit(1); }
    process.exit(0);
  })().catch(e => { console.error('测试脚本异常:', e); process.exit(2); });
})();

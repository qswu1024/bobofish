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
// 营销/会员/退款保存前要过设置密码：测试里先换一张凭证，后续调用统一带上
const PWD_TOKEN = mock.handle('merchant.verifyPwd', { pwd: '888888' }).token;
const mh = (action, data) => mock.handle(action, Object.assign({ pwdToken: PWD_TOKEN }, data));

// 工具函数（moneyFloor 先四舍五入到3位再向下取2位：浮点噪声按设计归一，如 26-18.8=7.199...→7.20）
t('moneyFloor 归一浮点噪声 7.199999→7.2', util.moneyFloor(7.199999) === 7.2, String(util.moneyFloor(7.199999)));
t('moneyFloor 真·向下取 7.999→7.99', util.moneyFloor(7.999) === 7.99, String(util.moneyFloor(7.999)));
t('fmt 格式 23 -> 23.00元', util.fmt(23) === '23.00元', util.fmt(23));
t('fmt 格式 39.9 -> 39.90元', util.fmt(39.9) === '39.90元', util.fmt(39.9));
t('fmt 不会出现 7.199999', util.fmt(26 - 18.8) === '7.20元', util.fmt(26 - 18.8));
// 结算页 / 云端共用同一套规则默认值：缺字段时两边必须算出同一个数
t('normRules 缺字段回落默认（88折/最高减5/20积分兑1元）', (() => {
  const r = util.normRules({});
  return r.discount === 88 && r.maxOff === 5 && r.pointsPerYuan === 100 && r.maxDeductRatio === 50;
})());
t('normRules 保留商家填的 0（最高减 0 = 不打折，不能被 ||5 顶掉）', util.normRules({ maxOff: 0 }).maxOff === 0);
t('normRules 兼容字符串数字（后台表单可能存成 "88"）', util.normRules({ discount: '88' }).discount === 88);
t('normRules 老数据只有 newUserCoupon 时三类券跟随（0 = 停发也跟）',
  util.normRules({ newUserCoupon: 0 }).nbDineAmt === 0 && util.normRules({ newUserCoupon: 6 }).nbPickAmt === 6);
t('normRules 三类券独立字段优先于 newUserCoupon', (() => {
  const r = util.normRules({ newUserCoupon: 10, nbDineAmt: 12, nbPickAmt: 0, nbDeliverDays: 7 });
  return r.nbDineAmt === 12 && r.nbPickAmt === 0 && r.nbDeliverAmt === 10 && r.nbDeliverDays === 7 && r.inviteReward === 5;
})());
t('会员有效期：过期后不再算会员', util.isMemberValid({ member: true, memberExp: '2020-01-01' }) === false);
t('会员有效期：未到期算会员', util.isMemberValid({ member: true, memberExp: '2999-12-31' }) === true);
t('会员有效期：老数据无到期日按有效处理', util.isMemberValid({ member: true }) === true);
const thu = util.memDeal({ mon: 3, wed: 5 });
console.log('  (今天周' + new Date().getDay() + '，memDeal=' + JSON.stringify(thu) + ')');
// 会员日赠品计价已由「抵用券」体系取代，计价不再依赖星期，无需固定 getDay

// 菜单
const menu = mh('menu.get');
t('menu.get 返回9个锅底', menu.guodi.length === 9);
t('menu.get 返回4个配菜分区', menu.zones.length === 4);
t('menu.get 分区价格为 2/3/4/10', menu.zones.map(z => z.price).join(',') === '2,3,4,10');
t('menu.get 返回5个饮料', menu.drinks.length === 5);
t('menu.get 返回6个套餐', menu.packs.length === 6);
// 主食 / 打包盒：锅底自带 2 人份主食，米饭是额外加购；打包盒按个卖
t('menu.get 返回主食与打包盒（米饭2元/份、大号盒2元/个、打包盒1元/个）', (() => {
  const ex = menu.extras || [];
  const rice = ex.find(x => x.name === '米饭' && x.cat === '主食');
  const big = ex.find(x => x.name === '啵啵鱼大号打包盒');
  const box = ex.find(x => x.name === '打包盒' && x.cat === '打包盒');
  return ex.length === 3 && !!rice && rice.price === 2 && rice.unit === '份'
    && !!big && big.price === 2 && big.unit === '个'
    && !!box && box.price === 1 && box.unit === '个';
})(), JSON.stringify(menu.extras));
t('锅底实价正确(霸王辣23/酸菜27/咖喱26/番茄27)',
  menu.guodi.find(g => g.id === 'g1').price === 23 &&
  menu.guodi.find(g => g.id === 'g5').price === 27 &&
  menu.guodi.find(g => g.id === 'g9').price === 26 &&
  menu.guodi.find(g => g.id === 'g8').price === 27);
t('无"现杀活鱼"/"巴沙"字样', !JSON.stringify(menu).match(/现杀活鱼|巴沙/));
// 首次授权绑定（手机号+昵称）
const bp = mh('user.bindPhone', { phone: '13912345678', nick: '小明' });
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
// 价格口径：卡片「单点X元」与弹层「可省Y元」必须同源，避免菜单调价后两边打架
t('套餐单点价与省额同源（弹层原价=报价原价，省额=原价-套餐价）', (() => menu.packs.every(p => {
  const q = packUtil.quote(menu, p);
  const r = packUtil.build(menu, p);
  const okSave = q.orig <= 0 ? q.save === 0 : util.moneyFloor(q.orig - p.price) === q.save;
  return r.packSheet.orig === q.orig && r.packSheet.price === p.price && okSave;
}))(), JSON.stringify(menu.packs.map(p => [p.id, packUtil.quote(menu, p)])));
t('套餐单点价按当前菜价重算（p3=100 而非写死的96）', packUtil.quote(menu, menu.packs.find(p => p.id === 'p3')).orig === 100);
t('p4 单点价 51、省 9 与卡片/弹层一致', (() => {
  const q = packUtil.quote(menu, menu.packs.find(p => p.id === 'p4'));
  return q.orig === 51 && q.save === 9;
})());
t('自选便宜搭配时提示单点更划算（p1 香辣×2=38 < 套餐39.9）', (() => {
  const p = menu.packs.find(x => x.id === 'p1');
  const r = packUtil.build(menu, p);
  const h = packUtil.selHint(menu, r.packSheet.price, r.groups, { pot: { '香辣啵啵鱼': 2, pkTotal: 2 } });
  return h.warn === true && /建议直接单点/.test(h.text);
})());
t('自选高价搭配时提示省额（p1 酸菜辣+番茄辣=54，省14.1）', (() => {
  const p = menu.packs.find(x => x.id === 'p1');
  const r = packUtil.build(menu, p);
  const h = packUtil.selHint(menu, r.packSheet.price, r.groups, { pot: { '酸菜辣啵啵鱼': 1, '番茄辣啵啵鱼': 1, pkTotal: 2 } });
  return h.warn === false && /省 14\.10元/.test(h.text);
})());
t('充值档位 100/6,200/15,300/25', JSON.stringify(menu.rules.rcTiers) === JSON.stringify([{ r: 100, g: 6 }, { r: 200, g: 15 }, { r: 300, g: 25 }]));

// 用户与会员
const u0 = mh('user.get').user;
t('演示用户已登录且为会员', u0.logged && u0.member === true);
t('演示用户 1286积分/26.5余额', u0.points === 1286 && u0.balance === 26.5);
const expBefore = u0.memberExp;
const u1 = mh('user.buyMember').user;
t('开通/续费会员到期日+30天', u1.memberExp > expBefore && u1.member, expBefore + '->' + u1.memberExp);

// 充值
const r1 = mh('user.recharge', { pay: 100 });
t('充100送6，余额 26.5+106=132.5', r1.gift === 6 && r1.user.balance === 132.5, 'gift=' + r1.gift + ' balance=' + r1.user.balance);
const r2 = mh('user.recharge', { pay: 50 });
t('非档位充值不赠送', r2.gift === 0 && r2.user.balance === 182.5, 'balance=' + r2.user.balance);
t('充值记录有2条新增', mh('user.rechargeLogs').logs.length >= 3);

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
const oc = mh('order.create', { items: cart, type: '堂食', tableNo: 'A12', contact: '', usePoints: true, subtotal, memberOff, dealOff: 0, fee: 0, deduct, total });
t('下单成功返回单号', !!oc.no, JSON.stringify(oc));
t('堂食订单生成4位取餐码', /^\d{4}$/.test(mh('order.detail', { no: oc.no }).order.pickupCode || ''));
t('无桌号堂食也可下单(桌号选填)', !!mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', contact: '', usePoints: false, deduct: 0, total: 19 }).no);
const od = mh('order.detail', { no: oc.no }).order;
t('订单小计47/会员优惠5/抵扣21/实付21',
  od.items && od.subtotal === 47 && od.memberOff === 5 && od.deduct === 21 && od.total === 21,
  JSON.stringify({ s: od.subtotal, m: od.memberOff, d: od.deduct, t: od.total }));
t('订单条目带价格（price>0，详情不显示NaN）', od.items.length > 0 && od.items.every(i => typeof i.price === 'number' && i.price > 0),
  JSON.stringify(od.items.map(i => ({ n: i.name, p: i.price }))));
const u2 = mh('user.get').user;
t('积分变动：1286-420(抵扣)+21(实付21)+19(无桌号验证单)=906', u2.points === 906, 'points=' + u2.points);
t('积分明细含抵扣与获得两条', (() => {
  const logs = mh('user.pointsLog').logs;
  return logs.some(l => l.reason.indexOf('积分抵扣') > -1) && logs.some(l => l.reason.indexOf('下单消费获得') > -1);
})());
t('订单列表包含新订单', mh('order.list').orders.some(o => o.no === oc.no));
mh('order.updateStatus', { no: oc.no, status: '制作中' });

// 支付：余额扣减 / 流水 / payType（演示用户当前余额 182.5）
const ocLow = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 500 }); // 大额单触发余额不足
const bal0 = mh('user.get').user.balance;
t('余额不足拒绝支付', bal0 < 500 && mh('order.pay', { no: ocLow.no, method: '余额', balanceUse: 500 }).ok === false, 'bal=' + bal0);
t('余额不足时订单未被标记支付', mh('order.detail', { no: ocLow.no }).order.paid === false);
const ocPay = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 19 });
const balBefore = mh('user.get').user.balance;
const rPay = mh('order.pay', { no: ocPay.no, method: '余额', balanceUse: 19 });
t('余额支付扣减余额并标记payType', rPay.ok && rPay.user.balance === Math.floor((balBefore - 19) * 100) / 100
  && mh('order.detail', { no: ocPay.no }).order.payType === '余额支付', JSON.stringify(rPay));
t('余额流水已记录(-19)', mock.db().balancelogs.length > 0 && mock.db().balancelogs[0].delta === -19 && mock.db().balancelogs[0].method === '余额');
const ocMix = mh('order.create', { items: [{ cat: '锅底', name: '川味火锅', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 23 });
const balMix = mh('user.get').user.balance;
const rMix = mh('order.pay', { no: ocMix.no, method: '余额+微信', balanceUse: 10 });
t('余额+微信混合支付扣余额10', rMix.ok && rMix.user.balance === Math.floor((balMix - 10) * 100) / 100
  && mh('order.detail', { no: ocMix.no }).order.payType === '余额+微信支付', JSON.stringify(rMix));
t('重复支付幂等返回ok', mh('order.pay', { no: ocMix.no, method: '余额', balanceUse: 5 }).ok === true);

// 套餐管理：编辑/新增/排序
mh('menu.saveDish', { kind: 'packs', item: { id: 'p2', name: '单人尝鲜套餐', price: 16.8 } });
t('套餐编辑生效(18.8→16.8)', mh('menu.get').packs.find(p => p.id === 'p2').price === 16.8);
mh('menu.saveDish', { kind: 'packs', item: { name: '测试套餐X', price: 20 } });
const newX = mh('menu.get').packs.find(p => p.name === '测试套餐X');
t('套餐新增生效且自动生成id', !!newX && !!newX.id);
const orderBefore = mh('menu.get').packs.map(p => p.id || p.name);
mh('menu.sortPacks', { order: orderBefore.slice().reverse() });
t('套餐排序生效', JSON.stringify(mh('menu.get').packs.map(p => p.id || p.name)) === JSON.stringify(orderBefore.slice().reverse()));
mh('menu.saveDish', { kind: 'packs', item: { id: 'p2', name: '单人尝鲜套餐', price: 18.8 } }); // 恢复原价，不影响下游用例

// 套餐图片：商家端写 img（包内路径 / 云存储 fileID / 清空），顾客端 menu.get 原样读到
const P2_IMG = '/images/base/p2-danren.png';
mh('menu.saveDish', { kind: 'packs', item: { id: 'p2', img: P2_IMG } });
t('套餐图片可为包内路径', mh('menu.get').packs.find(p => p.id === 'p2').img === P2_IMG);
const fid = 'cloud://bobofish.abc/packs/pk_1.jpg';
mh('menu.saveDish', { kind: 'packs', item: { id: 'p2', img: fid } });
t('套餐图片可为云存储 fileID', mh('menu.get').packs.find(p => p.id === 'p2').img === fid);
mh('menu.saveDish', { kind: 'packs', item: { id: 'p2', img: '' } });
t('套餐图片可清空（顾客端不显示图）', mh('menu.get').packs.find(p => p.id === 'p2').img === '');
mh('menu.saveDish', { kind: 'packs', item: { id: 'p2', img: P2_IMG } }); // 还原，供后续用例使用

// 首页轮播图：商家整组保存（图片/标题/跳转），数组顺序即展示顺序
mh('menu.saveBanners', { items: [
  { cap: '第一张', sub: '副标题1', img: '/images/base/all.jpg' },
  { cap: '第二张', img: '/images/base/all.jpg', link: 'recharge' },
  { cap: '第三张', img: '/images/base/all.jpg', link: 'menu', on: false }
] });
const bns = mh('menu.get').banners;
t('轮播图整组保存：按提交顺序落库（sort 1/2/3）',
  bns.length === 3 && bns[0].cap === '第一张' && bns[0].sort === 1 && bns[2].sort === 3, JSON.stringify(bns));
t('轮播图未指定跳转时按位置兜底（第 1 张=优惠券）', bns[0].link === 'coupons');
t('轮播图保留商家指定的跳转与隐藏开关', bns[1].link === 'recharge' && bns[2].on === false);
mh('menu.saveBanners', { items: [{ cap: '只剩一张', img: '/images/base/all.jpg', link: 'menu' }] });
t('轮播图减少张数时整组覆盖（不留脏数据）', (() => {
  const b = mh('menu.get').banners;
  return b.length === 1 && b[0].cap === '只剩一张' && b[0].link === 'menu' && b[0].sort === 1;
})());
t('轮播图非法跳转不原样入库（按位置兜底）', (() => {
  mh('menu.saveBanners', { items: [{ cap: 'x', img: '/images/base/all.jpg', link: 'javascript:alert(1)' }] });
  return mh('menu.get').banners[0].link === 'coupons';
})());
// 还原默认 3 张，避免影响其他用例
mh('menu.saveBanners', { items: [
  { cap: '招牌 · 霸王辣啵啵鱼', sub: '鲜辣入魂', img: '/images/base/霸王辣啵啵鱼.jpg', link: 'coupons' },
  { cap: '番茄辣啵啵鱼', sub: '不辣', img: '/images/base/番茄辣啵啵鱼.jpg', link: 'recharge' },
  { cap: '自选配菜柜', sub: '按份自选', img: '/images/base/all.jpg', link: 'menu' }
] });

// 图片字段全覆盖：锅底 / 饮料 / 配菜柜条目 都能单独设图，且不破坏原有回退规则
t('imgOf 无自有图时按命名规则回退(配菜分区)', util.imgOf('油麦菜', '油麦菜', 2) === '/images/2yuan/油麦菜.jpg');
t('imgOf 有自有图时优先用自己的', util.imgOf({ name: '油麦菜', img: 'cloud://x/y.jpg' }, '油麦菜', 2) === 'cloud://x/y.jpg');
t('imgOf 字符串条目也能回退', util.imgOf('油麦菜', '油麦菜', 2) === util.dishImg('油麦菜', 2));
mh('menu.saveDish', { kind: 'guodi', item: { id: 'g2', img: 'cloud://bobofish.abc/menu/g2.jpg' } });
t('锅底可设置图片', mh('menu.get').guodi.find(g => g.id === 'g2').img === 'cloud://bobofish.abc/menu/g2.jpg');
mh('menu.saveDish', { kind: 'guodi', item: { id: 'g2', img: '/images/base/香辣啵啵鱼.jpg' } }); // 还原
const drink0 = mh('menu.get').drinks[0];
mh('menu.saveDish', { kind: 'drinks', item: { id: drink0.id, name: drink0.name, img: 'cloud://bobofish.abc/menu/cola.jpg' } });
t('饮料可设置图片', mh('menu.get').drinks.find(d => d.id === drink0.id).img === 'cloud://bobofish.abc/menu/cola.jpg');
mh('menu.saveDish', { kind: 'drinks', item: { id: drink0.id, name: drink0.name, img: '' } }); // 还原
const z2raw = mh('menu.get').zones.find(z => z.zone === 2);
const z2itemsOrig = z2raw.items.slice();
const z2itemsNew = z2itemsOrig.map((it, k) => k === 0
  ? { name: typeof it === 'string' ? it : it.name, soldout: false, img: 'cloud://bobofish.abc/menu/side.jpg' }
  : it);
mh('menu.saveZone', { zone: { zone: 2, price: z2raw.price, items: z2itemsNew } });
const z2itemsAfter = mh('menu.get').zones.find(z => z.zone === 2).items;
t('配菜柜单条可设图片且不改名', typeof z2itemsAfter[0] === 'object' && z2itemsAfter[0].img === 'cloud://bobofish.abc/menu/side.jpg'
  && z2itemsAfter[0].name === (typeof z2itemsOrig[0] === 'string' ? z2itemsOrig[0] : z2itemsOrig[0].name));
mh('menu.saveZone', { zone: { zone: 2, price: z2raw.price, items: z2itemsOrig } }); // 还原
t('商家改状态→制作中', mh('order.detail', { no: oc.no }).order.status === '制作中');

/* 抵用券：会员生效日发券（每月内周一3元/周三5元），先抵扣后88折 */
const clist = mh('user.get').user.couponList || [];
const mlist = clist.filter(c => c.wd > 0);
t('会员有效期内发券：周一3元/周三5元各若干张（含历史周期补发）', mlist.length >= 8 && mlist.every(c => c.wd === 1 ? c.amt === 3 : c.amt === 5) && mlist.every(c => !c.used), 'n=' + mlist.length);
t('新人券面额跟随后台配置（当前 10 元/张 × 3 张）', clist.filter(c => c.wd === 0).length === 3 && clist.filter(c => c.wd === 0).every(c => c.amt === 10 && !c.used), JSON.stringify(clist.filter(c => c.wd === 0)));
t('非对应日期的会员券下单被拒', (() => {
  const d0 = new Date(), p0 = n => (n < 10 ? '0' + n : '' + n);
  const today = d0.getFullYear() + '-' + p0(d0.getMonth() + 1) + '-' + p0(d0.getDate());
  const cOther = clist.find(c => c.wd > 0 && c.date !== today); // 取一张非今日的会员券
  if (!cOther) return true;
  const r0 = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, couponId: cOther.id, deduct: 0, total: 19 });
  return r0.ok === false && /抵用券/.test(r0.msg);
})());
/* 抵用券（限价抵一份 ≤券面额 的配菜/饮料）：先抵扣，后88折 */
const d0c = new Date(), p0c = n => (n < 10 ? '0' + n : '' + n);
const todayC = d0c.getFullYear() + '-' + p0c(d0c.getMonth() + 1) + '-' + p0c(d0c.getDate());
const c3 = mock.db().user.couponList.find(c => c.wd === 1); c3.date = todayC; c3.used = false; // 周一3元券
const c5 = mock.db().user.couponList.find(c => c.wd === 3); c5.date = todayC; c5.used = false; // 周三5元券
t('3元券限价抵一份：抵2元油麦菜，88折按剩余19计2.28，实付16.72', (() => {
  const rc = mh('order.create', { items: [
    { key: 'kc1', cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
    { key: 'kc2', cat: '配菜柜', name: '油麦菜', spec: '2元区/份', zone: 2, qty: 1 }
  ], type: '堂食', usePoints: false, couponId: c3.id, deduct: 0, total: 21 });
  const odc = mh('order.detail', { no: rc.no }).order;
  return odc && odc.couponOff === 2 && odc.memberOff === 2.28 && odc.total === 16.72
    && odc.couponName === '周一3元券（油麦菜）';
})());
t('5元券限价抵一份：自动抵最贵的符合项（可乐4元）', (() => {
  const rc = mh('order.create', { items: [
    { key: 'kd1', cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
    { key: 'ks1', cat: '配菜柜', name: '肥牛卷', spec: '10元区/份', zone: 10, qty: 1 },
    { key: 'kdr1', cat: '饮料', name: '可口可乐', qty: 1 }
  ], type: '堂食', usePoints: false, couponId: c5.id, deduct: 0, total: 33 });
  const odc = mh('order.detail', { no: rc.no }).order;
  return odc && odc.couponOff === 4 && odc.memberOff === 3.48 && odc.total === 25.52
    && odc.couponName === '周三5元券（可口可乐）';
})());
t('订单无券面额内配菜/饮料时用券被拒', (() => {
  const cR = mock.db().user.couponList.find(c => c.wd === 1 && c.id !== c3.id);
  cR.date = todayC; cR.used = false;
  const r0 = mh('order.create', { items: [
    { cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
    { cat: '配菜柜', name: '肥牛卷', spec: '10元区/份', zone: 10, qty: 1 }
  ], type: '堂食', usePoints: false, couponId: cR.id, deduct: 0, total: 29 });
  return r0.ok === false && /没有 3 元及以内/.test(r0.msg);
})());
t('抵用券一次性核销', mock.db().user.couponList.find(c => c.id === c3.id).used === true);
/* 新人券：堂食 / 自提 / 外送 各一张，默认各 10 元、领取后 30 天有效（均可后台配置） */
const p2 = n => (n < 10 ? '0' + n : '' + n);
const dayStr = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
const nbExpExpect = dayStr(30);
t('新人券三张：堂食/自取/外送各一张、各 10 元', (() => {
  const nbs = (mock.db().user.couponList || []).filter(c => c.wd === 0);
  return nbs.length === 3 && ['堂食', '自提', '外送'].every(sc => nbs.filter(c => c.scope === sc).length === 1)
    && nbs.every(c => c.amt === 10);
})(), JSON.stringify((mock.db().user.couponList || []).filter(c => c.wd === 0)));
t('新人券有效期＝领取当天 + 配置天数（默认 30 天）', (mock.db().user.couponList || []).filter(c => c.wd === 0).every(c => c.exp === nbExpExpect), nbExpExpect);
t('新人堂食券不能用于外卖单（分场景校验）', (() => {
  const r0 = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700001234', address: '重庆市永川区中山路街道昌州大道东段789号附近', lat: 29.36, lng: 105.93, usePoints: false, couponId: 'nb_dine', fee: 3, total: 19 });
  return r0.ok === false && /仅限堂食/.test(r0.msg);
})());
t('新人外卖券不能用于自提单（分场景校验）', (() => {
  const r0 = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '自提', contact: '13700001234', usePoints: false, couponId: 'nb_deliver', total: 19 });
  return r0.ok === false && /仅限外送/.test(r0.msg);
})());
t('新人券过期后不可用（领取后超一个月）', (() => {
  const nb = mock.db().user.couponList.find(c => c.id === 'nb_pick');
  const bakExp = nb.exp;
  nb.exp = '2000-01-01'; nb.used = false;
  const r0 = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '自提', usePoints: false, couponId: 'nb_pick', total: 19 });
  nb.exp = bakExp;
  return r0.ok === false && /过期/.test(r0.msg);
})());
/* 新人券：可与套餐同用但不抵套餐费用 */
t('新人堂食券：套餐+饮料订单只抵非套餐部分（min(10,4)=4，券后余额 0 不再享 88 折）', (() => {
  const nb = mock.db().user.couponList.find(c => c.id === 'nb_dine');
  nb.used = false;
  const rc = mh('order.create', { items: [
    { key: 'knp', cat: '套餐', name: '单人尝鲜套餐', qty: 1, zone: 0, spec: '香辣啵啵鱼 · 2元区配菜: 油麦菜+生菜' },
    { key: 'knd', cat: '饮料', name: '可口可乐', qty: 1 }
  ], type: '堂食', usePoints: false, couponId: 'nb_dine', deduct: 0, total: 22.8 });
  const odn = mh('order.detail', { no: rc.no }).order;
  return odn && odn.couponOff === 4 && odn.memberOff === 0 && odn.total === 18.8 && odn.couponName === '新人堂食券';
})());
t('纯套餐订单新人券被拒（不抵套餐费用）', (() => {
  const nb2 = mock.db().user.couponList.find(c => c.id === 'nb_pick');
  nb2.used = false;
  const r1 = mh('order.create', { items: [{ key: 'knp2', cat: '套餐', name: '单人尝鲜套餐', qty: 1, zone: 0, spec: '香辣啵啵鱼 · 2元区配菜: 油麦菜+生菜' }], type: '自提', usePoints: false, couponId: 'nb_pick', total: 18.8 });
  return r1.ok === false && /套餐/.test(r1.msg);
})());
t('纯套餐订单用券被拒，提示「套餐不参与优惠」', (() => {
  const nb = mock.db().user.couponList.find(c => c.id === 'nb_dine');
  const bak = nb.used;
  nb.used = false;
  const r0 = mh('order.create', { items: [{ cat: '套餐', name: '单人尝鲜套餐', qty: 1 }], type: '堂食', couponId: 'nb_dine', usePoints: false });
  nb.used = bak; // 还原，不影响后面「用掉一张」的断言
  return r0.ok === false && /套餐不参与优惠/.test(r0.msg);
})());
t('一次只能使用一张优惠券（提交两张直接被拒）', (() => {
  const r0 = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', couponIds: ['nb_dine', 'nb_pick'], usePoints: false });
  return r0.ok === false && /一张/.test(r0.msg);
})());
t('会员：券后余额 88 折（套餐不算，38.8−10=28.8，非套餐余额 20−10=10 → 减 1.2）', (() => {
  const nb = mock.db().user.couponList.find(c => c.id === 'nb_dine');
  nb.used = false;
  const rc = mh('order.create', { items: [
    { cat: '套餐', name: '单人尝鲜套餐', qty: 1 },
    { cat: '配菜柜', name: '肥牛卷', zone: 10, qty: 2 }
  ], type: '堂食', couponId: 'nb_dine', usePoints: false });
  const od = mh('order.detail', { no: rc.no }).order;
  return od && od.subtotal === 38.8 && od.couponOff === 10 && od.memberOff === 1.2 && od.total === 27.6;
})());
t('会员单次折扣上限 5 元（券后余额 54 元本应减 6.48）', (() => {
  const nb = mock.db().user.couponList.find(c => c.id === 'nb_dine');
  nb.used = false;
  const rc = mh('order.create', { items: [
    { cat: '锅底', name: '酸菜辣啵啵鱼', qty: 2 },
    { cat: '配菜柜', name: '肥牛卷', zone: 10, qty: 1 }
  ], type: '堂食', couponId: 'nb_dine', usePoints: false });
  const od = mh('order.detail', { no: rc.no }).order;
  return od && od.subtotal === 64 && od.couponOff === 10 && od.memberOff === 5 && od.total === 49;
})());
t('新人券用掉一张不影响另外两张', (() => {
  const list = mock.db().user.couponList || [];
  return list.find(c => c.id === 'nb_dine').used === true && list.filter(c => c.wd === 0 && !c.used).length >= 1;
})());

/* 新人券：法定节假日 / 情人节 / 圣诞节 不可用 */
const holidays = require(path.join(ROOT, 'miniprogram/utils/holidays.js'));
t('节假日日历：2026 春节按放假调休整段拦截（2/15–2/23，含调休连休）',
  ['2026-02-15', '2026-02-17', '2026-02-22', '2026-02-23'].every(d => holidays.blockOf(d) === '春节')
  && holidays.blockOf('2026-02-14') === '情人节' && holidays.blockOf('2026-02-24') === '',
  holidays.blockOf('2026-02-23') + '/' + holidays.blockOf('2026-02-24'));
t('节假日日历：2026 清明/劳动节/端午/中秋/国庆/元旦',
  holidays.blockOf('2026-01-01') === '元旦' && holidays.blockOf('2026-04-04') === '清明节'
  && holidays.blockOf('2026-05-05') === '劳动节' && holidays.blockOf('2026-06-19') === '端午节'
  && holidays.blockOf('2026-09-27') === '中秋节' && holidays.blockOf('2026-10-07') === '国庆节');
t('节假日日历：2027 春节从除夕（2/5）起算、到初八（2/13）止',
  holidays.blockOf('2027-02-05') === '春节' && holidays.blockOf('2027-02-13') === '春节'
  && holidays.blockOf('2027-02-04') === '' && holidays.blockOf('2027-02-14') === '情人节');
t('节假日日历：情人节 / 圣诞节任何年份都拦', holidays.blockOf('2026-02-14') === '情人节'
  && holidays.blockOf('2031-12-25') === '圣诞节' && holidays.blockOf('2026-12-24') === '');
t('节假日日历：平常日子放行（不误伤工作日）',
  holidays.blockOf('2026-12-10') === '' && holidays.blockOf('2026-03-10') === '' && holidays.blockOf('2026-06-18') === '');
t('节假日日历：表外年份兜底（2028 除夕 1/25 ~ 初六 1/31）',
  holidays.blockOf('2028-01-25') === '春节' && holidays.blockOf('2028-01-26') === '春节'
  && holidays.blockOf('2028-01-24') === '' && holidays.blockOf('2028-10-01') === '国庆节');
t('节假日日历：格式非法按放行处理（宁可放行也不误伤）',
  holidays.blockOf('') === '' && holidays.blockOf('2026-2-3') === '' && holidays.blockOf(null) === '');
t('节假日日历：小程序端与云函数两份文件内容完全一致',
  fs.readFileSync(path.join(ROOT, 'miniprogram/utils/holidays.js'), 'utf8')
  === fs.readFileSync(path.join(ROOT, 'cloudfunctions/api/holidays.js'), 'utf8'));
t('演示层：节假日下单用新人券被拒（券不核销、节后照用）', (() => {
  const bak = holidays.blockOf;
  const nb = mock.db().user.couponList.find(c => c.id === 'nb_pick');
  const bakUsed = nb.used;
  holidays.blockOf = () => '春节';
  nb.used = false;
  const r0 = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '自提', usePoints: false, couponId: 'nb_pick', total: 19 });
  const stillUsable = nb.used === false;
  holidays.blockOf = bak;
  nb.used = bakUsed;
  return r0.ok === false && /春节/.test(r0.msg) && /新人券不可用/.test(r0.msg) && stillUsable;
})());

t('演示层：单场景填 0 只停发该场景（堂食0 / 自提10）', (() => {
  const d = mock.db();
  const bak = JSON.parse(JSON.stringify(d.rules));
  d.user.couponList = (d.user.couponList || []).filter(c => c.wd !== 0);
  d.user.nbIssued = false;
  mh('settings.save', { rules: Object.assign({}, d.rules, { nbDineAmt: 0, nbPickAmt: 10, nbDeliverAmt: 10 }) });
  const r0 = mh('user.get');
  const nbs = (r0.user.couponList || []).filter(c => c.wd === 0);
  const hadDine = nbs.some(c => c.id === 'nb_dine');
  const hadPick = nbs.some(c => c.id === 'nb_pick');
  mh('settings.save', { rules: bak });
  return !hadDine && hadPick && nbs.length === 2;
})());

t('演示层：三类券金额/天数各自独立（12元7天 / 8元15天 / 6元45天）', (() => {
  const d = mock.db();
  const bak = JSON.parse(JSON.stringify(d.rules));
  d.user.couponList = (d.user.couponList || []).filter(c => c.wd !== 0);
  d.user.nbIssued = false;
  mh('settings.save', { rules: Object.assign({}, d.rules, {
    nbDineAmt: 12, nbPickAmt: 8, nbDeliverAmt: 6,
    nbDineDays: 7, nbPickDays: 15, nbDeliverDays: 45
  }) });
  const nbs = (mh('user.get').user.couponList || []).filter(c => c.wd === 0);
  const byId = id => nbs.find(c => c.id === id) || {};
  const ok = byId('nb_dine').amt === 12 && byId('nb_dine').exp === dayStr(7)
    && byId('nb_pick').amt === 8 && byId('nb_pick').exp === dayStr(15)
    && byId('nb_deliver').amt === 6 && byId('nb_deliver').exp === dayStr(45);
  mh('settings.save', { rules: bak });
  return ok;
})());

// 老数据迁移：单张通用 newbie 券 → 三张分场景券（未使用的按原面额补，已用掉的不再补）
t('老数据迁移：未使用的通用 newbie 券拆成三张分场景券（面额跟后台配置）', (() => {
  const d = mock.db();
  d.user.couponList = (d.user.couponList || []).filter(c => c.wd !== 0);
  d.user.nbIssued = false;
  d.user.couponList.push({ id: 'newbie', amt: 6, wd: 0, date: '', used: false });
  const r0 = mh('user.get');
  const nbs = (r0.user.couponList || []).filter(c => c.wd === 0);
  return nbs.length === 3 && nbs.every(c => c.amt === 10 && c.id !== 'newbie') && !(r0.user.couponList || []).some(c => c.id === 'newbie');
})());
t('老数据迁移：通用券已用掉的用户不再重复发券', (() => {
  const d = mock.db();
  d.user.couponList = (d.user.couponList || []).filter(c => c.wd !== 0);
  d.user.nbIssued = false;
  d.user.couponList.push({ id: 'newbie', amt: 6, wd: 0, date: '', used: true });
  const r0 = mh('user.get');
  return !(r0.user.couponList || []).some(c => c.wd === 0 && !c.used);
})());

t('order.merchantList 返回全部订单', mh('order.merchantList').orders.length >= 1);
t('外送订单存地址且条目带价格', (() => {
  const ocAddr = mh('order.create', { items: [{ key: 'kd', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700001234', cname: '张三', usePoints: false, deduct: 0, fee: 3, total: 22, address: '重庆市永川区中山路街道昌州大道东段789号附近', lat: 29.36, lng: 105.93 });
  const odAddr = mh('order.detail', { no: ocAddr.no }).order;
  return odAddr && odAddr.address && odAddr.items[0].price === 19 && !odAddr.pickupCode; // 外送无取餐码
})());
t('配菜条目缺zone时按菜名反查计价（老订单/再来一单兜底）', (() => {
  const ocZ = mh('order.create', { items: [{ key: 'kz0', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { key: 'kz', cat: '配菜柜', name: '油麦菜', qty: 1, zone: 0, spec: '' }], type: '堂食', usePoints: false, deduct: 0, total: 21 });
  const odZ = mh('order.detail', { no: ocZ.no }).order;
  return odZ && odZ.items[1].price === 2;
})());
t('套餐下单按套餐价计价、视为已选锅底、备注可存', (() => {
  const ocP = mh('order.create', { items: [{ key: 'kp1', cat: '套餐', name: '单人尝鲜套餐', qty: 1, zone: 0, spec: '香辣啵啵鱼 · 2元区配菜: 油麦菜+生菜' }], type: '堂食', usePoints: false, deduct: 0, total: 18.8, remark: '少辣多加米饭' });
  const odP = mh('order.detail', { no: ocP.no }).order;
  return odP && odP.items[0].price === 18.8 && odP.remark === '少辣多加米饭';
})());
t('外送下单自动存地址簿（含联系人/电话）', (() => {
  const l1 = mh('addr.list').list;
  return l1.length === 1 && l1[0].cname === '张三' && l1[0].contact === '13700001234';
})());
t('相同地址重复下单不重复保存且置顶', (() => {
  mh('order.create', { items: [{ key: 'kd2', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700001234', cname: '张三', usePoints: false, deduct: 0, fee: 3, total: 22, address: '重庆市永川区中山路街道昌州大道东段789号附近', lat: 29.36, lng: 105.93 });
  const l2 = mh('addr.list').list;
  return l2.length === 1;
})());
t('不同地址新增一条，addr.delete 可删除', (() => {
  mh('order.create', { items: [{ key: 'kd3', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', contact: '13700005678', cname: '李四', usePoints: false, deduct: 0, fee: 3, total: 22, address: '永川区人民大道 100 号', lat: 29.35, lng: 105.92 });
  const l3 = mh('addr.list').list;
  const ok3 = l3.length === 2 && l3[0].cname === '李四'; // 最近使用的排最前
  mh('addr.delete', { id: l3[0].id });
  return ok3 && mh('addr.list').list.length === 1;
})());

// 售罄（演示层）：锅底售罄 → 下单被拒
mh('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on', soldout: true } });
const ocSo = mh('order.create', { items: [{ key: 'kso', cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 23 });
t('演示层售罄锅底拦截下单', ocSo.ok === false && /售罄/.test(ocSo.msg), JSON.stringify(ocSo));
mh('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on', soldout: false } });

// 邀请
t('invite.info 返回邀请码', mh('invite.info').code === 'BB8888');
t('invite.bind 演示模式返回 ok', mh('invite.bind', { code: 'BB1234' }).ok === true);
t('invite.info 返回邀请奖励金额（默认 5 元，不再返回积分）', (() => {
  const r = mh('invite.info');
  return r.reward === 5 && r.records[0].reward.indexOf('元') > -1 && r.records[0].reward.indexOf('积分') < 0;
})(), JSON.stringify(mh('invite.info')));
t('invite.qrcode 演示模式给出明确提示（不返回假图）', (() => {
  const r = mh('invite.qrcode');
  return r.ok === false && /演示模式/.test(r.msg);
})());

// 菜品/分区/设置保存
mh('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 25, sub: 'x', intro: 'y', status: 'on' } });
t('menu.saveDish 改价生效(23→25)', mh('menu.get').guodi.find(g => g.id === 'g1').price === 25);
mh('menu.saveDish', { kind: 'guodi', item: { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on' } });
mh('menu.saveZone', { zone: { zone: 2, price: 3, ico: '🥬', items: ['小白菜'] } });
t('menu.saveZone 改价生效(2→3)', mh('menu.get').zones.find(z => z.zone === 2).price === 3);
mh('menu.saveZone', { zone: { zone: 2, price: 2, ico: '🥬', items: ['小白菜', '生菜', '油麦菜', '娃娃菜', '黄豆芽', '冬瓜', '粉丝', '宽粉'] } });
mh('settings.save', { rules: { mon: 4 } });
t('settings.save 改周一抵扣生效', mh('menu.get').rules.mon === 4);
mh('settings.save', { rules: { mon: 3 } });

// 套餐删除（演示层）
mh('menu.saveDish', { kind: 'drinks', item: { name: '王老吉', price: 5, ico: '🥤', status: 'on' } });
t('演示层新增饮料生效', mh('menu.get').drinks.length === 6);
mh('menu.deleteDish', { kind: 'drinks', id: '王老吉' });
t('演示层删除饮料生效', mh('menu.get').drinks.length === 5);

// 饮料管理：编辑（改名/改价）必须原地更新，不得误判为新增产生重复
const cola0 = mh('menu.get').drinks.find(x => x.name === '可口可乐');
t('种子饮料带id(d1)', !!cola0 && cola0.id === 'd1', JSON.stringify(cola0));
mh('menu.saveDish', { kind: 'drinks', item: Object.assign({}, cola0, { name: '可口可乐zero', price: 5 }) });
let drinksNow = mh('menu.get').drinks;
t('饮料改名改价生效且不重复建档', drinksNow.length === 5 && !!drinksNow.find(x => x.name === '可口可乐zero' && x.price === 5), 'n=' + drinksNow.length);
const edited = drinksNow.find(x => x.id === 'd1');
mh('menu.saveDish', { kind: 'drinks', item: Object.assign({}, edited, { name: '可口可乐', price: 4 }) }); // 恢复
mh('menu.saveDish', { kind: 'drinks', item: { name: '无id旧数据测试', price: 6, ico: '🧃', status: 'on' } });
drinksNow = mh('menu.get').drinks;
const noIdItem = drinksNow.find(x => x.name === '无id旧数据测试');
t('无id新增饮料自动生成id', !!noIdItem && !!noIdItem.id);
noIdItem.price = 7;
mh('menu.saveDish', { kind: 'drinks', item: noIdItem }); // 带 id 再编辑
drinksNow = mh('menu.get').drinks;
t('新增后的饮料可再编辑生效且不重复', drinksNow.length === 6 && drinksNow.filter(x => x.name === '无id旧数据测试').length === 1 && drinksNow.find(x => x.name === '无id旧数据测试').price === 7);
mh('menu.deleteDish', { kind: 'drinks', id: noIdItem.id });
t('清理测试饮料', mh('menu.get').drinks.length === 5);
// 旧缓存数据（饮料无 id）+ 改名保存：必须按「原名称 srcName」原地更新，不得产生重复
mh('menu.saveDish', { kind: 'drinks', item: { name: '旧可乐', price: 4, ico: '🥤', status: 'on' } });
const oldItem = mh('menu.get').drinks.find(x => x.name === '旧可乐');
delete oldItem.id; delete oldItem._id; // 模拟旧缓存无 id 数据
mh('menu.saveDish', { kind: 'drinks', item: { name: '旧可乐升级版', price: 5, ico: '🥤', status: 'on', soldout: false }, srcName: '旧可乐' });
drinksNow = mh('menu.get').drinks;
t('无id旧数据改名保存：原地更新不重复', drinksNow.length === 6 && drinksNow.filter(x => x.name.indexOf('旧可乐') > -1).length === 1 && drinksNow.find(x => x.name === '旧可乐升级版').price === 5, 'n=' + drinksNow.length);
mh('menu.deleteDish', { kind: 'drinks', id: '旧可乐升级版' });

/* ---- 堂食扫码点餐：桌号解析 / 自动带入 / 订单带桌号 ---- */
section('Part1.1 桌号（扫码点餐）');
const tableUtil = require('../miniprogram/utils/table.js');
t('桌号规范化：桌 A12 → A12', tableUtil.norm('桌 A12') === 'A12', tableUtil.norm('桌 A12'));
t('桌号规范化：全角 Ａ１２ → A12', tableUtil.norm('Ａ１２') === 'A12', tableUtil.norm('Ａ１２'));
t('桌号规范化：空值/非法字符不炸', tableUtil.norm(null) === '' && tableUtil.norm('  ') === '');
t('scene 解析 t=A12（URL 编码）', tableUtil.fromOptions({ query: { scene: 't%3DA12' } }) === 'A12');
t('scene 解析纯桌号 A9', tableUtil.fromOptions({ query: { scene: 'A9' } }) === 'A9');
t('页面参数 table=B2 解析', tableUtil.fromOptions({ query: { table: 'B2' } }) === 'B2');
t('普通链接二维码 q 里取桌号', tableUtil.fromOptions({ query: { q: 'https%3A%2F%2Fx.cn%2F%3Ft%3DC7' } }) === 'C7');
t('无桌号参数返回空', tableUtil.fromOptions({ query: {} }) === '');
// 批量录入：空格不能当分隔符（「A 1」曾被拆成桌A、桌1 两张桌）
t('批量解析 A1 → 一张桌', tableUtil.expandBatch('A1').join(',') === 'A1', tableUtil.expandBatch('A1').join(','));
t('批量解析「A 1」不再拆成两张桌', tableUtil.expandBatch('A 1').join(',') === 'A1', tableUtil.expandBatch('A 1').join(','));
t('批量解析「A 12」合并为 A12', tableUtil.expandBatch('A 12').join(',') === 'A12', tableUtil.expandBatch('A 12').join(','));
t('批量解析「桌 A1」去掉桌字前缀', tableUtil.expandBatch('桌 A1').join(',') === 'A1', tableUtil.expandBatch('桌 A1').join(','));
t('批量解析 A1-A3 展开区间', tableUtil.expandBatch('A1-A3').join(',') === 'A1,A2,A3', tableUtil.expandBatch('A1-A3').join(','));
t('批量解析「A1 - A3」（带空格区间）', tableUtil.expandBatch('A1 - A3').join(',') === 'A1,A2,A3', tableUtil.expandBatch('A1 - A3').join(','));
t('批量解析逗号/顿号混排去重', tableUtil.expandBatch('A1，A2、A1').join(',') === 'A1,A2', tableUtil.expandBatch('A1，A2、A1').join(','));
t('批量解析 1-20 展开 20 个', tableUtil.expandBatch('1-20').length === 20);
t('批量解析最多 50 个', tableUtil.expandBatch('1-999').length === 50, String(tableUtil.expandBatch('1-999').length));
tableUtil.save('a12', 'scan');
t('桌号当天有效并记住来源', tableUtil.current() === 'A12' && tableUtil.source() === 'scan');
tableUtil.clear();
t('清空桌号', tableUtil.current() === '' && tableUtil.source() === '');
const oTable = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', tableNo: '桌 b3', usePoints: false, deduct: 0, total: 19 });
t('堂食订单带桌号（下单返回）', oTable.ok && oTable.tableNo === '桌 b3', JSON.stringify(oTable));
const oTableDetail = mh('order.detail', { no: oTable.no }).order;
t('商家列表/详情能读到订单桌号', oTableDetail.tableNo === '桌 b3' && mh('order.merchantList').orders.some(o => o.no === oTable.no && o.tableNo === '桌 b3'));
const oDelivery = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '外送', tableNo: 'A1', address: '测试地址', deduct: 0, total: 19 });
t('外送订单丢弃桌号', oDelivery.ok && mh('order.detail', { no: oDelivery.no }).order.tableNo === '');

/* 设置密码：营销 / 会员 / 退单退款 保存前二次确认（防误操作） */
t('营销规则保存不带设置密码 → 拒绝', (() => {
  const r = mock.handle('settings.save', { rules: { mon: 9 } });
  return r.ok === false && /设置密码/.test(r.msg) && mock.db().rules.mon === 3; // 值也没被改掉
})());
t('套餐保存不带设置密码 → 拒绝', (() => {
  const r = mock.handle('menu.saveDish', { kind: 'packs', item: { name: '没密码不该建成的套餐', price: 1 } });
  return r.ok === false && /设置密码/.test(r.msg) && !mock.db().packs.some(p => p.name === '没密码不该建成的套餐');
})());
t('套餐排序 / 会员积分调整 不带密码 → 拒绝', (() => {
  const a = mock.handle('menu.sortPacks', { order: [] });
  const b = mock.handle('admin.adjustPoints', { phone: '138****6621', delta: 100 });
  return a.ok === false && b.ok === false && /设置密码/.test(a.msg) && /设置密码/.test(b.msg);
})());
t('设置密码错误被拒', (() => {
  const r = mock.handle('merchant.verifyPwd', { pwd: '000000' });
  return r.ok === false && /密码错误/.test(r.msg);
})());
t('设置密码正确 → 返回 5 分钟短期凭证', (() => {
  const r = mock.handle('merchant.verifyPwd', { pwd: '888888' });
  return r.ok === true && !!r.token && r.exp > Date.now() && r.ttl === 5 * 60 * 1000;
})());
t('带凭证后可保存，且不用重复输密码', (() => {
  const r = mock.handle('settings.save', { rules: { mon: 3 }, pwdToken: PWD_TOKEN });
  const r2 = mock.handle('menu.saveDish', { kind: 'packs', item: { id: 'p2', name: '单人尝鲜套餐', price: 18.8 }, pwdToken: PWD_TOKEN });
  return r.ok === true && r2.ok === true && mock.db().rules.mon === 3;
})());
t('凭证过期后失效（改 exp 为过去时间）', (() => {
  const old = Date.now() - 1000;
  const r = mock.handle('settings.save', { rules: { mon: 3 }, pwdToken: old + '.demo-sig' });
  return r.ok === false && /设置密码/.test(r.msg);
})());
t('凭证伪造（签名不对）被拒', (() => {
  const r = mock.handle('settings.save', { rules: { mon: 3 }, pwdToken: (Date.now() + 60000) + '.fake' });
  return r.ok === false && /设置密码/.test(r.msg);
})());
t('门店基础信息（营业开关）不需要密码', (() => {
  const r = mock.handle('settings.save', { store: { open: false } });
  mock.handle('settings.save', { store: { open: true } }); // 还原
  return r.ok === true;
})());
t('店长退单退款需要设置密码', (() => {
  const r = mock.handle('order.refund', { no: 'A036', byShop: true });
  return r.ok === false && /设置密码/.test(r.msg);
})());
t('顾客自助退款不需要店长密码', (() => {
  // 不带 byShop：走顾客自助退分支，即使单号不存在也只会报「订单不存在」，绝不会要店长密码
  const r = mock.handle('order.refund', { no: 'A036' });
  return !/设置密码/.test(r.msg || '');
})());
t('店员拿不到设置密码凭证（verifyPwd 仅店长）', (() => {
  wx.setStorageSync('merchantRole', 'staff');
  const r = mock.handle('merchant.verifyPwd', { pwd: '888888' });
  wx.removeStorageSync('merchantRole');
  return r.ok === false && /仅店长/.test(r.msg);
})());

/* 角色工具：导航过滤与页面准入（真正鉴权在云端） */
const role = require(path.join(ROOT, 'miniprogram/utils/role.js'));
role.set('staff');
t('角色工具：店员只能进订单/菜品/配菜柜三个页面',
  role.isOwner() === false && role.canVisit('/pages/merchant/orders') && role.canVisit('/pages/merchant/dishes')
  && role.canVisit('/pages/merchant/cabinet') && !role.canVisit('/pages/merchant/settings')
  && !role.canVisit('/pages/merchant/home') && !role.canVisit('/pages/merchant/tables'), role.homeUrl());
t('角色工具：店员登录后落到订单页（没有工作台权限）', role.homeUrl() === '/pages/merchant/orders');
role.set('owner');
t('角色工具：店长可进所有后台页面且落在工作台',
  role.isOwner() === true && role.canVisit('/pages/merchant/settings') && role.canVisit('/pages/merchant/home')
  && role.homeUrl() === '/pages/merchant/home' && role.label() === '店长');
role.clear();

/* 两级权限：店长全能 / 店员只有订单、菜品、配菜柜（演示层同口径） */
wx.setStorageSync('merchantRole', 'staff');
t('店员：读订单列表 / 改菜品 / 改配菜柜放行', (() => {
  const list = mh('order.merchantList', {});
  const guodi = mh('menu.get').guodi[0];
  const save = mh('menu.saveDish', { kind: 'guodi', item: Object.assign({}, guodi, { price: guodi.price }) });
  const zone = mh('menu.get').zones[1];
  const zsave = mh('menu.saveZone', { zone: Object.assign({}, zone) });
  return !!list && save.ok === true && zsave.ok === true;
})());
t('店员：设置 / 营销套餐 / 会员 / 统计 / 桌码全部被拒', (() => {
  const a = mh('settings.save', { store: {}, rules: mock.db().rules });
  const b = mh('menu.sortPacks', { order: [] });
  const c = mh('admin.stats', {});
  const d0 = mh('admin.members', {});
  const e = mh('table.save', { numbers: ['Z9'] });
  const f = mh('menu.saveDish', { kind: 'packs', item: { name: 'X', price: 1 } });
  return [a, b, c, d0, e, f].every(r => r && r.ok === false && /仅店长/.test(r.msg));
})(), JSON.stringify(mh('admin.stats', {})));
t('店员：退款入口关闭（order.refund 被拒）', (() => {
  const r = mh('order.refund', { no: 'A036' });
  return r.ok === false && /仅店长/.test(r.msg);
})());
t('店长：全部接口放行', (() => {
  wx.setStorageSync('merchantRole', 'owner');
  const a = mh('settings.save', { store: {}, rules: mock.db().rules });
  const b = mh('admin.stats', {});
  const c = mh('merchant.check', {});
  wx.removeStorageSync('merchantRole');
  return a.ok === true && !!b.today && c.role === 'owner' && c.roleName === '店长';
})());
t('未记录角色（老版本升级）默认按店长，避免把店主锁在门外', (() => {
  const r = mh('merchant.check', {});
  return r.role === 'owner';
})());
/* 打包盒：自提/外送按盒收，堂食不收（锅底 1 大盒 + 米饭 1 小盒，单价商家可配） */
t('打包盒计数：锅底 1 大盒、含主食 2 份米饭 → 2 个米饭盒', (() => {
  const b = util.packBoxesOf([{ cat: '锅底', name: '香辣啵啵鱼', spec: '含主食·2 份米饭', qty: 1 }], []);
  return b.pot === 1 && b.rice === 2;
})());
t('米饭份数解析：1份米饭+2个馒头→1；4个馒头→0；纯文字米饭→1；单点米饭按份数', (() => {
  const one = util.ricePortionsOf([{ cat: '锅底', spec: '含主食·1 份米饭 + 2 个馒头', qty: 1 }]);
  const none = util.ricePortionsOf([{ cat: '锅底', spec: '含主食·4 个馒头', qty: 1 }]);
  const plain = util.ricePortionsOf([{ cat: '锅底', spec: '含主食·米饭', qty: 1 }]);
  const extra = util.ricePortionsOf([{ cat: '主食', name: '米饭', qty: 3 }]);
  return one === 1 && none === 0 && plain === 1 && extra === 3;
})());
t('套餐按 calc.pot 算大盒（双锅套餐 = 2 个，套餐自带米饭不收小盒）', (() => {
  const packs = [{ name: '双锅', calc: { pot: 2 } }, { name: '单锅' }];
  const b = util.packBoxesOf([{ cat: '套餐', name: '双锅', qty: 1, spec: '主食1人份' }, { cat: '套餐', name: '单锅', qty: 1 }], packs);
  return b.pot === 3 && b.rice === 0;
})());
t('打包费：自提/外送按盒算，堂食恒 0，未配置按默认 2/1，填 0 不收', (() => {
  const s = { packBigFee: 2, packRiceFee: 1 };
  const items = [{ cat: '锅底', spec: '含主食·2 份米饭', qty: 1 }];
  return util.packFeeOf(s, '自提', items, []) === 4
    && util.packFeeOf(s, '外送', items, []) === 4
    && util.packFeeOf(s, '堂食', items, []) === 0
    && util.packFeeOf({}, '自提', items, []) === 4
    && util.packFeeOf({ packBigFee: 0, packRiceFee: 0 }, '自提', items, []) === 0;
})());
t('购物车费用说明：外送＝配送费＋打包费，自提只有打包费，堂食为空', (() => {
  const s = { deliveryFee: 3, packBigFee: 2, packRiceFee: 1 };
  const items = [{ cat: '锅底', spec: '含主食·2 份米饭', qty: 1 }];
  return util.feeTipOf(s, '外送', items, []) === '另收配送费 3.00元 · 打包费 4.00元'
    && util.feeTipOf(s, '自提', items, []) === '打包费 4.00元'
    && util.feeTipOf({ deliveryFee: 0, packBigFee: 0, packRiceFee: 0 }, '外送', items, []) === '外送免配送费 · 免打包费'
    && util.feeTipOf(s, '堂食', items, []) === '';
})());
t('米饭提醒：没选米饭要提醒，套餐自带米饭/锅底选米饭/单点米饭都不提醒', (() => {
  const bun = [{ cat: '锅底', name: '香辣啵啵鱼', spec: '含主食·4 个馒头', qty: 1 }];
  const rice = [{ cat: '锅底', name: '香辣啵啵鱼', spec: '含主食·2 份米饭', qty: 1 }];
  return util.needRiceWarn(bun) === true
    && util.needRiceWarn(bun.concat([{ cat: '主食', name: '米饭', qty: 1 }])) === false
    && util.needRiceWarn(rice) === false
    && util.needRiceWarn(bun.concat([{ cat: '套餐', name: '单人尝鲜套餐', qty: 1 }])) === false
    && util.needRiceWarn([]) === false;
})());
t('演示层：自提单按盒收打包费、堂食订单不带盒费', (() => {
  const pick = mh('order.create', {
    items: [{ cat: '锅底', name: '香辣啵啵鱼', spec: '含主食·2 份米饭', qty: 1 }], type: '自提', contact: '13700001234', total: 23
  });
  const dine = mh('order.create', {
    items: [{ cat: '锅底', name: '香辣啵啵鱼', spec: '含主食·2 份米饭', qty: 1 }], type: '堂食', total: 19
  });
  const pd = mh('order.detail', { no: pick.no }).order;
  const dd = mh('order.detail', { no: dine.no }).order;
  return pd.packFee === 4 && pd.packPot === 1 && pd.packRice === 2 && dd.packFee === 0;
})());
/* 店员管理（演示层同口径：店长专属 + 加人需密码 + 手机号唯一） */
t('演示层：店长可加/停用/删除店员', (() => {
  const add = mh('staff.save', { phone: '13500005555', name: '小李' });
  const list = mh('staff.list', {});
  const row = (list.list || []).find(x => x.phone === '13500005555');
  const off = mh('staff.toggle', { _id: row && row._id, enable: false });
  const on = mh('staff.toggle', { _id: row && row._id, enable: true });
  const rm = mh('staff.remove', { _id: row && row._id });
  return add.ok === true && !!row && row.enable === true && off.ok === true && on.ok === true && rm.ok === true;
})());
t('演示层：加店员不带密码 / 手机号重复或非法被拒', (() => {
  const noPwd = mock.handle('staff.save', { phone: '13500006666' });
  const add = mh('staff.save', { phone: '13500006666' });
  const dup = mh('staff.save', { phone: '13500006666' });
  const bad = mh('staff.save', { phone: '123' });
  const rm = mh('staff.remove', { _id: (mh('staff.list', {}).list.find(x => x.phone === '13500006666') || {})._id });
  return noPwd.ok === false && noPwd.pwdRequired === true && add.ok === true
    && dup.ok === false && /已在店员列表/.test(dup.msg) && bad.ok === false && rm.ok === true;
})());
t('演示层：店员进不去店员管理', (() => {
  wx.setStorageSync('merchantRole', 'staff');
  const r = mh('staff.list', {});
  wx.removeStorageSync('merchantRole');
  return r.ok === false && /仅店长/.test(r.msg);
})());

/* 未处理订单提醒（打开小程序即提醒 / 每 1 分钟两次） */
t('order.pending 只统计已支付的待接单订单', (() => {
  const before = mock.handle('order.pending', {}).pending;
  const o = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
  if (!o || !o.ok) return false;
  const unpaid = mock.handle('order.pending', {}).pending;
  mh('pay.create', { bizType: 'order', no: o.no });
  const paid = mock.handle('order.pending', {}).pending;
  return unpaid === before && paid === before + 1;
})(), JSON.stringify(mock.handle('order.pending', {})));
const notify = require(path.join(ROOT, 'miniprogram/utils/notify.js'));
t('提醒工具：接口返回解析（无权限→-1，0→0，3→3，异常/未部署→-2）',
  notify.pendingOf({ ok: false, msg: '无商家权限' }) === -1
  && notify.pendingOf({ ok: false, msg: '未知 action: order.pending' }) === -2
  && notify.pendingOf({ ok: true, pending: 0 }) === 0
  && notify.pendingOf({ ok: true, pending: 3 }) === 3
  && notify.pendingOf(null) === -2);
t('提醒工具：文字提示带待接单数量', notify.tipOf(2).indexOf('2') > -1 && notify.tipOf(2).indexOf('待接单') > -1, notify.tipOf(2));
t('提醒工具：每 1 分钟提醒一次、每次连播两遍', notify.INTERVAL === 60 * 1000 && notify.SRC === '/audio/new-order.mp3');

/* 主食（米饭）/ 打包盒：下单按后台价重算，前端传的价格不作数 */
t('主食/打包盒计价：米饭2元×2 + 大号盒2元 + 打包盒1元 = 小计26（伪造0元无效）', (() => {
  const r = mh('order.create', {
    items: [
      { cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
      { cat: '主食', name: '米饭', qty: 2, price: 0 },
      { cat: '打包盒', name: '啵啵鱼大号打包盒', qty: 1, price: 0 },
      { cat: '打包盒', name: '打包盒', qty: 1, price: 0 }
    ], type: '堂食', usePoints: false, deduct: 0, total: 26
  });
  if (!r.ok) return false;
  const o = mh('order.detail', { no: r.no }).order;
  const rice = o.items.find(i => i.cat === '主食' && i.name === '米饭');
  const big = o.items.find(i => i.name === '啵啵鱼大号打包盒');
  const box = o.items.find(i => i.name === '打包盒' && i.cat === '打包盒');
  return o.subtotal === 26 && rice.price === 2 && big.price === 2 && box.price === 1;
})(), JSON.stringify(mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 19 })));
t('主食售罄后下单被拒（售罄状态由后台控制）', (() => {
  const ex = mock.db().extras.find(x => x.id === 'x1');
  ex.soldout = true;
  const r = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { cat: '主食', name: '米饭', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 21 });
  ex.soldout = false;
  return r.ok === false && /米饭已售罄/.test(r.msg);
})());
t('后台改米饭价格后按新价计价（2→3）', (() => {
  mh('menu.saveDish', { kind: 'extras', item: { id: 'x1', name: '米饭', cat: '主食', price: 3, unit: '份', status: 'on' } });
  const r = mh('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { cat: '主食', name: '米饭', qty: 1 }], type: '堂食', usePoints: false, deduct: 0, total: 22 });
  const o = mh('order.detail', { no: r.no }).order;
  const ok = o.subtotal === 22 && o.items.find(i => i.name === '米饭').price === 3;
  mh('menu.saveDish', { kind: 'extras', item: { id: 'x1', name: '米饭', cat: '主食', price: 2, unit: '份', status: 'on' } });
  return ok;
})());
t('店员可维护主食/打包盒（与锅底/饮料同属菜品）', (() => {
  wx.setStorageSync('merchantRole', 'staff');
  const r = mh('menu.saveDish', { kind: 'extras', item: { id: 'xt', cat: '打包盒', name: '店员加的盒', price: 1, unit: '个' } });
  const del = mh('menu.deleteDish', { kind: 'extras', id: 'xt' });
  wx.removeStorageSync('merchantRole');
  return r.ok === true && del.ok === true;
})());
/* 一键补种：老库 extras 为空时点一下就写入默认三项（幂等，重复点不重复写） */
t('menu.seedExtras 空表补种 3 项、重复调用不重复写入', (() => {
  const bak = JSON.parse(JSON.stringify(mock.db().extras || []));
  mock.db().extras = [];
  const r1 = mh('menu.seedExtras', {});
  const r2 = mh('menu.seedExtras', {});
  const now = mock.db().extras || [];
  const ok = r1.ok === true && r1.added === 3 && now.length === 3
    && r2.ok === true && r2.added === 0 && r2.existed === 3 && now.length === 3
    && now.some(x => x.name === '米饭' && x.price === 2 && x.unit === '份')
    && now.some(x => x.name === '啵啵鱼大号打包盒' && x.price === 2)
    && now.some(x => x.name === '打包盒' && x.price === 1);
  mock.db().extras = bak; // 还原，避免影响后续用例
  return ok;
})());
t('menu.seedExtras 仅店长可用（店员被拒）', (() => {
  wx.setStorageSync('merchantRole', 'staff');
  const r = mh('menu.seedExtras', {});
  wx.removeStorageSync('merchantRole');
  return r.ok === false && /仅店长/.test(r.msg);
})());

/* ============ Part 2: 页面完整性与 WXML 绑定 ============ */
section('Part2 页面文件完整性与 WXML 绑定一致性');
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/app.json'), 'utf8'));
t('app.json 注册23个页面（含优惠券页/隐私政策页/桌码页/店员管理页）', appJson.pages.length === 23 && appJson.pages.indexOf('pages/merchant/staff') > -1 && appJson.pages.indexOf('pages/coupons/index') > -1 && appJson.pages.indexOf('pages/privacy/index') > -1, String(appJson.pages.length));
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
// 首页是 tab 页：商家后台改完轮播图/套餐，返回首页时不会重新 onLoad，必须靠 onShow 刷新
const homeJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/home/index.js'), 'utf8');
const homeJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/pages/home/index.json'), 'utf8'));
t('首页 onShow 会重新铺菜单（后台改完轮播图/套餐返回即生效）',
  /onShow\(\)[\s\S]{0,300}?refreshMenu\(\)/.test(homeJsSrc) && homeJsSrc.indexOf('applyMenu(menu)') > -1);
t('首页支持下拉刷新（商家自看效果的兜底）',
  homeJson.enablePullDownRefresh === true && /onPullDownRefresh\(\)/.test(homeJsSrc));
t('首页兼容邀请分享链接(?inviter=)与邀请小程序码(scene=i=邀请码)',
  homeJsSrc.indexOf('inviterOf') > -1 && homeJsSrc.indexOf('options.scene') > -1 && /i=\(\[A-Za-z0-9\]\+\)/.test(homeJsSrc));
const inviteJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/invite/index.js'), 'utf8');
const inviteWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/invite/index.wxml'), 'utf8');
t('邀请页支持链接分享（好友/朋友圈）与小程序码保存相册',
  inviteJsSrc.indexOf('onShareAppMessage') > -1 && inviteJsSrc.indexOf('onShareTimeline') > -1
  && inviteJsSrc.indexOf("call('invite.qrcode')") > -1 && inviteJsSrc.indexOf('saveImageToPhotosAlbum') > -1
  && inviteWxmlSrc.indexOf('保存到相册') > -1);
const settingsWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/settings.wxml'), 'utf8');
t('设置页：三类券各自金额/天数 + 邀请奖励（元），已移除积分奖励输入',
  ['nbDineAmt', 'nbPickAmt', 'nbDeliverAmt', 'nbDineDays', 'nbPickDays', 'nbDeliverDays', 'inviteReward']
    .every(k => settingsWxmlSrc.indexOf('data-k="' + k + '"') > -1)
  && settingsWxmlSrc.indexOf('inviterPoints') < 0);
const profileWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/profile/index.wxml'), 'utf8');
t('我的页展示昵称与隐私政策入口', profileWxmlSrc.indexOf('隐私服务政策') > -1 && profileWxmlSrc.indexOf('user.nick') > -1);

// 主食 / 打包盒：点餐页按 extras 动态出分类，菜品页空态可一键补种（老环境漏跑 init 的自救入口）
const menuWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/menu/index.wxml'), 'utf8');
t('点餐页渲染主食/打包盒分类（curExtra 列表 + extraOp 加减）',
  menuWxmlSrc.indexOf('curExtra') > -1 && menuWxmlSrc.indexOf('extraOp') > -1
  && menuJsSrc.indexOf("c === '主食'") > -1);
const dishesWxmlSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/dishes.wxml'), 'utf8');
t('菜品页主食/打包空态带「一键写入」入口（seedExtras）',
  dishesWxmlSrc.indexOf('seedExtras') > -1 && dishesWxmlSrc.indexOf('一键写入') > -1
  && fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/dishes.js'), 'utf8').indexOf("call('menu.seedExtras')") > -1);

// 未处理订单提醒：打开小程序即挂起（不要求停在商家后台），切后台暂停，角色由云端下发
const appJsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/app.js'), 'utf8');
t('未处理订单提醒：启动/回前台挂起、切后台暂停、按云端角色开关',
  appJsSrc.indexOf('notify.boot()') > -1 && appJsSrc.indexOf('notify.resume()') > -1
  && appJsSrc.indexOf('notify.suspend()') > -1 && /notify\.setRole\(role\)/.test(appJsSrc));
t('未处理订单提醒：商家订单页待接单角标 + 我的页商家入口待接单提示',
  fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/orders.wxml'), 'utf8').indexOf('tab-badge') > -1
  && fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/orders.wxss'), 'utf8').indexOf('.tab-badge') > -1
  && profileWxmlSrc.indexOf('mi-pending') > -1);

// 设置密码弹窗：营销/会员/退款/设置四个敏感页要注册并挂载组件，且调用 pwd.confirm
const pwdMissing = ['js', 'json', 'wxml', 'wxss'].filter(ext => !fs.existsSync(path.join(ROOT, 'miniprogram/components/pwd-dialog/index.' + ext)));
t('设置密码弹窗组件四件套齐全', pwdMissing.length === 0, pwdMissing.join(','));
['mkt', 'members', 'orders', 'settings'].forEach(n => {
  const jsn = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/' + n + '.json'), 'utf8'));
  const wxSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/' + n + '.wxml'), 'utf8');
  const jsSrc = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/merchant/' + n + '.js'), 'utf8');
  t(n + ' 页：注册并挂载 pwd-dialog，保存前调用 pwd.confirm',
    !!(jsn.usingComponents && jsn.usingComponents['pwd-dialog'] === '/components/pwd-dialog/index')
    && wxSrc.indexOf('pwd-dialog') > -1 && jsSrc.indexOf('pwd.confirm') > -1);
});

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
    return Object.keys(cond).every(k => {
      const v = cond[k];
      if (v && typeof v === 'object' && v.__op === 'in') return v.arr.indexOf(doc[k]) > -1;
      return doc[k] === v;
    });
  }
  function collection(name) {
    if (!cols[name]) cols[name] = [];
    const docs = cols[name];
    const c = {
      doc(id) {
        return {
          async get() { const d = docs.find(x => x._id === id); if (!d) throw new Error('document.get: not exist'); return { data: d }; },
          async update({ data }) { const d = docs.find(x => x._id === id); if (d) applyUpdate(d, data); return { stats: { updated: d ? 1 : 0 } }; },
          async set({ data }) {
            const i = docs.findIndex(x => x._id === id);
            const doc = Object.assign({}, data, { _id: id });
            if (i >= 0) docs[i] = doc; else docs.push(doc);
            return { stats: { updated: 1 } };
          },
          async remove() { const i = docs.findIndex(x => x._id === id); if (i >= 0) docs.splice(i, 1); return { stats: { removed: i >= 0 ? 1 : 0 } }; }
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
          async update({ data }) {
            const hit = docs.filter(d => matches(d, cond));
            hit.forEach(d => applyUpdate(d, data));
            return { stats: { updated: hit.length } };
          },
          async remove() {
            const hit = docs.filter(d => matches(d, cond));
            for (const d of hit) docs.splice(docs.indexOf(d), 1);
            return { stats: { removed: hit.length } };
          },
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
    command: { inc: n => ({ __op: 'inc', n }), in: arr => ({ __op: 'in', arr }) },
    collection,
    // 与 wx-server-sdk 一致：创建集合，已存在则报错（init 幂等逻辑依赖该行为）
    async createCollection(name) {
      if (cols[name]) throw new Error('database collection already exists');
      cols[name] = [];
      return { errMsg: 'collection.create:ok' };
    }
  };
  let CURRENT_OPENID = 'openid-U1';
  const payCalls = [];
  const fakeCloud = {
    init() {}, DYNAMIC_CURRENT_ENV: 'D',
    getWXContext: () => ({ OPENID: CURRENT_OPENID }),
    database: () => dbInst,
    // 云支付桩：返回微信下单成功结构，供真实支付链路测试
    // 云调用桩：小程序码生成 / 云存储（invite.qrcode 测试用）
    openapi: {
      wxacode: {
        async getUnlimited(p) { return { buffer: Buffer.from('PNG'), scene: p.scene, page: p.page }; }
      }
    },
    async uploadFile(p) { return { fileID: 'cloud://invite.png', cloudPath: p.cloudPath }; },
    async downloadFile() { return { fileContent: Buffer.from('PNG') }; },
    cloudPay: {
      async unifiedOrder(p) {
        payCalls.push(p);
        return {
          returnCode: 'SUCCESS', resultCode: 'SUCCESS',
          payment: { timeStamp: '1', nonceStr: p.nonceStr, package: 'prepay_id=wx_test', signType: 'MD5', paySign: 'sig' }
        };
      },
      async queryOrder() { return { returnCode: 'SUCCESS', resultCode: 'SUCCESS', tradeState: 'SUCCESS', transactionId: '420000Q' }; },
      async closeOrder() { return { returnCode: 'SUCCESS', resultCode: 'SUCCESS' }; },
      async refund() { return { returnCode: 'SUCCESS', resultCode: 'SUCCESS' }; }
    }
  };
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === 'wx-server-sdk') return fakeCloud;
    return origLoad.apply(this, arguments);
  };
  const cloudApi = require(path.join(ROOT, 'cloudfunctions/api/index.js'));
  Module._load = origLoad;

  // 测试不依赖 pay.js 里的真实开关：前面全程用「模拟支付」，到真实支付用例再手动打开
  require(path.join(ROOT, 'cloudfunctions/api/pay.js')).PAY.ENABLED = false;

  const call = (action, data) => cloudApi.main({ action, data: Object.assign({ adminToken: 'LAXN_ADMIN_198973' }, data || {}) });
  // 管理员 openid 白名单（模拟云函数环境变量 superman）
  process.env.superman = 'openid-U1,openid-boss';

  (async () => {
    // 初始化种子（init 自动建集合 + 幂等写种子）
    const r0 = await call('init');
    // staffs 可能已被前序调用的名单加载自动建好，两种都算对
t('云函数 init 建集合+写种子', r0.ok === true && (r0.created.length + r0.existed.length) === 18 && r0.existed.indexOf('staffs') > -1 && r0.seeded.guodi === '9 条' && r0.seeded.extras === '3 条', JSON.stringify(r0));
    const r0b = await call('init');
    t('init 重复执行幂等(集合已存在/种子跳过)', r0b.ok === true && r0b.created.length === 0 && r0b.existed.length === 18 && r0b.existed.indexOf('staffs') > -1 && Object.keys(r0b.seeded).length === 0, JSON.stringify(r0b));
    const m = await call('menu.get');
    t('menu.get 返回9锅底4分区', m.ok && m.guodi.length === 9 && m.zones.length === 4);
    t('menu.get 返回门店与规则', m.store && m.rules && m.store.minOrder === 20);

    // 用户（openID 唯一标识：未登录 user.get 也自动建号）
    const autoU = await call('user.get');
    t('未登录 user.get 自动建号(openID)', autoU.ok && autoU.user && autoU.user.openid === 'openid-U1');
    t('自动建号含新人券三张（堂食/自取/外送各一张）', (() => { const nbs = (autoU.user.couponList || []).filter(c => c.wd === 0); return nbs.length === 3 && ['堂食','自提','外送'].every(sc => nbs.filter(c => c.scope === sc).length === 1); })());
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
    t('首次授权手机号后新人券不重复发（仍为 3 张）', lg2.user.phone === '13800006621' && lg2.user.coupons === 3);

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
    // 价格兜底：查不到的菜品不能以 0 元成交
    const fake = await call('order.create', { items: [{ cat: '锅底', name: '不存在的锅底', qty: 1 }], type: '堂食' });
    t('伪造/查不到的菜品被拒（防 0 元单）', fake.ok === false && /价格异常/.test(fake.msg), JSON.stringify(fake));

    // 正常下单 + 服务端重新计价（下单只建「待支付」单，不动积分/券/邀请）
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
    t('新单为待支付状态', o1d.order.status === '待支付' && o1d.order.paid === false, o1d.order.status);
    t('未支付不预扣积分(下单不再结算)', (await call('user.get')).user.points === 0, 'points=' + (await call('user.get')).user.points);
    t('未支付订单不进入商家视图', (await call('order.merchantList')).orders.every(o => o.paid === true));
    t('用户订单列表含待支付单', (await call('order.list')).orders.length === 2);

    /* ---- 桌号：堂食扫码点餐的服务端口径 ---- */
    const dineTable = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', tableNo: '桌 a 12 ' });
    t('堂食订单桌号规范化（桌 a 12 → A12）', dineTable.ok && dineTable.tableNo === 'A12', JSON.stringify(dineTable));
    const dineTableDoc = (await call('order.detail', { no: dineTable.no })).order;
    t('桌号落库并随订单详情返回', dineTableDoc.tableNo === 'A12');
    const merchantList = await call('order.merchantList');
    const takeoutTable = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '自提', contact: '13600001111', tableNo: 'A1' });
    t('自提单不记录桌号', takeoutTable.ok && takeoutTable.tableNo === '');
    const tSave = await call('table.save', { numbers: ['A1', 'a1', '桌A2', 'B1', 'B2', 'B3'] });
    t('桌码批量保存并去重（A1/a1 同一桌）', tSave.ok && tSave.added.join(',') === 'A1,A2,B1,B2,B3', JSON.stringify(tSave));
    const tList = await call('table.list');
    t('桌码列表按序返回', tList.ok && tList.tables.length === 5 && tList.tables[0].no === 'A1', JSON.stringify(tList.tables.map(x => x.no)));
    const tCn = await call('table.save', { numbers: ['大厅1'] });
    t('中文桌号录入时被拒（小程序码 scene 不支持中文）', tCn.ok === false && /字母\/数字/.test(tCn.msg), JSON.stringify(tCn));
    const tDel = await call('table.remove', { no: 'b3' });
    t('删除桌号', tDel.ok && (await call('table.list')).tables.length === 4);
    CURRENT_OPENID = 'openid-hacker';
    const tHack = await call('table.list');
    const tHack2 = await call('table.qrcode', { no: 'A1' });
    CURRENT_OPENID = 'openid-U1';
    t('桌码接口需商家权限', tHack.ok === false && tHack2.ok === false && /无商家权限/.test(tHack.msg));

    // 余额不足拦截（此时余额 0）
    const noBal = await call('pay.create', { bizType: 'order', no: o1.no, useBalance: 47 });
    t('余额不足拒绝支付(云端)', noBal.ok === false && /余额不足/.test(noBal.msg), JSON.stringify(noBal));
    t('余额不足时订单仍未被标记支付', (await call('order.detail', { no: o1.no })).order.paid === false);

    // 充值（模拟支付模式直接到账）
    const rc = await call('user.recharge', { pay: 200 });
    t('充200送15入余额', rc.ok && rc.gift === 15 && rc.user.balance === 215, 'balance=' + rc.user.balance);
    t('充值记录可查', (await call('user.rechargeLogs')).logs.length === 1);

    // 支付：微信（模拟模式直接结算）
    const pay1 = await call('pay.create', { bizType: 'order', no: o1.no });
    t('pay.create 生成支付单并结算', pay1.ok === true && pay1.settled === true && pay1.amount === 47 && !!pay1.payNo, JSON.stringify(pay1));
    const o1paid = (await call('order.detail', { no: o1.no })).order;
    t('支付后订单转待接单并记录支付方式', o1paid.paid === true && o1paid.status === '待接单' && o1paid.payType === '微信支付',
      JSON.stringify({ s: o1paid.status, p: o1paid.payType }));
    t('支付后累积分 47', (await call('user.get')).user.points === 47, 'points=' + (await call('user.get')).user.points);
    t('支付单状态可查(pay.query)', (await call('pay.query', { payNo: pay1.payNo })).status === '已支付');
    t('已支付订单不可重复支付', (await call('pay.create', { bizType: 'order', no: o1.no })).ok === false);

    // 会员 + 积分抵扣（会员价 25-3=22，积分 47→2.35，实付 19.65）
    await call('user.buyMember');
    t('模拟模式可直接开通会员', (await call('user.get')).user.member === true);
    const o2 = await call('order.create', {
      items: [
        { key: 'k4', cat: '锅底', name: '霸王辣啵啵鱼', qty: 1 },
        { key: 'k5', cat: '配菜柜', name: '小白菜', zone: 2, qty: 1 }
      ], type: '堂食', usePoints: true
    });
    t('会员88折+积分抵扣：25-3-2.35=19.65', o2.ok && o2.total === 19.65, 'total=' + o2.total);
    const pay2 = await call('pay.create', { bizType: 'order', no: o2.no, useBalance: 100 });
    t('余额支付：全额抵扣不调起微信', pay2.ok && pay2.settled === true && pay2.amount === 0, JSON.stringify(pay2));
    const o2paid = (await call('order.detail', { no: o2.no })).order;
    t('余额支付 payType=余额支付', o2paid.payType === '余额支付', o2paid.payType);
    t('积分抵扣与累加正确(47-47+20=20)', (await call('user.get')).user.points === 20, 'points=' + (await call('user.get')).user.points);
    t('余额扣减 19.65 并记流水', (await call('user.balanceLogs')).logs.some(l => l.delta === -19.65 && /订单支付/.test(l.reason)));

    // 会员仅买套餐：套餐为活动价，不参与会员优惠
    const oPack = await call('order.create', {
      items: [{ key: 'kp', cat: '套餐', name: '闺蜜双人餐', qty: 1 }], type: '堂食'
    });
    const oPackD = await call('order.detail', { no: oPack.no });
    t('会员仅买套餐不享88折', oPack.ok && oPackD.order.memberOff === 0 && oPack.total === 42, 'off=' + (oPackD.order || {}).memberOff + ' total=' + oPack.total);
    await call('pay.create', { bizType: 'order', no: oPack.no });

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
    const oU3 = await call('order.create', { items: [{ key: 'k6', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { key: 'k7', cat: '配菜柜', name: '虾饺', zone: 3, qty: 1 }], type: '自提', contact: '13700003333' });
    t('U3 未支付前邀请奖励不发放', (await call('invite.info')).count === 0);
    await call('pay.create', { bizType: 'order', no: oU3.no }); // U3 支付首单（锅底19+配菜3+大盒2=24）
    CURRENT_OPENID = 'openid-U1';
    const uAfterPayInvite = (await call('user.get')).user;
    // U1：会员单积分20 + 套餐42 + 下线消费返24（U3 自提单含 2 元大打包盒）；首单奖励要等「已完成」
    const balBeforeInvite = uAfterPayInvite.balance;
    t('好友支付首单不立即发奖励（仅下线返24积分，余额不变）', uAfterPayInvite.points === 20 + 42 + 24 && uAfterPayInvite.invited === 0,
      'points=' + uAfterPayInvite.points + ' balance=' + uAfterPayInvite.balance + ' invited=' + uAfterPayInvite.invited);
    t('支付后邀请记录仍为「待首单」', (await call('invite.info')).count === 0);
    // 商家把新人首单标记为已完成 → 5 元奖励到账（100 积分奖励已取消）
    await call('order.updateStatus', { no: oU3.no, status: '已完成' });
    const uAfterInvite = (await call('user.get')).user;
    t('好友首单完成后 U1 得 5 元余额，不再加 100 积分', Math.abs(uAfterInvite.balance - (balBeforeInvite + 5)) < 0.001 && uAfterInvite.points === 20 + 42 + 24 && uAfterInvite.invited === 1,
      'balance=' + balBeforeInvite + '->' + uAfterInvite.balance + ' points=' + uAfterInvite.points + ' invited=' + uAfterInvite.invited);
    const u1Logs = (await call('user.pointsLog')).logs;
    t('积分流水含「下线消费返积分」，且没有邀请积分奖励', u1Logs.some(l => l.reason.indexOf('下线消费返积分') > -1)
      && !u1Logs.some(l => l.reason.indexOf('邀请好友完成首单') > -1), JSON.stringify(u1Logs.slice(0, 3)));
    const u1BalLogs = (await call('user.balanceLogs')).logs;
    t('余额流水含邀请奖励 5 元', u1BalLogs.some(l => l.reason.indexOf('邀请好友首单完成') > -1 && l.delta === 5), JSON.stringify(u1BalLogs.slice(0, 2)));
    // 重复点「已完成」：invites 状态已发放，不能重复到账
    await call('order.updateStatus', { no: oU3.no, status: '已完成' });
    t('重复标记已完成不重复发奖励', Math.abs((await call('user.get')).user.balance - (balBeforeInvite + 5)) < 0.001);
    const ii = await call('invite.info');
    t('invite.info 统计已发放1人', ii.count === 1 && ii.records[0].name, JSON.stringify(ii));
    // 首单退款：已发的 5 元邀请奖励要扣回，防止「完成 → 拿奖励 → 退款」套利
    const rfInv = await call('order.refund', { no: oU3.no });
    const uAfterRf = (await call('user.get')).user;
    t('首单退款撤销邀请奖励（余额扣回、邀请人数回退）',
      rfInv.ok === true && Math.abs(uAfterRf.balance - balBeforeInvite) < 0.001 && uAfterRf.invited === 0,
      JSON.stringify({ ok: rfInv.ok, balance: uAfterRf.balance, invited: uAfterRf.invited }));
    const iiRf = await call('invite.info');
    t('退款后邀请记录置「已撤销」且不再计入已发放',
      iiRf.count === 0 && iiRf.records[0].status === '已撤销', JSON.stringify(iiRf));

    // 未支付超时自动关单（人为把 expiredAt 拨到过去）
    const oExp = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    await call('order.cancel', { no: oExp.no });
    t('取消订单：状态置为已取消', (await call('order.detail', { no: oExp.no })).order.status === '已取消');
    t('已取消订单不可再支付', (await call('pay.create', { bizType: 'order', no: oExp.no })).ok === false);

    // 商家端
    const ml = await call('order.merchantList', { status: '待接单' });
    t('商家订单列表按状态筛选(仅已支付)', ml.ok && ml.orders.length >= 2 && ml.orders.every(o => o.paid === true), 'n=' + ml.orders.length);
    await call('order.updateStatus', { no: o1.no, status: '已完成' });
    t('商家改单状态生效', (await call('order.detail', { no: o1.no })).order.status === '已完成');
    const st = await call('admin.stats');
    t('经营统计营业额含今日订单', st.ok && st.today.orders >= 2, JSON.stringify(st.today));
    const mem = await call('admin.members');
    t('会员列表返回3人', mem.ok && mem.members.length === 3, String(mem.members.length));
    await call('admin.adjustPoints', { phone: '13800006621', delta: 50 });
    const uAdj = (await call('user.get')).user;
    t('商家手动调积分+50生效', uAdj.points === 86 + 50, 'points=' + uAdj.points);

    // ===== 真实微信支付链路（临时打开 ENABLED，cloudPay 用桩）=====
    const payCfg = require(path.join(ROOT, 'cloudfunctions/api/pay.js')).PAY;
    payCfg.ENABLED = true; payCfg.MCH_ID = '1900000109'; payCfg.ENV_ID = 'test-env';
    const o3 = await call('order.create', { items: [{ key: 'k9', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    const p3 = await call('pay.create', { bizType: 'order', no: o3.no });
    t('真实支付返回 wx.requestPayment 参数', p3.ok === true && !!p3.payment && p3.amount === 16.72, JSON.stringify(p3 && p3.amount));
    t('发起支付后订单仍未支付（等回调）', (await call('order.detail', { no: o3.no })).order.paid === false);
    t('unifiedOrder 带上必填 nonceStr/tradeType 且金额转分', (() => {
      const last = payCalls[payCalls.length - 1];
      return !!last && !!last.nonceStr && last.tradeType === 'JSAPI' && last.totalFee === Math.round(p3.amount * 100);
    })(), JSON.stringify(payCalls[payCalls.length - 1]));

    // 微信支付回调：event 顶层字段、无 action
    const cb = await cloudApi.main({ returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: p3.outTradeNo, totalFee: Math.round(p3.amount * 100), transactionId: '420000TEST' });
    t('支付回调返回 errcode:0', cb.errcode === 0);
    const o3paid = (await call('order.detail', { no: o3.no })).order;
    t('回调后订单标记已支付并转待接单', o3paid.paid === true && o3paid.status === '待接单', JSON.stringify({ p: o3paid.paid, s: o3paid.status }));
    const ptAfter = (await call('user.get')).user.points;
    t('回调后累积分 136+17=153', ptAfter === 136 + Math.round(p3.amount), 'points=' + ptAfter);

    // 重复回调：幂等，不重复发积分
    const cb2 = await cloudApi.main({ returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: p3.outTradeNo, totalFee: Math.round(p3.amount * 100) });
    t('重复回调幂等（积分不重复发放）', cb2.errcode === 0 && (await call('user.get')).user.points === ptAfter, 'points=' + (await call('user.get')).user.points);

    // 金额被篡改：不予认账
    const o4 = await call('order.create', { items: [{ key: 'kA', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    const p4 = await call('pay.create', { bizType: 'order', no: o4.no });
    await cloudApi.main({ returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: p4.outTradeNo, totalFee: 1 });
    t('回调金额与订单不符不认账', (await call('order.detail', { no: o4.no })).order.paid === false);
    t('金额异常支付单被标记', (await call('pay.query', { payNo: p4.payNo })).status === '金额异常');

    // 会员费支付
    const expBefore2 = (await call('user.get')).user.memberExp;
    const pm = await call('pay.create', { bizType: 'member' });
    t('会员开通需真实支付（金额=规则会员费8元）', pm.ok === true && !!pm.payment && pm.amount === 8, JSON.stringify(pm && pm.amount));
    await cloudApi.main({ returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: pm.outTradeNo, totalFee: 800 });
    const uMem = (await call('user.get')).user;
    t('会员支付回调后续期30天', uMem.member === true && uMem.memberExp > expBefore2, expBefore2 + '->' + uMem.memberExp);

    // 充值支付
    const balBefore2 = (await call('user.get')).user.balance;
    const prc = await call('pay.create', { bizType: 'recharge', pay: 100 });
    t('充值需真实支付', prc.ok === true && !!prc.payment && prc.amount === 100);
    await cloudApi.main({ returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: prc.outTradeNo, totalFee: 10000 });
    const balAfter2 = (await call('user.get')).user.balance;
    t('充值回调后到账100+6=106', Math.abs(balAfter2 - (balBefore2 + 106)) < 0.001, balBefore2 + '->' + balAfter2);
    t('正式环境禁止免支付直接充值', (await call('user.recharge', { pay: 100 })).ok === false);
    t('正式环境禁止免支付直接开会员', (await call('user.buyMember')).ok === false);
    payCfg.ENABLED = false;

    // 余额+微信组合支付（放最后，避免影响前面的积分断言）
    const balM = (await call('user.get')).user.balance;
    const oMix = await call('order.create', { items: [{ key: 'kB', cat: '锅底', name: '酱香啵啵鱼', qty: 1 }], type: '堂食' });
    const payMix = await call('pay.create', { bizType: 'order', no: oMix.no, useBalance: 10 });
    t('余额+微信：余额抵10、差额走微信', payMix.ok === true && payMix.settled === true && Math.abs(payMix.amount - (oMix.total - 10)) < 0.001, JSON.stringify(payMix));
    t('组合支付 payType=余额+微信支付', (await call('order.detail', { no: oMix.no })).order.payType === '余额+微信支付');
    t('组合支付只扣余额10', Math.abs((await call('user.get')).user.balance - (balM - 10)) < 0.001, balM + '->' + (await call('user.get')).user.balance);

    // 退款：余额原路退回 + 积分回滚 + 幂等
    const uR0 = (await call('user.get')).user;
    const oR = await call('order.create', { items: [{ key: 'kR', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    const payR = await call('pay.create', { bizType: 'order', no: oR.no, useBalance: oR.total });
    t('余额支付下单即结算', payR.ok === true && payR.settled === true, JSON.stringify(payR));
    const balR1 = (await call('user.get')).user.balance;
    t('余额支付已扣款', Math.abs(balR1 - (uR0.balance - oR.total)) < 0.001, uR0.balance + '->' + balR1);
    const rf1 = await call('order.refund', { no: oR.no });
    const uR1 = (await call('user.get')).user;
    t('退款成功且余额原额退回', rf1.ok === true && Math.abs(uR1.balance - uR0.balance) < 0.001, JSON.stringify({ before: uR0.balance, after: uR1.balance, refund: rf1.refundAmount }));
    t('退款后积分回滚', uR1.points === uR0.points, uR0.points + '->' + uR1.points);
    const oRref = (await call('order.detail', { no: oR.no })).order;
    t('退款后订单状态为已退款', oRref.status === '已退款' && oRref.refundAmount > 0, JSON.stringify({ s: oRref.status, a: oRref.refundAmount }));
    t('退款幂等：重复退款不再加钱', (await call('order.refund', { no: oR.no })).ok === true && Math.abs((await call('user.get')).user.balance - uR0.balance) < 0.001);
    t('退款后支付流水标记已退款', (await call('pay.query', { payNo: payR.payNo })).status === '已退款');
    t('未支付订单不能退款', (await call('order.refund', { no: (await call('order.create', { items: [{ key: 'kRn', cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' })).no })).ok === false);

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

    /* ---- 主食（米饭）/ 打包盒：云端按后台价重算，售罄拦截 ---- */
    const ex0 = (await call('menu.get')).extras;
    const rice0 = ex0.find(x => x.name === '米饭');
    const big0 = ex0.find(x => x.name === '啵啵鱼大号打包盒');
    const box0 = ex0.find(x => x.name === '打包盒');
    t('云端 menu.get 返回米饭/大号打包盒/打包盒（2/2/1 元，单位 份/个）',
      ex0.length === 3 && rice0.price === 2 && rice0.unit === '份'
      && big0.price === 2 && big0.unit === '个' && box0.price === 1 && box0.unit === '个',
      JSON.stringify(ex0.map(x => x.name + x.price + x.unit)));
    const oEx = await call('order.create', {
      items: [
        { cat: '锅底', name: '香辣啵啵鱼', qty: 1 },
        { cat: '主食', name: '米饭', qty: 2, price: 0 },
        { cat: '打包盒', name: '啵啵鱼大号打包盒', qty: 1, price: 0 },
        { cat: '打包盒', name: '打包盒', qty: 1, price: 0 }
      ], type: '堂食'
    });
    const dEx = (await call('order.detail', { no: oEx.no })).order;
    const dRice = dEx.items.find(i => i.cat === '主食' && i.name === '米饭');
    const dBig = dEx.items.find(i => i.name === '啵啵鱼大号打包盒');
    const dBox = dEx.items.find(i => i.cat === '打包盒' && i.name === '打包盒');
    t('云端主食/打包盒按后台价计价（19+2×2+2+1=26，伪造 0 元无效）',
      oEx.ok === true && dEx.subtotal === 26 && dRice.price === 2 && dBig.price === 2 && dBox.price === 1,
      JSON.stringify({ sub: dEx.subtotal, rice: dRice && dRice.price, big: dBig && dBig.price, box: dBox && dBox.price }));
    // 后台改价 → 下一单按新价；售罄 → 直接拒绝
    await call('menu.saveDish', { kind: 'extras', item: Object.assign({}, rice0, { price: 3 }) });
    const oRice3 = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { cat: '主食', name: '米饭', qty: 1 }], type: '堂食' });
    t('云端后台改米饭价格（2→3）后按新价结算', (await call('order.detail', { no: oRice3.no })).order.subtotal === 22);
    await call('menu.saveDish', { kind: 'extras', item: Object.assign({}, rice0, { price: 2, soldout: true }) });
    const oRiceSold = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }, { cat: '主食', name: '米饭', qty: 1 }], type: '堂食' });
    await call('menu.saveDish', { kind: 'extras', item: Object.assign({}, rice0, { price: 2, soldout: false }) });
    t('云端主食售罄后下单被拒', oRiceSold.ok === false && /米饭已售罄/.test(oRiceSold.msg), JSON.stringify(oRiceSold));
    // 一键补种：extras 已有 3 条时应全部跳过（幂等），不会写出重复的米饭
    const seedEx = await call('menu.seedExtras', {});
    const exAfter = (await call('menu.get')).extras;
    t('云端 menu.seedExtras 幂等（已有 3 条全跳过，不变 6 条）',
      seedEx.ok === true && seedEx.added === 0 && seedEx.existed === 3 && exAfter.length === 3, JSON.stringify(seedEx));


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

    /* ---- 两级权限：店长（superman）全能 / 店员（staff）只有订单、菜品、配菜柜 ---- */
    process.env.staff = 'openid-clerk';
    CURRENT_OPENID = 'openid-clerk';
    const clerkCheck = await call('merchant.check');
    t('店员身份：merchant.check 返回 role=staff', clerkCheck.isAdmin === true && clerkCheck.role === 'staff' && clerkCheck.roleName === '店员', JSON.stringify(clerkCheck));
    const clerkOrders = await call('order.merchantList');
    t('店员可读商家订单列表', clerkOrders.ok === true && Array.isArray(clerkOrders.orders));
    const clerkPending = await call('order.pending');
    t('店员也能查到未处理订单数（打开小程序即提醒）', clerkPending.ok === true && typeof clerkPending.pending === 'number' && clerkPending.role === 'staff', JSON.stringify(clerkPending));
    const clerkStatus = await call('order.updateStatus', { no: 'A000（无此单，仅验权限）', status: '制作中' });
    t('店员可流转订单状态', clerkStatus.ok === true, JSON.stringify(clerkStatus));
    const clerkDish = await call('menu.saveDish', { kind: 'guodi', item: { id: 'clerk-test', name: '店员测试锅底', price: 1, status: 'off' } });
    const clerkDel = await call('menu.deleteDish', { kind: 'guodi', id: 'clerk-test' });
    t('店员可维护菜品（锅底/饮料）', clerkDish.ok === true && clerkDel.ok === true, JSON.stringify(clerkDish));
    const z0 = (await call('menu.get')).zones[0];
    const clerkZone = await call('menu.saveZone', { zone: Object.assign({}, z0) });
    t('店员可维护配菜柜分区', clerkZone.ok === true, JSON.stringify(clerkZone));
    // 主食 / 打包盒同属菜品，店员可维护
    const clerkExtra = await call('menu.saveDish', { kind: 'extras', item: { cat: '打包盒', name: '店员测试盒', price: 1, unit: '个', status: 'on' } });
    const clerkExtraDoc = (await call('menu.get')).extras.find(x => x.name === '店员测试盒');
    const clerkExtraDel = clerkExtraDoc ? await call('menu.deleteDish', { kind: 'extras', id: clerkExtraDoc._id }) : { ok: false };
    t('店员可维护主食/打包盒', clerkExtra.ok === true && clerkExtraDel.ok === true, JSON.stringify([clerkExtra, clerkExtraDel]));
    const cSetting = await call('settings.save', { store: { open: true }, rules: m.rules });
    const cPacks = await call('menu.saveDish', { kind: 'packs', item: { name: '店员不该建的套餐', price: 1 } });
    const cSort = await call('menu.sortPacks', { order: [] });
    const cStats = await call('admin.stats');
    const cMembers = await call('admin.members');
    const cTable = await call('table.save', { numbers: ['Z9'] });
    const cQr = await call('table.qrcode', { no: 'Z9' });
    const cRefund = await call('order.refund', { no: 'A000' });
    const cDebug = await call('debug.testDish', {});
    t('店员被拒：设置 / 营销套餐 / 排序 / 统计 / 会员 / 桌码 / 退款 / 调试',
      [cSetting, cPacks, cSort, cStats, cMembers, cTable, cQr, cRefund, cDebug].every(r => r && r.ok === false && /仅店长/.test(r.msg)),
      JSON.stringify([cSetting, cPacks, cSort, cStats, cMembers, cTable, cQr, cRefund, cDebug].map(r => r && r.msg)));
    CURRENT_OPENID = 'openid-U1';
    const ownerCheck = await call('merchant.check');
    t('店长身份：role=owner 且能进设置', ownerCheck.role === 'owner' && (await call('admin.stats')).ok === true, JSON.stringify(ownerCheck));
    // 未处理订单计数与「待接单」列表条数必须一致（提醒响 = 列表里真的有单）
    const ownerPending = await call('order.pending');
    const ownerPendingList = await call('order.merchantList', { status: '待接单' });
    t('店长 order.pending 与待接单列表数量一致',
      ownerPending.ok === true && ownerPending.pending === ownerPendingList.orders.length && ownerPending.pending > 0,
      JSON.stringify({ pending: ownerPending.pending, list: ownerPendingList.orders.length }));
    t('未支付订单不计入未处理提醒',
      (await call('order.detail', { no: o4.no })).order.paid === false
      && !ownerPendingList.orders.some(o => o.no === o4.no));
    CURRENT_OPENID = 'openid-outsider';
    const outPending = await call('order.pending');
    CURRENT_OPENID = 'openid-U1';
    t('非商家身份查不到未处理订单数', outPending.ok === false && /商家权限/.test(outPending.msg), JSON.stringify(outPending));
    process.env.staff = '';
    CURRENT_OPENID = 'openid-clerk';
    const exStaff = await call('merchant.check');
    CURRENT_OPENID = 'openid-U1';
    t('移除 staff 名单后原店员立即失效', exStaff.isAdmin === false && exStaff.role === '', JSON.stringify(exStaff));
    process.env.staff = 'openid-clerk';

    /* ---- 名单支持填手机号：老板不必追着店员要 openid ---- */
    CURRENT_OPENID = 'openid-phone-clerk';
    const bpPhone = await call('user.bindPhone', { phone: '13500002222', nick: '手机号店员' });
    t('云端：首次绑定手机号真正落库（新建账号也能写回 _id）', bpPhone.ok === true && bpPhone.user.phone === '13500002222' && !!bpPhone.user._id, JSON.stringify(bpPhone.user && bpPhone.user._id));
    process.env.staff = '13500002222';
    const phoneCheck = await call('merchant.check');
    const phonePending = await call('order.pending');
    CURRENT_OPENID = 'openid-outsider';
    const phoneOutsider = await call('merchant.check');
    CURRENT_OPENID = 'openid-U1';
    t('云端：staff 填手机号也能识别为店员（按当前微信绑定手机号匹配）',
      phoneCheck.isAdmin === true && phoneCheck.role === 'staff' && phonePending.ok === true, JSON.stringify(phoneCheck));
    t('云端：手机号名单不影响无关用户（别人仍是普通顾客）', phoneOutsider.isAdmin === false, JSON.stringify(phoneOutsider));
    process.env.staff = 'openid-clerk';
    CURRENT_OPENID = 'openid-outsider';
    const phoneOff = await call('merchant.check');
    CURRENT_OPENID = 'openid-U1';
    t('云端：手机号名单撤掉后立即失效', phoneOff.isAdmin === false, JSON.stringify(phoneOff));
    // 先配手机号、店员再授权手机号：当次就该拿到身份（不用等 5 分钟缓存）
    process.env.staff = '13500003333';
    CURRENT_OPENID = 'openid-phone-clerk2';
    const bpNow = await call('user.bindPhone', { phone: '13500003333', nick: '后绑定店员' });
    CURRENT_OPENID = 'openid-U1';
    t('云端：名单填手机号时，授权手机号当次即识别为店员', bpNow.role === 'staff' && bpNow.isAdmin === true, JSON.stringify({ role: bpNow.role, isAdmin: bpNow.isAdmin }));
    process.env.staff = 'openid-clerk';


    /* ---- 设置密码：营销 / 会员 / 退单退款 保存前二次确认 ---- */
    process.env.managePwd = 'PW998877';
    CURRENT_OPENID = 'openid-U1';
    const pwdCheck = await call('merchant.check');
    t('merchant.check 标明已配置设置密码', pwdCheck.pwdConfigured === true);
    const sNoPwd = await call('settings.save', { rules: { mon: 3 } });
    t('云端：营销/会员规则保存不带密码被拒', sNoPwd.ok === false && /设置密码/.test(sNoPwd.msg) && sNoPwd.pwdRequired === true, JSON.stringify(sNoPwd));
    const packNoPwd = await call('menu.saveDish', { kind: 'packs', item: { name: '无密码套餐', price: 1 } });
    t('云端：套餐保存不带密码被拒', packNoPwd.ok === false && /设置密码/.test(packNoPwd.msg), JSON.stringify(packNoPwd));
    const sortNoPwd = await call('menu.sortPacks', { order: [] });
    t('云端：套餐排序不带密码被拒', sortNoPwd.ok === false && /设置密码/.test(sortNoPwd.msg));
    const ptNoPwd = await call('admin.adjustPoints', { phone: '13800006621', delta: 1 });
    t('云端：会员积分调整不带密码被拒', ptNoPwd.ok === false && /设置密码/.test(ptNoPwd.msg));
    const rfNoPwd = await call('order.refund', { no: 'A000（假单号，先验密码）' });
    t('云端：店长退单退款不带密码被拒', rfNoPwd.ok === false && /设置密码/.test(rfNoPwd.msg), JSON.stringify(rfNoPwd));
    const storeNoPwd = await call('settings.save', { store: { open: true } });
    t('云端：门店基础信息（营业开关）不需要密码', storeNoPwd.ok === true, JSON.stringify(storeNoPwd));
    const wrongPwd = await call('merchant.verifyPwd', { pwd: '123456' });
    t('云端：设置密码错误被拒', wrongPwd.ok === false && /密码错误/.test(wrongPwd.msg));
    const goodPwd = await call('merchant.verifyPwd', { pwd: 'PW998877' });
    t('云端：密码正确下发短期凭证（5 分钟）', goodPwd.ok === true && !!goodPwd.token && goodPwd.exp > Date.now() && goodPwd.ttl === 5 * 60 * 1000, JSON.stringify(goodPwd));
    const sWithTok = await call('settings.save', { rules: { mon: 3 }, pwdToken: goodPwd.token });
    t('云端：带凭证可保存营销/会员规则', sWithTok.ok === true, JSON.stringify(sWithTok));
    const ptWithTok = await call('admin.adjustPoints', { phone: '13800006621', delta: 0, pwdToken: goodPwd.token });
    t('云端：带凭证可调整会员积分', ptWithTok.ok === true, JSON.stringify(ptWithTok));
    const packWithTok = await call('menu.saveDish', { kind: 'packs', item: { name: '带密码套餐X', price: 1 }, pwdToken: goodPwd.token });
    const packDelTok = await call('menu.deleteDish', { kind: 'packs', id: (await call('menu.get')).packs.find(x => x.name === '带密码套餐X')._id, pwdToken: goodPwd.token });
    t('云端：带凭证可增删套餐', packWithTok.ok === true && packDelTok.ok === true, JSON.stringify([packWithTok, packDelTok]));

    /* ---- 首页轮播图：店长整组保存，顺序即展示顺序 ---- */
    const bnNoPwd = await call('menu.saveBanners', { items: [] });
    t('云端：轮播图保存不带设置密码被拒', bnNoPwd.ok === false && /设置密码/.test(bnNoPwd.msg) && bnNoPwd.pwdRequired === true, JSON.stringify(bnNoPwd));
    const bnSave = await call('menu.saveBanners', { items: [
      { cap: '首页A', sub: 'a', img: 'cloud://x/a.jpg' },
      { cap: '首页B', img: 'cloud://x/b.jpg', link: 'recharge' },
      { cap: '首页C', img: 'cloud://x/c.jpg', link: 'menu' }
    ], pwdToken: goodPwd.token });
    const mBn = await call('menu.get');
    t('云端：轮播图整组保存并按下标顺序返回',
      bnSave.ok === true && mBn.banners.length === 3 && mBn.banners[0].cap === '首页A'
      && mBn.banners[1].link === 'recharge' && mBn.banners[1].sort === 2 && mBn.banners[2].on === true,
      JSON.stringify(mBn.banners));
    t('云端：轮播图未指定跳转按位置兜底（第 1 张=优惠券）', mBn.banners[0].link === 'coupons');
    const bnShrink = await call('menu.saveBanners', { items: [{ cap: '只剩一张', img: 'cloud://x/a.jpg' }], pwdToken: goodPwd.token });
    const mBn2 = await call('menu.get');
    t('云端：轮播图减少张数时删除多余文档',
      bnShrink.ok === true && mBn2.banners.length === 1 && mBn2.banners[0].cap === '只剩一张', JSON.stringify(mBn2.banners));
    CURRENT_OPENID = 'openid-boss';
    const tokCrossId = await call('settings.save', { rules: { mon: 3 }, pwdToken: goodPwd.token });
    CURRENT_OPENID = 'openid-U1';
    t('云端：凭证绑定 openid（换人不可用）', tokCrossId.ok === false && /设置密码/.test(tokCrossId.msg), JSON.stringify(tokCrossId));
    const fakeTok = await call('settings.save', { rules: { mon: 3 }, pwdToken: (Date.now() + 60000) + '.deadbeef' });
    t('云端：伪造凭证被拒', fakeTok.ok === false && /设置密码/.test(fakeTok.msg));
    // 顾客自助退款不该被要求店长密码
    CURRENT_OPENID = 'openid-U9';
    const custRefund = await call('order.refund', { no: 'A000（假单号）' });
    CURRENT_OPENID = 'openid-U1';
    t('云端：顾客自助退款不需要店长密码', !/设置密码/.test(custRefund.msg || ''), JSON.stringify(custRefund));
    // 店长退自己的单（店长本人也会点餐）不该被要求输密码
    CURRENT_OPENID = 'openid-U1';
    const ownOrd = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    await call('pay.create', { bizType: 'order', no: ownOrd.no, useBalance: 0 });
    const ownRefund = await call('order.refund', { no: ownOrd.no });
    // 退别人的单则必须输密码：同样一张单换个 openid 来退（先造一张 U9 的单）
    CURRENT_OPENID = 'openid-U9';
    await call('user.login', {});
    const otherOrd = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    await call('pay.create', { bizType: 'order', no: otherOrd.no, useBalance: 0 });
    CURRENT_OPENID = 'openid-U1';
    const otherRefundNoPwd = await call('order.refund', { no: otherOrd.no });
    const otherRefundOk = await call('order.refund', { no: otherOrd.no, pwdToken: goodPwd.token });
    t('云端：店长退别人的单必须输密码（带凭证可退）',
      otherRefundNoPwd.ok === false && /设置密码/.test(otherRefundNoPwd.msg) && otherRefundOk.ok === true,
      JSON.stringify([otherRefundNoPwd, otherRefundOk]));
    t('云端：店长退自己下的单不需要设置密码', ownRefund.ok === true, JSON.stringify(ownRefund));

    /* ---- 店长在小程序内设置店员（集合 staffs）---- */
    CURRENT_OPENID = 'openid-U1';
    const staffNoPwd = await call('staff.save', { phone: '13500004444', name: '小王' });
    t('云端：加店员不带设置密码被拒', staffNoPwd.ok === false && /设置密码/.test(staffNoPwd.msg) && staffNoPwd.pwdRequired === true, JSON.stringify(staffNoPwd));
    const staffAdd = await call('staff.save', { phone: '13500004444', name: '小王', pwdToken: goodPwd.token });
    t('云端：店长可加店员（手机号）', staffAdd.ok === true && staffAdd.phone === '13500004444' && staffAdd.bound === false, JSON.stringify(staffAdd));
    const staffDup = await call('staff.save', { phone: '13500004444', pwdToken: goodPwd.token });
    t('云端：同一手机号不能重复加店员', staffDup.ok === false && /已在店员列表/.test(staffDup.msg), JSON.stringify(staffDup));
    const staffBadPhone = await call('staff.save', { phone: '12345', pwdToken: goodPwd.token });
    t('云端：加店员时手机号格式非法被拒', staffBadPhone.ok === false && /11 位手机号/.test(staffBadPhone.msg), JSON.stringify(staffBadPhone));
    const list1 = await call('staff.list');
    const row1 = (list1.list || []).find(x => x.phone === '13500004444');
    t('云端：店员列表回显新增记录（未授权手机号=待授权）', list1.ok === true && !!row1 && row1.enable === true && row1.bound === false, JSON.stringify(list1.list));

    // 店员用自己的微信授权这个手机号 → 立刻被认成店员（不用等缓存）
    CURRENT_OPENID = 'openid-roster-clerk';
    const rosterBind = await call('user.bindPhone', { phone: '13500004444', nick: '小王' });
    const rosterCheck = await call('merchant.check');
    const rosterPending = await call('order.pending');
    t('云端：小程序内加的店员，授权手机号后即为店员', rosterBind.ok === true && rosterCheck.isAdmin === true && rosterCheck.role === 'staff' && rosterPending.ok === true, JSON.stringify({ role: rosterCheck.role, pending: rosterPending.ok }));
    CURRENT_OPENID = 'openid-outsider';
    const rosterOutsider = await call('merchant.check');
    CURRENT_OPENID = 'openid-roster-clerk';
    const clerkList = await call('staff.list');
    t('云端：小程序内加的店员只拿到店员权限（管不了店员）',
      rosterOutsider.isAdmin === false && clerkList.ok === false && /仅店长/.test(clerkList.msg),
      JSON.stringify([rosterOutsider.isAdmin, clerkList.msg]));

    CURRENT_OPENID = 'openid-U1';
    const stId = (await call('staff.list')).list.find(x => x.phone === '13500004444')._id;
    const stOff = await call('staff.toggle', { _id: stId, enable: false });
    CURRENT_OPENID = 'openid-roster-clerk';
    const rosterCheckOff = await call('merchant.check');
    t('云端：停用店员后立即失去后台权限', stOff.ok === true && rosterCheckOff.isAdmin === false, JSON.stringify(rosterCheckOff));
    CURRENT_OPENID = 'openid-U1';
    const stOnNoPwd = await call('staff.toggle', { _id: stId, enable: true });
    t('云端：重新开通店员要设置密码', stOnNoPwd.ok === false && stOnNoPwd.pwdRequired === true, JSON.stringify(stOnNoPwd));
    const stOn = await call('staff.toggle', { _id: stId, enable: true, pwdToken: goodPwd.token });
    CURRENT_OPENID = 'openid-roster-clerk';
    const rosterCheckOn = await call('merchant.check');
    t('云端：带密码可重新开通店员', stOn.ok === true && rosterCheckOn.role === 'staff', JSON.stringify(rosterCheckOn));
    CURRENT_OPENID = 'openid-U1';
    const stRmNoPwd = await call('staff.remove', { _id: stId });
    t('云端：删除店员要设置密码', stRmNoPwd.ok === false && stRmNoPwd.pwdRequired === true, JSON.stringify(stRmNoPwd));
    const stRm = await call('staff.remove', { _id: stId, pwdToken: goodPwd.token });
    CURRENT_OPENID = 'openid-roster-clerk';
    const rosterCheckRm = await call('merchant.check');
    CURRENT_OPENID = 'openid-U1';
    t('云端：删除店员后该微信立刻不是店员', stRm.ok === true && rosterCheckRm.isAdmin === false, JSON.stringify(rosterCheckRm));

    // 未配置时不锁死：放行并提示（正式环境请务必配置）
    process.env.managePwd = '';
    const skipSave = await call('settings.save', { rules: { mon: 3 } });
    const skipCheck = await call('merchant.check');
    t('云端：未配置 managePwd 时不做密码校验（不把店主锁在门外）', skipSave.ok === true && skipCheck.pwdConfigured === false, JSON.stringify([skipSave, skipCheck]));

    // 身份自检 debug.whoami：给管理员配置时直接看 openid 与名单
    const who1 = await call('debug.whoami');
    t('debug.whoami 返回完整 openid 且判定为管理员',
      who1.openid === 'openid-U1' && who1.isAdmin === true && who1.configured === true && who1.adminCount === 2 && who1.role === 'owner',
      JSON.stringify(who1));
    t('debug.whoami 名单只回显掩码', Array.isArray(who1.adminMasked) && who1.adminMasked.every(s => s.indexOf('****') > -1), JSON.stringify(who1.adminMasked));
    CURRENT_OPENID = 'openid-outsider';
    const who2 = await call('debug.whoami');
    CURRENT_OPENID = 'openid-U1';
    t('debug.whoami 非管理员不误判', who2.isAdmin === false, JSON.stringify(who2));
    process.env.superman = '';
    const who3 = await call('debug.whoami');
    process.env.superman = 'openid-U1,openid-boss';
    t('debug.whoami 未配置 superman 时 configured=false', who3.configured === false && who3.adminCount === 0 && who3.isAdmin === false, JSON.stringify(who3));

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

    // 调试接口：0.01 元测试锅底 增/删（真机小额支付验证用，入口在店长「设置」页）
    CURRENT_OPENID = 'openid-U1';
    const tdAdd = await call('debug.testDish');
    const guodiAfterAdd = (await call('menu.get')).guodi;
    t('debug.testDish 新增 0.01 元测试锅底', tdAdd.ok === true && guodiAfterAdd.some(d => d.name === '支付测试锅底0.01元' && d.price === 0.01), JSON.stringify(tdAdd));
    const tdAgain = await call('debug.testDish');
    const guodiAgain = (await call('menu.get')).guodi.filter(d => d.name === '支付测试锅底0.01元');
    t('重复添加不产生重复商品', tdAgain.ok === true && guodiAgain.length === 1, JSON.stringify({ n: guodiAgain.length }));
    const testDishOrder = await call('order.create', {
      items: [{ key: 'ktd', cat: '锅底', name: '支付测试锅底0.01元', qty: 1 }], type: '堂食', usePoints: true
    });
    t('测试锅底可下单且实付恒为 0.01（不吃会员折扣/积分）', testDishOrder.ok === true && testDishOrder.total === 0.01, 'total=' + testDishOrder.total);
    const tdDetail = (await call('order.detail', { no: testDishOrder.no })).order;
    const expectTime = (() => {
      const d = new Date(tdDetail.createTime + 8 * 3600 * 1000), p = n => String(n).padStart(2, '0');
      return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' +
        p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
    })();
    t('订单时间按东八区格式化（不受容器时区影响）', tdDetail.timeText === expectTime, tdDetail.timeText + ' vs ' + expectTime);
    t('订单详情返回商品明细', (tdDetail.items || []).length === 1 && tdDetail.items[0].name === '支付测试锅底0.01元', JSON.stringify(tdDetail.items));
    const tdDel = await call('debug.testDish', { remove: true });
    const guodiAfterDel = (await call('menu.get')).guodi;
    t('debug.testDish 可删除测试商品', tdDel.ok === true && tdDel.removed === 1 && !guodiAfterDel.some(d => /^支付测试锅底/.test(d.name)), JSON.stringify(tdDel));

    // 新人券：三类场景金额/有效天数各自配置（后台「设置 → 新人券」），单场景 0 = 停发，上限 100 元 / 365 天
    const baseRules = (await call('menu.get')).rules;
    const baseStore = (await call('menu.get')).store;
    const saveRules = patch => call('settings.save', { store: baseStore, rules: Object.assign({}, baseRules, patch) });
    const p2c = n => (n < 10 ? '0' + n : '' + n);
    const dayStrC = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + p2c(d.getMonth() + 1) + '-' + p2c(d.getDate()); };
    CURRENT_OPENID = 'openid-U1';
    await saveRules({ nbDineAmt: 25, nbPickAmt: 20, nbDeliverAmt: 15, nbDineDays: 10, nbPickDays: 20, nbDeliverDays: 45 });
    CURRENT_OPENID = 'openid-U11';
    const u25 = await call('user.get');
    t('三类券金额独立配置（堂食25 / 自提20 / 外卖15）', (() => {
      const nbs = (u25.user.couponList || []).filter(c => c.wd === 0);
      const byId = id => nbs.find(c => c.id === id) || {};
      return nbs.length === 3 && byId('nb_dine').amt === 25 && byId('nb_pick').amt === 20 && byId('nb_deliver').amt === 15;
    })(), JSON.stringify(u25.user.couponList));
    t('三类券有效天数独立配置（10 / 20 / 45 天）', (() => {
      const nbs = (u25.user.couponList || []).filter(c => c.wd === 0);
      const byId = id => nbs.find(c => c.id === id) || {};
      return byId('nb_dine').exp === dayStrC(10) && byId('nb_pick').exp === dayStrC(20) && byId('nb_deliver').exp === dayStrC(45);
    })(), JSON.stringify((u25.user.couponList || []).filter(c => c.wd === 0)));
    CURRENT_OPENID = 'openid-U1'; await saveRules({ nbDineAmt: 8, nbPickAmt: 8, nbDeliverAmt: 8 });
    CURRENT_OPENID = 'openid-U11';
    const u8 = await call('user.get');
    t('后台改面额后未使用的新人券同步（三类都跟到 8）', (u8.user.couponList || []).filter(c => c.wd === 0).every(c => c.amt === 8), JSON.stringify(u8.user.couponList));
    // 分场景：堂食券只能抵堂食单，外卖券不能抵堂食单
    const scDine = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', couponId: 'nb_deliver' });
    t('云端拦截：外卖券用于堂食单被拒', scDine.ok === false && /仅限外送/.test(scDine.msg), scDine.msg);
    const scDineOk = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', couponId: 'nb_dine' });
    t('云端放行：堂食券抵堂食单（19 元单抵 8 元）', scDineOk.ok === true && scDineOk.total === 11, JSON.stringify(scDineOk));
    const purePack = await call('order.create', { items: [{ cat: '套餐', name: '单人尝鲜套餐', qty: 1 }], type: '堂食', couponId: 'nb_dine' });
    t('云端拦截：纯套餐订单不能用券（套餐不参与优惠）', purePack.ok === false && /套餐不参与优惠/.test(purePack.msg), purePack.msg);
    const mixPack = await call('order.create', { items: [{ cat: '套餐', name: '单人尝鲜套餐', qty: 1 }, { cat: '配菜柜', name: '油麦菜', zone: 2, qty: 1 }], type: '堂食', couponId: 'nb_dine' });
    t('含套餐混合单：券只抵非套餐部分（油麦菜 2 元）', mixPack.ok === true && mixPack.total === 18.8, JSON.stringify(mixPack));
    const multiC = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', couponIds: ['nb_dine', 'nb_pick'] });
    t('一次只能使用一张优惠券（多张提交被拒）', multiC.ok === false && /一张/.test(multiC.msg), multiC.msg);
    // 法定节假日 / 情人节 / 圣诞节：新人券不可用（云端兜底，前端不给选也绕不过去）
    const cloudHol = require(path.join(ROOT, 'cloudfunctions/api/holidays.js'));
    const bakBlock = cloudHol.blockOf;
    cloudHol.blockOf = () => '圣诞节';
    const hdOrder = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', couponId: 'nb_dine' });
    cloudHol.blockOf = bakBlock;
    t('云端拦截：节假日用新人券被拒（提示当天节日）',
      hdOrder.ok === false && /圣诞节/.test(hdOrder.msg) && /新人券不可用/.test(hdOrder.msg), hdOrder.msg);
    const hdOrder2 = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', couponId: 'nb_dine' });
    t('云端放行：非节假日新人券照常抵用（19−8=11）', hdOrder2.ok === true && hdOrder2.total === 11, JSON.stringify(hdOrder2));
    const hdOrder3 = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    t('节假日只拦券，不拦下单（不用券照常下单）', hdOrder3.ok === true && hdOrder3.total === 19, JSON.stringify(hdOrder3));
    // 会员：券后余额 88 折，单次最高减 5 元
    await call('user.buyMember');
    const memOrder = await call('order.create', { items: [{ cat: '锅底', name: '酸菜辣啵啵鱼', qty: 2 }, { cat: '配菜柜', name: '肥牛卷', zone: 10, qty: 1 }], type: '堂食', couponId: 'nb_dine' });
    const memDetail = await call('order.detail', { no: memOrder.no });
    t('会员优惠＝券后余额88折且单次最高减5（64−8=56 → 6.72 封顶 5）',
      memOrder.ok && memDetail.order.couponOff === 8 && memDetail.order.memberOff === 5 && memOrder.total === 51,
      JSON.stringify(memDetail.order));
    CURRENT_OPENID = 'openid-U1'; await saveRules({ nbDineAmt: 0, nbPickAmt: 0, nbDeliverAmt: 0 });
    CURRENT_OPENID = 'openid-U12';
    const u0 = await call('user.get');
    t('三类券都填 0 = 停止发放（新用户不再有新人券）', !(u0.user.couponList || []).some(c => c.wd === 0), JSON.stringify(u0.user.couponList));
    CURRENT_OPENID = 'openid-U1'; await saveRules({
      nbDineAmt: 999, nbPickAmt: 999, nbDeliverAmt: 999,
      nbDineDays: 999, nbPickDays: 999, nbDeliverDays: 999
    });
    const clamped = (await call('menu.get')).rules;
    t('金额/天数服务端夹紧（金额≤100、天数≤365）',
      clamped.nbDineAmt === 100 && clamped.nbPickAmt === 100 && clamped.nbDeliverAmt === 100
      && clamped.nbDineDays === 365 && clamped.nbPickDays === 365 && clamped.nbDeliverDays === 365,
      JSON.stringify({ a: [clamped.nbDineAmt, clamped.nbPickAmt, clamped.nbDeliverAmt], d: [clamped.nbDineDays, clamped.nbPickDays, clamped.nbDeliverDays] }));
    await saveRules({ nbDineAmt: baseRules.nbDineAmt, nbPickAmt: baseRules.nbPickAmt, nbDeliverAmt: baseRules.nbDeliverAmt, nbDineDays: baseRules.nbDineDays, nbPickDays: baseRules.nbPickDays, nbDeliverDays: baseRules.nbDeliverDays });

    // 新人判断 / 防重复领：同一手机号只算一次新人
    CURRENT_OPENID = 'openid-U2';
    await call('user.login', { phone: '13900002222' });   // U2 已用该手机号领过券
    CURRENT_OPENID = 'openid-UX';
    const ux = await call('user.get');
    t('新微信号首次进入正常发券', (ux.user.couponList || []).filter(c => c.wd === 0).length === 3);
    const bpX = await call('user.bindPhone', { phone: '13900002222' });
    t('绑定已被领过的手机号 → 撤销未使用新人券（防换号重领）',
      bpX.ok === true && !(bpX.user.couponList || []).some(c => c.wd === 0 && !c.used) && bpX.user.nbBlocked === true,
      JSON.stringify({ coupons: (bpX.user.couponList || []).length, blocked: bpX.user.nbBlocked }));
    // 已消费账号不能再接受邀请（避免老客互相绑定刷 5 元）
    CURRENT_OPENID = 'openid-U14';
    await call('user.get');
    const o14 = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食' });
    await call('pay.create', { bizType: 'order', no: o14.no });
    const b14 = await call('invite.bind', { code: u1info.code });
    t('已完成消费的账号不能再接受邀请', b14.ok === false && /消费/.test(b14.msg), JSON.stringify(b14));

    // 邀请小程序码：与桌码共用云调用，生成后缓存复用
    CURRENT_OPENID = 'openid-U1';
    const qr1 = await call('invite.qrcode');
    t('邀请小程序码生成成功并返回 base64 / fileID', qr1.ok === true && qr1.code && qr1.base64 === Buffer.from('PNG').toString('base64') && qr1.fileID === 'cloud://invite.png', JSON.stringify(qr1));
    const qr2 = await call('invite.qrcode');
    t('同一邀请码复用已生成的二维码', qr2.ok === true && qr2.cached === true && qr2.base64 === qr1.base64, JSON.stringify(qr2));

    // 堂食桌号进入商家视图：支付后商家订单列表直接带桌号（后厨按桌送餐）
    const tOrder = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1 }], type: '堂食', tableNo: 'B8' });
    await call('pay.create', { bizType: 'order', no: tOrder.no, useBalance: 100 });
    const mlWithTable = await call('order.merchantList', { status: '待接单' });
    const tInList = mlWithTable.orders.find(o => o.no === tOrder.no) || {};
    t('商家订单列表显示堂食桌号', tOrder.tableNo === 'B8' && tInList.tableNo === 'B8' && !!tInList.pickupCode, JSON.stringify(tInList));

    // 打包盒费：店长在「设置」里配大盒 / 米饭盒单价，自提 / 外送按盒自动计，堂食不收
    CURRENT_OPENID = 'openid-U1';
    const pfBefore = (await call('menu.get')).store;
    await call('settings.save', { store: { packBigFee: 3, packRiceFee: 0.5 } });
    CURRENT_OPENID = 'openid-U13';
    await call('user.login', {});
    const pfStore = (await call('menu.get')).store;
    t('打包盒单价已保存（大盒3 / 米饭盒0.5）', pfStore.packBigFee === 3 && pfStore.packRiceFee === 0.5, JSON.stringify({ b: pfStore.packBigFee, r: pfStore.packRiceFee }));
    const pfFee = pfStore.deliveryFee || 0;
    const pfDine = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1, spec: '含主食·2 份米饭' }], type: '堂食', contact: '' });
    const pfPick = await call('order.create', { items: [{ cat: '锅底', name: '香辣啵啵鱼', qty: 1, spec: '含主食·2 份米饭' }], type: '自提', contact: '13600009999' });
    const pfSend = await call('order.create', {
      items: [{ cat: '锅底', name: '霸王辣啵啵鱼', qty: 1, spec: '含主食·2 份米饭' }], type: '外送', contact: '13600009999', cname: '张三',
      address: '重庆市永川区中山路街道昌州大道东段789号附近', lat: 29.36, lng: 105.93
    });
    const pfPack = await call('order.create', { items: [{ cat: '套餐', name: '单人尝鲜套餐', qty: 1 }], type: '自提', contact: '13600009999' });
    t('打包盒费：堂食不收（19 元单实付 19）', pfDine.ok === true && pfDine.total === 19, JSON.stringify(pfDine));
    t('打包盒费：自提 1 锅 2 米饭盒（19+3+1）', pfPick.ok === true && pfPick.total === 23, JSON.stringify(pfPick));
    t('打包盒费：外送同样按盒算（23+运费' + pfFee + '+4）', pfSend.ok === true && pfSend.total === 27 + pfFee, JSON.stringify(pfSend));
    t('套餐按 1 个大盒算、自带米饭不收小盒（18.8+3）', pfPack.ok === true && pfPack.total === 21.8, JSON.stringify(pfPack));
    const pfDetail = (await call('order.detail', { no: pfPick.no })).order;
    t('订单记录打包费与盒数（1 大盒 + 2 米饭盒）', pfDetail.packFee === 4 && pfDetail.packPot === 1 && pfDetail.packRice === 2, JSON.stringify({ f: pfDetail.packFee, p: pfDetail.packPot, r: pfDetail.packRice }));
    CURRENT_OPENID = 'openid-U1';
    await call('settings.save', { store: { packBigFee: 999 } });
    t('打包盒单价服务端夹紧上限 50（防手误填 999）', (await call('menu.get')).store.packBigFee === 50, String((await call('menu.get')).store.packBigFee));
    await call('settings.save', { store: { packBigFee: pfBefore.packBigFee, packRiceFee: pfBefore.packRiceFee } });

    console.log('\n======== 测试结果: ' + pass + ' 通过, ' + fail + ' 失败 ========');
    if (fails.length) { console.log('失败项:\n - ' + fails.join('\n - ')); process.exit(1); }
    process.exit(0);
  })().catch(e => { console.error('测试脚本异常:', e); process.exit(2); });
})();

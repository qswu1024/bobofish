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

// 菜品图片取值：优先用数据里的 img（商家上传的云存储 fileID / 手填的包内路径），否则按命名规则回退到包内图
function imgOf(item, name, zone) {
  const custom = item && typeof item === 'object' ? item.img : '';
  return custom || dishImg(name || (item && item.name) || '', zone);
}

/* 选图并上传云存储（商家端各处共用）：
   成功 resolve 云文件 ID（cloud://...），用户取消或失败 reject。演示模式（无 wx.cloud）给出提示并 reject。 */
function pickAndUpload() {
  return new Promise((resolve, reject) => {
    if (!wx.chooseMedia || !wx.cloud || !wx.cloud.uploadFile) {
      wx.showToast({ title: '当前环境不支持上传，请手填图片路径', icon: 'none' });
      reject(new Error('upload unsupported'));
      return;
    }
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sizeType: ['compressed'], sourceType: ['album', 'camera'],
      success(res) {
        const f = (res.tempFiles && res.tempFiles[0]) || null;
        if (!f) { reject(new Error('no file')); return; }
        const path = f.tempFilePath;
        const ext = (path.match(/\.[a-zA-Z0-9]+$/) || ['.jpg'])[0];
        wx.showLoading({ title: '上传中', mask: true });
        wx.cloud.uploadFile({
          cloudPath: 'menu/' + Date.now() + '_' + Math.floor(Math.random() * 1000) + ext,
          filePath: path
        }).then(r => {
          wx.hideLoading();
          resolve(r.fileID);
        }).catch(e => {
          wx.hideLoading();
          wx.showToast({ title: '上传失败，请重试', icon: 'none' });
          reject(e);
        });
      },
      fail(e) { reject(e); }
    });
  });
}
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
// 可用优惠券数：未使用且未过期（新人券按各自配置的天数到期，会员券按指定日期）
function couponCount(u) {
  if (!u) return 0;
  const today = dateStr();
  return (u.couponList || []).filter(c => !c.used && !couponExpired(c, today)
    && (c.wd === 0 || (c.date && c.date >= today))).length;
}
// 新人券有效期：领取当天 + 配置天数（exp 为 YYYY-MM-DD，当天仍可用）；无 exp 视为长期有效（老数据）
function couponExpired(c, today) {
  return !!(c && c.exp) && String(c.exp) < (today || dateStr());
}
// 新人券分场景：堂食/自取/外送各一张，只在对应就餐方式可用；会员券不限
function couponFit(c, eatType) {
  return !c || !c.scope || c.scope === eatType;
}
// 展示用口径：顾客端就餐方式叫「外送」，券面统一叫「外卖」（与商家说法一致）
function scopeLabel(scope) { return scope === '外送' ? '外卖' : (scope || '全场'); }
function couponTitle(c) {
  if (!c) return '';
  if (c.wd !== 0) return (c.wd === 1 ? '周一' : '周三') + '抵用券';
  return '新人' + scopeLabel(c.scope) + '券';
}
function goCart() { wx.switchTab({ url: '/pages/menu/index' }); }
// 会员是否仍在有效期内：user.member 只是「开通过」的标记，到期后不会自动置 false，
// 必须以 memberExp 为准，否则过期会员会一直享受 88 折和会员券
function isMemberValid(u) {
  if (!u || !u.member) return false;
  if (!u.memberExp) return true; // 老数据没有到期日，按有效处理
  return String(u.memberExp) >= dateStr();
}
/* 打包盒费用（只对自提 / 外送收，堂食不收）：
   每口锅 1 个大盒（套餐按 calc.pot 算，双锅套餐 = 2 个），每份米饭 1 个米饭盒。
   米饭份数 = 锅底「含主食·X 份米饭」里的 X ＋ 单点的米饭份数（套餐自带米饭不收小盒）。
   单价由商家在设置里配：store.packBigFee / store.packRiceFee，0 = 该项不收。
   结算页、购物车条、mock 层与云端 order.create 必须同一口径，
   否则会出现「页面算了打包费、实收没算」这种金额纠纷 */
const packNum = (v, d) => {
  if (v === undefined || v === null || v === '') return d;
  const n = Number(v);
  return isFinite(n) && n > 0 ? n : 0;
};
// 未配置时的默认单价：大盒 2 元、米饭盒 1 元（商家可在设置里改成 0 = 不收）
const PACK_FEE_DEFAULT = { big: 2, rice: 1 };
function ricePortionsOf(items) {
  let n = 0;
  (items || []).forEach(it => {
    const qty = Number(it.qty) || 0;
    if (it.cat === '锅底') {
      // spec 形如「含主食·2 份米饭」「含主食·1 份米饭 + 2 个馒头」「含主食·4 个馒头」
      const spec = String(it.spec || '');
      const m = spec.match(/(\d+)\s*份米饭/);
      n += (m ? Number(m[1]) : (/米饭/.test(spec) ? 1 : 0)) * qty;
    } else if (it.cat === '主食' && /米饭/.test(it.name || '')) {
      n += qty;
    }
  });
  return n;
}
function packBoxesOf(items, packs) {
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
  return { pot, rice: ricePortionsOf(items) };
}
function packFeeOf(store, eatType, items, packs) {
  if (!store || !eatType || eatType === '堂食') return 0;
  const b = packBoxesOf(items, packs);
  return moneyFloor(b.pot * packUnitOf(store, 'big') + b.rice * packUnitOf(store, 'rice'));
}
// 取商家配置的盒单价（big = 大打包盒，rice = 米饭盒）：没配过按默认，配 0 就是不收
function packUnitOf(store, kind) {
  const rice = kind === 'rice';
  return packNum(store && store[rice ? 'packRiceFee' : 'packBigFee'], rice ? PACK_FEE_DEFAULT.rice : PACK_FEE_DEFAULT.big);
}
// 本单有没有米饭（锅底主食选米饭 / 单点米饭都算）
function hasRiceOf(items) { return ricePortionsOf(items) > 0; }
// 下单前的米饭提醒：整单没有套餐（套餐自带米饭，不提醒）且没有任何米饭时才提醒
function needRiceWarn(items) {
  items = items || [];
  if (!items.length) return false;
  if (items.some(it => it.cat === '套餐')) return false;
  return ricePortionsOf(items) <= 0;
}
// 购物车条的费用说明：堂食无费用；自提只有打包费；外送是配送费 + 打包费
function feeTipOf(store, eatType, items, packs) {
  const t = eatType || '堂食';
  if (t === '堂食') return '';
  const parts = [];
  if (t === '外送') {
    const d = Number(store && store.deliveryFee) || 0;
    parts.push(d > 0 ? '另收配送费 ' + fmt(d) : '外送免配送费');
  }
  const p = packFeeOf(store, t, items, packs);
  parts.push(p > 0 ? '打包费 ' + fmt(p) : '免打包费');
  return parts.join(' · ');
}
/* 营销规则默认值：结算页、支付校验、云端三处必须同一套默认，
   否则商家改配置（比如把「折扣最高减」填 0）或字段缺失时，页面价和实收价会各算一套 */
const RULES_DEFAULT = {
  earnPerYuan: 1, pointsPerYuan: 100, maxDeductRatio: 50,
  newUserCoupon: 10, inviteReward: 5,
  nbDineAmt: 10, nbPickAmt: 10, nbDeliverAmt: 10,
  nbDineDays: 30, nbPickDays: 30, nbDeliverDays: 30,
  discount: 88, maxOff: 5, fee: 8, mon: 3, wed: 5
};
function normRules(r) {
  r = r || {};
  const n = (v, d) => {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string' && v !== '' && isFinite(Number(v))) return Number(v);
    return d;
  };
  const out = {};
  Object.keys(RULES_DEFAULT).forEach(k => { out[k] = n(r[k], RULES_DEFAULT[k]); });
  // 老数据只有 newUserCoupon：三类金额没单独配置时跟随它（0 = 停发也要跟随，不能用默认 10 顶掉）
  const legacy = (r.newUserCoupon === undefined || r.newUserCoupon === null || r.newUserCoupon === '')
    ? RULES_DEFAULT.newUserCoupon : n(r.newUserCoupon, RULES_DEFAULT.newUserCoupon);
  ['nbDineAmt', 'nbPickAmt', 'nbDeliverAmt'].forEach(k => {
    const has = r[k] !== undefined && r[k] !== null && r[k] !== '' && isFinite(Number(r[k]));
    if (!has) out[k] = legacy;
  });
  // 折算相关为 0 时没有意义（0 元兑 1 元会算出 Infinity），回落到默认
  if (!(out.pointsPerYuan > 0)) out.pointsPerYuan = RULES_DEFAULT.pointsPerYuan;
  if (!(out.maxDeductRatio > 0)) out.maxDeductRatio = RULES_DEFAULT.maxDeductRatio;
  return out;
}
module.exports = {
  moneyFloor, fmt, fmtN, now, fmtTime, dateStr, memDeal, dishImg, imgOf, pickAndUpload, logoImg,
  cartCount, couponCount, couponExpired, couponFit, couponTitle, scopeLabel, goCart, isMemberValid, normRules, RULES_DEFAULT,
  packFeeOf, feeTipOf, packBoxesOf, ricePortionsOf, hasRiceOf, needRiceWarn, packUnitOf, PACK_FEE_DEFAULT
};

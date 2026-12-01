// ===== 微信支付封装（云开发 cloudPay 云调用）=====
// 走云开发的「云调用」，好处是免证书管理、免签名计算：
// 云开发平台代持商户密钥，云函数里直接调 cloud.cloudPay.unifiedOrder 即可。
//
// 前置条件（缺一不可）：
//   1. 微信支付商户号已申请，并已在「微信支付商户平台 → 产品中心 → AppID账号管理」关联本小程序 AppID；
//   2. 云开发控制台 → 设置 → 全局设置 → 微信支付配置 → 添加商户号并完成授权
//      （2025 年后绑定需要走「微信支付工作流」授权，未授权会报「受理关系不存在」）；
//   3. 本文件 MCH_ID / ENV_ID 填写正确，ENABLED 改为 true。

const cloud = require('wx-server-sdk');

const PAY = {
  ENABLED: true,      // true = 走真实微信支付；false = 模拟支付（下单直接视为已付）
  MCH_ID: '1004396215',          // 商户号，如 1900000109（云开发控制台「微信支付配置」里那个）
  ENV_ID: 'bobofish-d2gf07l6ub4bb0739',          // 云环境 ID，如 bobofish-d2gf07l6ub4bb0739
  CALLBACK_FN: 'api',  // 支付结果回调云函数名，与业务函数同名即可（回调在 main 入口单独拦截）
  TIMEOUT_MIN: 15,     // 订单支付有效期（分钟），超时自动关单并退回已扣余额

  // 是否把用户 openid 传给微信（subOpenid 字段）。
  // 云调用会自动带上调用者身份，绝大多数情况不用传；
  // 如果下单报「缺少 openid / LACK_PARAMS」，再把这里改成 true 重试。
  PASS_OPENID: false
};

// 随机字符串（微信要求不长于 32 位）
function nonce() {
  return (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 32);
}

// 微信返回的错误 → 人话。前端弹窗直接展示，方便一眼定位，
// 不用再去翻云开发日志。匹配顺序从上到下，命中即返回。
const ERR_HINTS = [
  {
    re: /受理关系不存在|MCH_ID_NOT_EXIST|sub_mch_id.*(不匹配|错误)|appid.*不匹配|APPID_MCHID_NOT_MATCH|mch_id与appid/i,
    hint: '商户号没和云开发环境建立受理关系：云开发控制台 → 设置 → 其他设置 → 微信支付配置，状态必须是「已授权」（点授权后由商户号超级管理员在微信「微信支付商家助手」里确认）。若一直授权不上，走 管理工具 → 模版中心 → 安装「小程序微信支付」按引导绑定。另注意：服务商模式的商户号云开发不支持，只能用普通商户号'
  },
  {
    re: /NOAUTH|未开通|无权限|权限不足/i,
    hint: '商户号没开通 JSAPI 支付：微信支付商户平台 → 产品中心 → 我的产品 → 开通「JSAPI 支付」'
  },
  {
    re: /SIGNERROR|签名错误|签名失败|sign.*error/i,
    hint: '商户 API 密钥不一致：商户平台 → 账户中心 → API安全，重设一次 APIv2 密钥，再回云开发重新授权商户号'
  },
  {
    re: /OUT_TRADE_NO_USED|重复下单|ORDERPAID|订单已支付/i,
    hint: '这个订单号在微信侧已经存在（重复点支付）：到订单详情点「立即支付」重试，或等 1 分钟后重新下单'
  },
  {
    re: /OPENID|openid.*(为空|不存在|错误)/i,
    hint: '没取到用户 openid：必须在小程序里点支付（云开发控制台「云端测试」拿不到 openid）'
  },
  {
    re: /INVALID_REQUEST|LACK_PARAMS|参数错误|缺少参数|total_fee|金额/i,
    hint: '下单参数不合法：多半是 pay.js 里 MCH_ID / ENV_ID 填错，或商户号类型不是「普通商户」'
  },
  {
    re: /cloudPay|unifiedOrder|not a function|Cannot read|undefined/i,
    hint: '云开发支付能力没生效：确认云函数已「上传并部署（云端安装依赖）」，且 wx-server-sdk 装好了'
  }
];

// 把原始错误包装成「人话 + 原文」，原文保留方便排查
function friendly(msg) {
  const raw = String(msg || '').trim();
  const hit = ERR_HINTS.find(x => x.re.test(raw));
  if (!hit) return raw || '微信支付下单失败';
  return hit.hint + (raw ? '｜原始错误：' + raw : '');
}

// 元 → 分（微信只收整数分）
function toFee(amount) {
  return Math.round(Number(amount || 0) * 100);
}

// 统一下单：返回 wx.requestPayment 所需的 payment 对象
async function unifiedOrder(opt) {
  if (!PAY.ENABLED) throw new Error('支付未开启（pay.js PAY.ENABLED）');
  if (!PAY.MCH_ID) throw new Error('未配置商户号（pay.js PAY.MCH_ID）');
  if (!PAY.ENV_ID) throw new Error('未配置云环境 ID（pay.js PAY.ENV_ID）');
  const fee = toFee(opt.amount);
  if (fee <= 0) throw new Error('支付金额不合法');

  const params = {
    body: String(opt.body || '辣想想啵啵鱼').slice(0, 120),
    outTradeNo: String(opt.outTradeNo),
    spbillCreateIp: '127.0.0.1',
    subMchId: PAY.MCH_ID,
    totalFee: fee,
    envId: PAY.ENV_ID,
    functionName: PAY.CALLBACK_FN,
    nonceStr: nonce(),      // 文档标注必填，缺了会 INVALID_REQUEST
    tradeType: 'JSAPI'      // 小程序固定 JSAPI，缺了同样报参数错误
  };
  if (PAY.PASS_OPENID && opt.openid) params.subOpenid = opt.openid;

  let res;
  try {
    res = await cloud.cloudPay.unifiedOrder(params);
  } catch (e) {
    // 云调用异常（参数不被接受 / 云开发侧未开通）：原始信息写进日志，前端给出人话
    console.error('[pay] unifiedOrder 抛出异常', JSON.stringify({
      mchId: PAY.MCH_ID, envId: PAY.ENV_ID, outTradeNo: params.outTradeNo, totalFee: fee,
      message: e && e.message, code: e && e.code
    }));
    throw new Error(friendly((e && (e.message || e.errMsg)) || ''));
  }
  if (!res || res.returnCode !== 'SUCCESS' || res.resultCode !== 'SUCCESS') {
    console.error('[pay] unifiedOrder 返回失败', JSON.stringify(res));
    throw new Error(friendly((res && (res.errCodeDes || res.returnMsg || res.errCode)) || ''));
  }
  // 预支付单号为空（"prepay_id=" 后面什么都没有）说明微信没真正受理，直接拦下
  const p = res.payment;
  if (!p || !p.package || p.package.replace(/^prepay_id=/, '') === '' || !p.paySign) {
    console.error('[pay] 预支付单号为空，微信未受理', JSON.stringify(res));
    throw new Error('微信没有生成预支付单号（' + ((res && (res.errCodeDes || res.returnMsg)) || '未知') + '），商户号授权未完成｜原始错误：' +
      JSON.stringify({ appid: res && res.appid, subAppid: res && res.subAppid, mchId: res && res.mchId, subMchId: res && res.subMchId, errCodeDes: res && res.errCodeDes }));
  }
  return p;
}

// 支付诊断：用 1 分钱测试单直接打微信，返回原始响应（不抛异常）
// 用法：小程序里执行 wx.cloud.callFunction({name:'api',data:{action:'pay.debug'}}) 看返回
async function diagnose() {
  const params = {
    body: '支付诊断', outTradeNo: 'DIAG' + Date.now(),
    spbillCreateIp: '127.0.0.1', subMchId: PAY.MCH_ID, totalFee: 1,
    envId: PAY.ENV_ID, functionName: PAY.CALLBACK_FN,
    nonceStr: nonce(), tradeType: 'JSAPI'
  };
  const info = {
    enabled: PAY.ENABLED, mchId: PAY.MCH_ID || '(空)', envId: PAY.ENV_ID || '(空)', callbackFn: PAY.CALLBACK_FN
  };
  try {
    const res = await cloud.cloudPay.unifiedOrder(params);
    if (res && res.payment) await closeOrder(params.outTradeNo).catch(() => {});
    return {
      ok: !!(res && res.returnCode === 'SUCCESS' && res.resultCode === 'SUCCESS'),
      info, raw: res,
      hint: friendly((res && (res.errCodeDes || res.returnMsg)) || '')
    };
  } catch (e) {
    return { ok: false, info, raw: null, error: String((e && e.message) || e), hint: friendly((e && e.message) || '') };
  }
}

// 主动查单：回调丢了/前端支付成功但回调没到时用来兜底对账
async function queryOrder(outTradeNo) {
  if (!PAY.ENABLED) return null;
  const res = await cloud.cloudPay.queryOrder({
    subMchId: PAY.MCH_ID,
    outTradeNo: String(outTradeNo),
    nonceStr: nonce()
  });
  return res || null;
}

// 关闭未支付订单：换支付方式/重下单前先关掉旧的，避免重复扣款
async function closeOrder(outTradeNo) {
  if (!PAY.ENABLED) return null;
  const res = await cloud.cloudPay.closeOrder({
    subMchId: PAY.MCH_ID,
    outTradeNo: String(outTradeNo),
    nonceStr: nonce()
  }).catch(e => ({ errCodeDes: e.message }));
  return res || null;
}

// 申请退款（余额支付无需退款，直接加回余额即可）
async function refund(opt) {
  if (!PAY.ENABLED) throw new Error('支付未开启');
  return cloud.cloudPay.refund({
    subMchId: PAY.MCH_ID,
    outTradeNo: String(opt.outTradeNo),
    outRefundNo: String(opt.outRefundNo || opt.outTradeNo + 'R'),
    totalFee: toFee(opt.total),
    refundFee: toFee(opt.refund),
    nonceStr: nonce()
  });
}

module.exports = { PAY, nonce, toFee, friendly, unifiedOrder, queryOrder, closeOrder, refund, diagnose };

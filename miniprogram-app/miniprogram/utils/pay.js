// 支付统一入口：发起支付 → 调起微信收银台 → 轮询确认结果
// 服务端 pay.create 会判断是否需要调起微信：
//   settled=true  纯余额支付 / 模拟支付，已经到账，无需 requestPayment
//   payment       需要 wx.requestPayment(payment)
const api = require('./api');

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// 统一错误形状：{canceled, msg, raw}
// wx.cloud.callFunction 失败时抛的是 {errMsg, errCode}，没有 msg 字段，
// 旧逻辑会退化成「支付失败」丢掉全部信息，这里统一转成可读文案并保留原始对象
function normalize(e) {
  if (!e) return { msg: '支付失败（无错误信息）' };
  if (e.msg) return e;
  const text = e.errMsg || e.errmsg || e.message || '';
  if (/cancel/i.test(text)) return { canceled: true, msg: text };
  const code = e.errCode || e.errno || e.code;
  return {
    msg: (text || '支付失败（无错误信息）') + (code ? '（code ' + code + '）' : ''),
    raw: e
  };
}

// wx.requestPayment 回调风格 → Promise
function requestPay(payment) {
  return new Promise((resolve, reject) => {
    if (!payment) { reject({ canceled: true, msg: '缺少支付参数' }); return; }
    wx.requestPayment({
      timeStamp: payment.timeStamp || payment.timestamp,
      nonceStr: payment.nonceStr,
      package: payment.package,
      signType: payment.signType || 'MD5',
      paySign: payment.paySign,
      success: () => resolve(true),
      fail: e => {
        const msg = (e && (e.errMsg || e.errmsg)) || '';
        reject({
          canceled: /cancel/i.test(msg),
          msg: msg || ('收银台调用失败｜' + JSON.stringify(e || {})),
          raw: e
        });
      }
    });
  });
}

// 支付完成后确认：微信回调有延迟（通常 1~3 秒），这里轮询几次
function confirm(payNo, retry) {
  return api.call('pay.query', { payNo }).then(r => {
    if (r && r.status === '已支付') return r;
    if (retry <= 0) return { ok: false, pending: true, msg: '支付结果确认中，请稍后刷新' };
    return delay(800).then(() => confirm(payNo, retry - 1));
  });
}

/**
 * 发起支付
 * @param {Object} payload
 *   bizType   'order' | 'member' | 'recharge'
 *   no        订单号（bizType=order 时必填）
 *   useBalance 使用余额的金额（元，可选）
 *   pay       充值金额（bizType=recharge 时必填）
 * @returns {Promise<{ok:boolean, settled?:boolean, payNo?:string, amount?:number}>}
 */
function start(payload) {
  return api.call('pay.create', payload).catch(e => { throw normalize(e); }).then(res => {
    if (!res || res.ok === false) {
      const err = new Error((res && res.msg) || '发起支付失败');
      err.res = res;
      throw err;
    }
    if (res.settled) return res; // 无需调起微信
    return requestPay(res.payment).then(() => confirm(res.payNo, 4)).then(r => {
      if (r && r.pending) {
        const err = new Error(r.msg || '支付结果确认中');
        err.pending = true;
        err.payNo = res.payNo;
        throw err;
      }
      return Object.assign({}, res, { settled: true });
    });
  });
}

/**
 * 支付失败统一提示
 * toast 最多显示 7 个汉字，长错误（含微信原始报文）会被截断成「支付失败」看不出原因，
 * 所以超过 14 个字符改用弹窗 + 可复制，方便排查或截图发给客服。
 * @param {Object} e  pay.start 抛出的错误（{canceled, msg}）
 * @param {String} fallback 兜底标题，如「支付失败」
 */
function showError(e, fallback) {
  if (e && e.canceled) { wx.showToast({ title: '已取消支付', icon: 'none' }); return; }
  const title = fallback || '支付失败';
  const msg = (e && e.msg) || title;
  // 支付失败一律用弹窗：toast 只显示 7 个汉字，真机上根本看不出原因
  let detail = msg;
  try { if (e && e.raw) detail += '\n\n原始错误：' + JSON.stringify(e.raw); } catch (err) {}
  try { if (e && e.res) detail += '\n\n云端返回：' + JSON.stringify(e.res); } catch (err) {}
  console.error('[pay] 支付失败', e);
  if (detail.length <= 14) { wx.showToast({ title: detail, icon: 'none' }); return; }
  wx.showModal({
    title: title,
    content: detail.length > 800 ? detail.slice(0, 800) + '…' : detail,
    confirmText: '复制', cancelText: '关闭',
    success: r => { if (r.confirm) wx.setClipboardData({ data: detail }); }
  });
}

module.exports = { start, requestPay, confirm, showError };

// 设置密码：营销 / 会员 / 退单退款 保存前的二次确认
// 密码只在云端比对（云函数环境变量 managePwd），本地不存明文：
// 校验通过后拿到 5 分钟短期凭证（服务端 HMAC 签名），同类操作在有效期内免重复输入
const api = require('./api');

let token = '';
let expAt = 0;

function cached() { return !!token && Date.now() < expAt - 3000; }
function reset() { token = ''; expAt = 0; }

function verify(pwd) {
  return api.call('merchant.verifyPwd', { pwd }).then(r => {
    if (r && r.ok) {
      // skipped：云端没配 managePwd，服务端会跳过校验，这里也不留凭证
      if (r.skipped) {
        wx.showToast({ title: '未配置设置密码，本次直接保存', icon: 'none' });
        reset();
        return { token: '' };
      }
      token = r.token || '';
      expAt = r.exp || (Date.now() + 5 * 60 * 1000);
      return { token };
    }
    wx.showToast({ title: (r && r.msg) || '设置密码错误', icon: 'none' });
    return null;
  }).catch(() => {
    wx.showToast({ title: '网络异常，请重试', icon: 'none' });
    return null;
  });
}

// 页面没挂组件时的兜底：用系统弹窗输密码（明文，仅在组件缺失时走这里）
function askByModal(opts) {
  return new Promise(resolve => {
    wx.showModal({
      title: (opts && opts.title) || '输入设置密码',
      editable: true,
      placeholderText: '设置密码',
      success: r => resolve(r.confirm ? String(r.content || '').trim() : null),
      fail: () => resolve(null)
    });
  });
}

// 返回 Promise<{token} | null>；null = 取消或密码错误，调用方应直接中止本次保存
function confirm(ctx, opts) {
  if (cached()) return Promise.resolve({ token });
  const box = ctx && ctx.selectComponent ? ctx.selectComponent('#pwdDialog') : null;
  const ask = box && box.open ? box.open(opts || {}) : askByModal(opts);
  return ask.then(pwd => {
    if (!pwd) return null;
    return verify(pwd);
  });
}

module.exports = { confirm, reset };

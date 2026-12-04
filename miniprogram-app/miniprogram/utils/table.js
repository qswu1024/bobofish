// 桌号：堂食扫码点餐的「当前桌号」
// 来源两条：①扫桌码进入（小程序码 scene=t=A12 / 普通链接二维码 ?t=A12）
//          ②顾客在结算页手填
// 规则：桌号当天有效（隔天自动失效，避免昨天扫的桌号带到今天的订单上）；全局唯一，各页共享
const KEY = 'scanTable';
const MAX_LEN = 10;

// 规范化：全角转半角、去掉「桌/桌号/table/NO.」前缀、去空白与非法字符、统一大写、限长
// 商家打印的桌牌可能写「桌 A12」「A-12」「a12」，最终都归一到「A12」
function norm(v) {
  let s = String(v == null ? '' : v);
  s = s.replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
  s = s.replace(/^(桌号|桌位|桌子|桌|table|no\.?)\s*/i, '');
  s = s.replace(/\s+/g, '').replace(/[，,。.；;、:：]+$/g, '');
  s = s.replace(/[^0-9A-Za-z\u4e00-\u9fa5\-]/g, '');
  return s.slice(0, MAX_LEN).toUpperCase();
}

// ===== 批量录桌号：把商家填的一行文本拆成桌号数组 =====
// A1 → [A1]；A1-A12 → A1…A12；1-20 → 1…20；多个用逗号/顿号/分号/换行隔开
// 注意：普通空格不能当分隔符。以前按 /\s+/ 拆分，「A 1」「A 12」会被拆成 A 和 1
// （商家看着是 A1，实际建出「桌A」「桌1」两张桌，扫码也全乱），改为空格片段先合并再拆
const SEP = /[,，、;；\r\n\t]+/;
const RANGE = /^([A-Za-z\u4e00-\u9fa5]*)(\d{1,3})\s*[-~—－至]\s*(?:\1)?(\d{1,3})$/;
const MAX_BATCH = 50; // 防手误把 A1-A999 全建出来

function expandBatch(text) {
  const out = [];
  const push = v => {
    const n = norm(v);
    if (n && out.indexOf(n) < 0 && out.length < MAX_BATCH) out.push(n);
  };
  String(text == null ? '' : text)
    .replace(/\u3000/g, ' ')
    .split(SEP)
    .forEach(raw => {
      // 区间里的空格先收紧：「A1 - A12」「1 至 20」→ A1-A12 / 1至20
      const seg = String(raw).replace(/\s*([-~—－至])\s*/g, '$1').trim();
      if (!seg) return;
      // 剩下的空格按片段切，但「纯字母 + 纯数字」要合并回一个桌号（A 1 → A1、A 12 → A12）
      const parts = [];
      seg.split(/\s+/).filter(Boolean).forEach(p => {
        const prev = parts[parts.length - 1];
        if (prev !== undefined && /^[A-Za-z\u4e00-\u9fa5]{1,3}$/.test(prev) && /^\d{1,3}$/.test(p)) {
          parts[parts.length - 1] = prev + p;
        } else {
          parts.push(p);
        }
      });
      parts.forEach(one => {
        const m = one.match(RANGE);
        if (m) {
          let a = Number(m[2]), b = Number(m[3]);
          if (b < a) { const t = a; a = b; b = t; }
          if (b - a >= MAX_BATCH) b = a + MAX_BATCH - 1;
          for (let i = a; i <= b; i++) push(m[1] + i);
          return;
        }
        push(one);
      });
    });
  return out;
}

function todayStr() {
  const d = new Date();
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// 从启动/页面参数里解析桌号：
// options.query.scene —— 小程序码 scene，形如 "t=A12" 或 "A12"（可能被 URL 编码）
// options.query.t / table / tableNo —— 普通二维码或页面路径带参
// options.query.q —— 扫普通链接二维码时微信给的整条链接（如 https://x.cn/?t=A12）
function fromOptions(options) {
  const q = (options && options.query) || {};
  let raw = q.t || q.table || q.tableNo || q.scene || '';
  if (!raw && q.q) {
    try {
      const link = decodeURIComponent(q.q);
      const m = link.match(/[?&](?:t|table|tableNo|scene)=([^&#]+)/i);
      if (m) raw = m[1];
    } catch (e) { /* 非法编码忽略 */ }
  }
  if (typeof raw === 'string' && raw) {
    // scene 可能被二次编码（%3D 等），解一次；解不开就用原值
    try { raw = decodeURIComponent(raw); } catch (e) {}
    raw = String(raw).replace(/^t=/i, '');
  }
  return norm(raw);
}

// 保存当前桌号（source: scan 扫码带入 / manual 手填），返回规范化后的桌号
function save(no, source) {
  const v = norm(no);
  if (!v) return '';
  try {
    wx.setStorageSync(KEY, { no: v, date: todayStr(), ts: Date.now(), source: source || 'manual' });
  } catch (e) { /* storage 满了也不影响下单 */ }
  return v;
}

// 读取当前有效桌号：跨天视为无效并清掉
function current() {
  let v = null;
  try { v = wx.getStorageSync(KEY); } catch (e) { v = null; }
  if (!v || !v.no) return '';
  if (v.date !== todayStr()) { clear(); return ''; }
  return norm(v.no);
}

function source() {
  let v = null;
  try { v = wx.getStorageSync(KEY); } catch (e) { v = null; }
  return v && v.date === todayStr() ? (v.source || '') : '';
}

function clear() {
  try { wx.removeStorageSync(KEY); } catch (e) { /* ignore */ }
  if (typeof getApp === 'function') {
    const app = getApp();
    if (app && app.globalData) { app.globalData.tableNo = ''; app.globalData.tableSource = ''; }
  }
}

module.exports = { norm, expandBatch, fromOptions, save, current, source, clear, MAX_LEN };

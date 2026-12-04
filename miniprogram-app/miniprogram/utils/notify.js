// 未处理订单提醒：店长 / 店员「打开小程序」就会收到，不再限于商家后台页面
//   · 有「待接单」订单：立刻提醒一次，之后每 1 分钟提醒一次，直到订单被接单
//   · 每次提醒 = 提示音连播两遍 + 顶部文字提示「有 N 个订单待接单」
//   · 小程序切后台、身份不是店长/店员时自动停止，不白耗流量与电量
// 身份以云端 user.login / order.pending 为准（openid 在 superman / staff 名单里才算商家）
const api = require('./api');

const SRC = '/audio/new-order.mp3';
const INTERVAL = 60 * 1000; // 每 1 分钟提醒一次
const GAP = 5000;           // 页面间来回切换时，5 秒内不重复查询

let audio = null;      // InnerAudioContext 单例
let timer = null;      // 轮询句柄
let speaking = false;  // 本轮是否正在播放（防重入）
let played = 0;        // 本轮已播放遍数（0→第一遍，1→第二遍）
let booted = false;    // 是否已确认商家身份（店长 / 店员）
let lastCheck = 0;     // 上次查询时间戳
let pending = 0;       // 最近一次查到的待接单数量
let seq = 0;           // 播报轮次（兜底定时器只认自己那一轮，别误清下一轮）

function ensureAudio() {
  if (audio) return audio;
  audio = wx.createInnerAudioContext();
  audio.src = SRC;
  audio.obeyMuteSwitch = false; // 手机静音时仍播报，避免漏单
  audio.onEnded(() => {
    // speaking=false 说明这一轮已经被 stop()（切后台 / 订单已处理），不要再补第二遍
    if (played < 1 && speaking) {
      played++;
      setTimeout(() => {
        if (!speaking) return;
        try { audio.play(); } catch (e) {} // 紧接着播第二遍
      }, 400);
    } else {
      speaking = false;
    }
  });
  audio.onError(() => { speaking = false; });
  return audio;
}

// 连续播报两次
function speakTwice() {
  if (speaking) return;
  const a = ensureAudio();
  const my = ++seq;
  speaking = true;
  played = 0;
  try { a.seek(0); } catch (e) {}
  a.play();
  // 兜底：onEnded 异常未触发时 10 秒后释放标记，避免下一分钟因 speaking 卡住不再播报
  setTimeout(() => { if (my === seq) speaking = false; }, 10000);
}

// 接口返回 → 待接单数量
//   无商家权限 → -1，直接停掉提醒（身份被移出名单）
//   云函数还没更新 / 网络异常 → -2，下一分钟再试（不能因为一次失败就再也不提醒）
function pendingOf(r) {
  if (!r) return -2;
  if (r.ok === false) return /权限/.test(String(r.msg || '')) ? -1 : -2;
  const n = Math.floor(Number(r.pending));
  return isFinite(n) && n > 0 ? n : 0;
}
function tipOf(n) { return '有 ' + n + ' 个订单待接单'; }

function check() {
  return api.call('order.pending').then(pendingOf).catch(() => -2);
}

function remind(n) {
  pending = n;
  speakTwice();
  try { wx.showToast({ title: tipOf(n), icon: 'none', duration: 2000 }); } catch (e) {}
}

// 查一次：有未处理订单就提醒（两遍），没有就安静等着下一分钟
function round() {
  if (!booted) { stop(); return; }
  lastCheck = Date.now();
  check().then(n => {
    if (n === -1) { booted = false; pending = 0; stop(); return; } // 身份不对（被移出名单）：静默停止
    if (n > 0) remind(n);
    else pending = 0;
  });
}

function start() {
  if (!booted || timer) return;
  round();                       // 打开小程序立即提醒一次，不用等一分钟
  timer = setInterval(round, INTERVAL);
}

// 停止计时与播报（切后台 / 退出商家身份）
function stop() {
  if (timer) { clearInterval(timer); timer = null; }
  seq++;            // 作废上一轮的兜底定时器
  speaking = false;
  if (audio) { try { audio.stop(); } catch (e) {} }
}

// 云端角色下发：owner / staff 开启全局提醒；空字符串（普通顾客）关闭
function setRole(role) {
  booted = role === 'owner' || role === 'staff';
  if (!booted) { pending = 0; stop(); return; }
  start();
}

// 启动时先按本机已登录的商家身份挂上提醒，等 user.login 回包再用云端角色纠正
// （否则要等登录接口返回才响第一声，容易漏掉刚进店的那一单）
function boot() {
  let logged = false;
  try { logged = !!wx.getStorageSync('merchantLogged'); } catch (e) { logged = false; }
  if (!logged) return false;
  booted = true;
  start();
  return true;
}

// 小程序切后台：停掉计时（iOS 后台本来也会挂起，这里主动释放）
function suspend() { stop(); }
// 回到前台：恢复了商家身份就重新开始，进入即查询、有单立即提醒
function resume() { if (booted) start(); }

// 商家端页面 onShow 调用：强制同步一次（默认 5 秒节流，避免页面来回切重复请求）
function sync(force) {
  if (!booted) {
    let logged = false;
    try { logged = !!wx.getStorageSync('merchantLogged'); } catch (e) { logged = false; }
    if (!logged) { stop(); return; }
    booted = true;
  }
  if (!timer) { start(); return; }
  if (force || Date.now() - lastCheck >= GAP) round();
}

function status() { return { booted, pending, timing: !!timer, speaking }; }

module.exports = {
  SRC, INTERVAL, GAP,
  setRole, boot, suspend, resume, sync, start, stop, speakTwice,
  pendingOf, tipOf, status
};

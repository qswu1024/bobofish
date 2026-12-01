// 商家端新订单语音播报：存在「待接单」订单时，每隔1分钟连续播报两次提示音
// 音频文件预生成于 /audio/new-order.mp3（edge-tts zh-CN-YunxiNeural）
const api = require('./api');

const SRC = '/audio/new-order.mp3';
const INTERVAL = 60 * 1000; // 1分钟

let audio = null;      // InnerAudioContext 单例
let timer = null;      // 定时轮询句柄
let speaking = false;  // 本轮是否正在播放（防重入）
let played = 0;        // 本轮已播放遍数（0→第一遍，1→第二遍）
let lastSync = 0;      // sync 节流时间戳

function ensureAudio() {
  if (audio) return audio;
  audio = wx.createInnerAudioContext();
  audio.src = SRC;
  audio.obeyMuteSwitch = false; // 手机静音时仍播报，避免漏单
  audio.onEnded(() => {
    if (played < 1) {
      played++;
      setTimeout(() => { try { audio.play(); } catch (e) {} }, 400); // 紧接着播第二遍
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
  speaking = true;
  played = 0;
  try { a.seek(0); } catch (e) {}
  a.play();
  // 兜底：onEnded 异常未触发时 10 秒后释放标记，避免卡死
  setTimeout(() => { if (speaking && played < 2) speaking = false; }, 10000);
}

// 当前是否停留在商家端页面（离开商家端自动停止播报）
function inMerchant() {
  const pages = getCurrentPages();
  const cur = pages[pages.length - 1];
  return !!(cur && cur.route && cur.route.indexOf('pages/merchant/') === 0);
}

function hasPending() {
  return api.call('order.merchantList').then(r =>
    ((r && r.orders) || []).some(o => o.status === '待接单')
  ).catch(() => false);
}

// 每1分钟复核：仍在商家端且有未处理订单则播报，否则停止
function tick() {
  if (!inMerchant()) { stop(); return; }
  hasPending().then(pending => { if (pending) speakTwice(); else stop(); });
}

function start() {
  if (timer) return;
  speakTwice();                 // 发现新订单立即播报一次（两遍）
  timer = setInterval(tick, INTERVAL);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
  speaking = false;
  if (audio) { try { audio.stop(); } catch (e) {} }
}

// 商家端页面 onShow 调用：有未处理订单则启动定时播报，无则停止（5秒内不重复请求）
function sync(force) {
  if (!wx.getStorageSync('merchantLogged')) { stop(); return; }
  const now = Date.now();
  if (!force && now - lastSync < 5000) return;
  lastSync = now;
  hasPending().then(pending => { if (pending) start(); else stop(); });
}

module.exports = { sync, start, stop, speakTwice, INTERVAL, SRC };

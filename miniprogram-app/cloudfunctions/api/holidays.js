/* 节假日日历：新人券在这些日期不可用
   ------------------------------------------------------------------
   本文件在小程序端（miniprogram/utils/holidays.js）与云函数
   （cloudfunctions/api/holidays.js）各存一份，两份内容必须完全一致
   （tests/run-tests.js 有逐日一致性校验），改一份就同步另一份。

   拦截两类日期：
     1) 法定节假日 —— 按国务院办公厅公布的「放假调休」安排整段拦截（含调休拼出来的连休日），
        不是只拦法定那几天：商家说的「节假日别用券」指的是客流高峰那几天；
     2) 情人节 2/14、圣诞节 12/25 —— 公历固定，任何年份都拦。

   维护：每年 11 月国务院公布次年安排后，照抄通知里的起止日期往 LEGAL 里补一年即可。
        表里没有的年份走 fallbackOf 兜底：元旦 / 春节（除夕~初六）/ 劳动节 / 国庆
        + 情人节、圣诞节；清明 / 端午 / 中秋 只能靠补表，别忘了一年补一次。
*/

// 法定节假日放假调休安排：from ~ to 闭区间（含调休连休日），日期均为门店当地自然日
const LEGAL = {
  2025: [
    { name: '元旦', from: '2025-01-01', to: '2025-01-01' },
    { name: '春节', from: '2025-01-28', to: '2025-02-04' },
    { name: '清明节', from: '2025-04-04', to: '2025-04-06' },
    { name: '劳动节', from: '2025-05-01', to: '2025-05-05' },
    { name: '端午节', from: '2025-05-31', to: '2025-06-02' },
    { name: '国庆节', from: '2025-10-01', to: '2025-10-08' } // 2025 中秋与国庆连休
  ],
  2026: [
    { name: '元旦', from: '2026-01-01', to: '2026-01-03' },
    { name: '春节', from: '2026-02-15', to: '2026-02-23' },
    { name: '清明节', from: '2026-04-04', to: '2026-04-06' },
    { name: '劳动节', from: '2026-05-01', to: '2026-05-05' },
    { name: '端午节', from: '2026-06-19', to: '2026-06-21' },
    { name: '中秋节', from: '2026-09-25', to: '2026-09-27' },
    { name: '国庆节', from: '2026-10-01', to: '2026-10-07' }
  ],
  2027: [
    { name: '元旦', from: '2027-01-01', to: '2027-01-03' },
    { name: '春节', from: '2027-02-05', to: '2027-02-13' },
    { name: '清明节', from: '2027-04-03', to: '2027-04-05' },
    { name: '劳动节', from: '2027-05-01', to: '2027-05-05' },
    { name: '端午节', from: '2027-06-09', to: '2027-06-09' },
    { name: '中秋节', from: '2027-09-15', to: '2027-09-15' },
    { name: '国庆节', from: '2027-10-01', to: '2027-10-07' }
  ]
};

// 春节（正月初一）日期：只给 LEGAL 里没覆盖的年份兜底，除夕 = 前一天
const SPRING = {
  2024: '2024-02-10', 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06',
  2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03', 2031: '2031-01-23',
  2032: '2032-02-11', 2033: '2033-01-31', 2034: '2034-02-19', 2035: '2035-02-08'
};

// 公历固定的两个洋节：与年份无关，直接按月日拦
const FIXED = [
  { md: '02-14', name: '情人节' },
  { md: '12-25', name: '圣诞节' }
];

// 给顾客看的统一话术（券说明、结算提示、后台设置页都用这一套，避免各页说法不一）
const RULE_SCOPE = '法定节假日、情人节（2/14）、圣诞节（12/25）';
const RULE_TEXT = RULE_SCOPE + '不可用';

const pad2 = n => (n < 10 ? '0' + n : '' + n);
const toDate = s => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
};
const toStr = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
function addDays(day, n) {
  const d = toDate(day);
  if (!d) return '';
  d.setDate(d.getDate() + n);
  return toStr(d);
}

// 表里没有的年份：只兜底最容易踩的几天，清明/端午/中秋要靠补表
function fallbackOf(day) {
  const md = day.slice(5);
  if (md === '01-01') return '元旦';
  const spring = SPRING[Number(day.slice(0, 4))];
  if (spring && day >= addDays(spring, -1) && day <= addDays(spring, 6)) return '春节';
  if (md >= '05-01' && md <= '05-05') return '劳动节';
  if (md >= '10-01' && md <= '10-07') return '国庆节';
  return '';
}

function legalOf(day) {
  const list = LEGAL[Number(day.slice(0, 4))];
  if (!list) return fallbackOf(day);
  const hit = list.find(h => day >= h.from && day <= h.to);
  return hit ? hit.name : '';
}

/* 主入口：返回今天的节日/假期名（'' = 可以正常用新人券）
   入参 'YYYY-MM-DD'；格式不对一律按「不是节假日」处理，宁可放行也不误伤 */
function blockOf(day) {
  const d = String(day || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const fixed = FIXED.find(f => d.slice(5) === f.md);
  if (fixed) return fixed.name;
  return legalOf(d);
}

module.exports = { blockOf, addDays, RULE_TEXT, RULE_SCOPE, LEGAL, SPRING };

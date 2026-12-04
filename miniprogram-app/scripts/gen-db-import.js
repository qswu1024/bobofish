/**
 * 云开发集合导入文件生成脚本
 * ============================================
 * 把 cloudfunctions/api/seed.js 中的种子数据导出为
 * 微信云开发控制台「数据库 → 导入」可直接使用的 JSON Lines 文件
 * （每行一条记录，UTF-8 编码，支持 _id 固定主键）。
 *
 * 用法：
 *   node scripts/gen-db-import.js
 * 产物：
 *   db-import/<集合名>.json
 *
 * 使用方式二选一：
 *   方式A（推荐）：无需本脚本 —— 直接调用云函数 init 自动建集合+导入种子：
 *     开发者工具 → 云开发 → 云函数 → api → 测试 → { "action": "init" }
 *   方式B：本脚本导出后，在云开发控制台手动导入：
 *     1. 控制台 → 数据库 → 新建集合（名称与文件名一致，共 17 个）
 *     2. 集合详情 → 导入 → 选择对应 .json 文件 → 冲突处理选「Insert」
 *     3. settings.json 含固定 _id（store/rules），导入后主键不变
 */
const fs = require('fs');
const path = require('path');

const seed = require('../cloudfunctions/api/seed.js');

// 与 cloudfunctions/api/index.js 中 COL 保持一致
const ALL_COLLECTIONS = [
  'settings', 'users', 'guodi', 'zones', 'drinks', 'packs', 'banners', 'notices', 'extras',
  'orders', 'pointlogs', 'rechargelogs', 'invites', 'addresses', 'balancelogs'
];

const outDir = path.join(__dirname, '..', 'db-import');
fs.mkdirSync(outDir, { recursive: true });

console.log('导出目录：' + outDir + '\n');
for (const col of ALL_COLLECTIONS) {
  const docs = seed[col] || [];
  const file = path.join(outDir, col + '.json');
  if (docs.length) {
    const body = docs.map(d => JSON.stringify(d)).join('\n') + '\n';
    fs.writeFileSync(file, body, 'utf8');
    console.log('  ✓ ' + col.padEnd(14) + ' ' + String(docs.length).padStart(3) + ' 条 → ' + col + '.json');
  } else {
    // 无种子数据的业务集合（运行时产生）：删除旧文件只提示建集合
    if (fs.existsSync(file)) fs.unlinkSync(file);
    console.log('  · ' + col.padEnd(14) + '   0 条（无需导入，控制台建空集合即可）');
  }
}
console.log('\n完成。控制台导入步骤见文件头注释或 docs/02-部署与说明.md 第三节。');

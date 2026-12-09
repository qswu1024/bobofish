// 初始种子数据：部署后调用云函数 api（action=init）写入
// 图片使用小程序包内本地图片（images/ 目录），商家端可随时改文案价格

module.exports = {
  settings: [
    { _id: 'store', open: true, hours: '10:00 - 21:30', minOrder: 20, deliveryFee: 0, packBigFee: 2, packRiceFee: 1, phone: '13882709647', addr: 'HMC华茂中心 F1', notice: '今日鲜鱼已到店！霸王辣啵啵鱼第二份锅底半价，欢迎下单～' },
    { _id: 'rules', earnPerYuan: 1, pointsPerYuan: 20, maxDeductRatio: 50, newUserCoupon: 10, nbDineAmt: 10, nbPickAmt: 10, nbDeliverAmt: 10, nbDineDays: 30, nbPickDays: 30, nbDeliverDays: 30, inviteReward: 5, discount: 88, maxOff: 5, fee: 8, mon: 3, wed: 5, rcOn: true, rcTiers: [{ r: 100, g: 6 }, { r: 200, g: 15 }, { r: 300, g: 25 }] }
  ],
  guodi: [
    { id: 'g1', name: '霸王辣啵啵鱼', price: 23, sub: '招牌必点 · 鲜辣入魂', intro: '霸王辣锅底料包 200g · 无骨龙利鱼片 250g', hot: true, status: 'on', sort: 1, img: '/images/base/霸王辣啵啵鱼.jpg' },
    { id: 'g2', name: '香辣啵啵鱼', price: 19, sub: '香辣浓郁 · 经典口味', intro: '香辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 2, img: '/images/base/香辣啵啵鱼.jpg' },
    { id: 'g3', name: '川味火锅', price: 23, sub: '川味麻辣 · 好滋味', intro: '川味麻辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 3, img: '/images/base/川味啵啵鱼.jpg' },
    { id: 'g4', name: '酱香啵啵鱼', price: 24, sub: '酱香浓郁 · 老少皆宜', intro: '酱香锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 4, img: '/images/base/酱香啵啵鱼.jpg' },
    { id: 'g5', name: '酸菜辣啵啵鱼', price: 27, sub: '酸辣爽口 · 够味', intro: '酸菜辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 5, img: '/images/base/酸菜辣啵啵鱼.jpg' },
    { id: 'g6', name: '泡椒啵啵鱼', price: 23, sub: '鲜酸开胃 · 泡椒香', intro: '泡椒锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 6, img: '/images/base/泡椒啵啵鱼.jpg' },
    { id: 'g7', name: '藤椒啵啵鱼', price: 26, sub: '藤椒麻香 · 够劲爽', intro: '藤椒锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 7, img: '/images/base/藤椒啵啵鱼.jpg' },
    { id: 'g8', name: '番茄辣啵啵鱼', price: 27, sub: '酸甜浓郁 · 不辣', intro: '番茄辣锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 8, img: '/images/base/番茄辣啵啵鱼.jpg' },
    { id: 'g9', name: '咖喱啵啵鱼', price: 26, sub: '浓香咖喱 · 好滋味', intro: '咖喱锅底料包 200g · 无骨龙利鱼片 250g', status: 'on', sort: 9, img: '/images/base/咖喱啵啵鱼.jpg' }
  ],
  zones: [
    { zone: 2, price: 2, ico: '🥬', items: ['小白菜', '生菜', '油麦菜', '娃娃菜', '黄豆芽', '冬瓜', '南瓜', '粉丝', '宽粉', '兰花干', '年糕', '老豆腐', '腐竹', '花菜', '豆泡', '魔芋', '土豆', '土豆粉', '方便面'].map(n => ({ name: n, soldout: false })) },
    { zone: 3, price: 3, ico: '🥔', items: ['藕片', '香菇', '虾饺', '西兰花', '平菇', '火腿', '山药', '油豆皮', '千张', '豆干', '黄花', '干豇豆', '鸡蛋豆腐', '金针菇', '海鲜菇', '木耳', '小油条', '黄素毛肚'].map(n => ({ name: n, soldout: false })) },
    { zone: 4, price: 4, ico: '🍄', items: ['包心鱼丸', '午餐肉', '培根', '小酥肉', '广味香肠', '撒尿牛丸', '水晶包', '海带丝', '炸丸子', '炸蛋', '腰花肠', '藕盒', '虾丸', '蟹柳', '鱼豆腐', '鹌鹑蛋', '黄金蛋饺'].map(n => ({ name: n, soldout: false })) },
    { zone: 10, price: 10, ico: '🥩', items: ['千层肚', '卤肥肠', '奥尔良鸡排', '嫩牛肉', '虾滑', '麻辣肉片'].map(n => ({ name: n, soldout: false })) }
  ],
  drinks: [
    { id: 'd1', name: '可口可乐', price: 4, ico: '🥤', status: 'on' },
    { id: 'd2', name: '雪碧', price: 4, ico: '🍶', status: 'on' },
    { id: 'd3', name: '芬达', price: 4, ico: '🍹', status: 'on' },
    { id: 'd4', name: '醒目苹果味', price: 4, ico: '🍏', status: 'on' },
    { id: 'd5', name: '矿泉水', price: 3, ico: '💧', status: 'on' }
  ],
  // 主食 / 打包盒：锅底自带 2 人份主食，这里是「额外加购」和打包用的盒子
  // cat 决定点餐页归到「主食」还是「打包盒」分类；unit 显示在价格后面（份 / 个）
  extras: [
    { id: 'x1', cat: '主食', name: '米饭', price: 2, unit: '份', ico: '🍚', status: 'on', soldout: false, sort: 1 },
    { id: 'x2', cat: '打包盒', name: '啵啵鱼大号打包盒', price: 2, unit: '个', ico: '📦', status: 'on', soldout: false, sort: 2 },
    { id: 'x3', cat: '打包盒', name: '打包盒', price: 1, unit: '个', ico: '🥡', status: 'on', soldout: false, sort: 3 }
  ],
  packs: [
    { id: 'p1', name: '第二份锅底半价 · 双锅盛宴', tag: '', desc: '任意锅底×2 · 4人份主食任选', price: 39.9, orig: 54, calc: { pot: 2, sides: [], drinks: 0 }, detail: ['任意锅底 ×2（第二份锅底半价）', '4人份主食任选（米饭/馒头自由组合）', '砂锅现做'], img: '/images/base/p1-shuangguo.png' },
    { id: 'p2', name: '单人尝鲜套餐', tag: '', desc: '香辣锅底 · 2元素菜×2 · 主食1人份', price: 18.8, orig: 23, calc: { pot: 1, potFixed: true, sides: [[2, 2]], drinks: 0 }, detail: ['香辣啵啵鱼锅底', '2 元区素菜 ×2', '主食 1 人份任选（米饭/馒头）'], img: '/images/base/p2-danren.png' },
    { id: 'p3', name: '家庭欢享4人餐', tag: '立省14元', desc: '任意锅底×2 · 10元区配菜×3 · 饮料×4', price: 86, orig: 100, calc: { pot: 2, sides: [[10, 3]], drinks: 4 }, detail: ['任意锅底 ×2（各含2人主食）', '10元区配菜 ×3（肥牛卷/虾滑等任选）', '饮料 ×4'] },
    { id: 'p4', name: '闺蜜双人餐', tag: '人气TOP1', desc: '任意锅底×1 · 4元区配菜×4 · 饮料×2', price: 42, orig: 51, calc: { pot: 1, sides: [[4, 4]], drinks: 2 }, detail: ['任意锅底 ×1（含2人主食）', '4元区配菜 ×4（虾饺/藕片/山药等任选）', '饮料 ×2'] },
    { id: 'p5', name: '兄弟聚会4人餐', tag: '聚会首选', desc: '任意锅底×2 · 10元区×4 · 4元区×4 · 饮料×4', price: 99, orig: 126, calc: { pot: 2, sides: [[10, 4], [4, 4]], drinks: 4 }, detail: ['任意锅底 ×2（各含2人主食）', '10元区配菜 ×4（肥牛卷/毛肚等任选）', '4元区配菜 ×4', '饮料 ×4'] },
    { id: 'p6', name: '全家福3人餐', tag: '老少皆宜', desc: '任意锅底×1 · 3元区×4 · 4元区×4 · 饮料×3', price: 55, orig: 67, calc: { pot: 1, sides: [[3, 4], [4, 4]], drinks: 3 }, detail: ['任意锅底 ×1（含2人主食）', '3元区配菜 ×4', '4元区配菜 ×4', '饮料 ×3'] }
  ],
  banners: [
    { cap: '招牌 · 霸王辣啵啵鱼', sub: '鲜辣入魂 · 含2人主食 23.00元/锅', img: '/images/base/霸王辣啵啵鱼.jpg', sort: 1, link: 'coupons' },
    { cap: '番茄辣啵啵鱼 · 酸甜不辣', sub: '老人小孩都爱吃', img: '/images/base/番茄辣啵啵鱼.jpg', sort: 2, link: 'recharge' },
    { cap: '自选配菜柜 · 分区计价', sub: '2/3/4/10 元 · 按份自选', img: '/images/base/all.jpg', sort: 3, link: 'menu' }
  ],
  notices: [
    { title: '门店最新公告', time: '今日', content: '今日鲜鱼已到店！霸王辣啵啵鱼第二份锅底半价，欢迎下单～' },
    { title: '每周会员日 · 周一/周三', time: '长期有效', content: '每周一会员可免费带走 3.00元 配菜或饮料；每周三免费带走 5.00元 配菜或饮料。结算时自动抵扣，无需领券。' },
    { title: '充值优惠进行中', time: '长期有效', content: '充 100 送 6、充 200 送 15、充 300 送 25，充值金额即时到账、长期有效。' },
    { title: '邀请好友 · 双方有礼', time: '长期有效', content: '好友通过您的专属邀请码完成首单：好友得 10.00元新人券 ×3（堂食/自取/外送各一张，领取后1个月内有效），您得 100 积分。' }
  ]
};

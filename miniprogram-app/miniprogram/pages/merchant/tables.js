// 商家桌码管理：录入桌号 → 生成小程序码（scene=t=桌号）→ 保存到相册打印贴桌
// 顾客扫码后：App.captureTable 识别桌号 → 点餐/结算自动带桌号 → 订单进商家端显示「桌 A12」
const api = require('../../utils/api');
const table = require('../../utils/table');
const nav = require('./nav');

// 批量解析统一放 utils/table.js（expandBatch）：A1 → [A1]；A1-A12 → A1…A12；1-20 → 1…20
// 分隔符只认逗号/顿号/分号/换行，空格不拆（否则「A 1」会被拆成 A 和 1 两张桌）

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/tables',
    tables: [], input: '', loading: true, err: '', errPerm: false, busy: ''
  }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/tables' });
    this.load();
  },
  load() {
    this.setData({ loading: true, err: '', errPerm: false });
    api.call('table.list').then(r => {
      if (r && r.ok === false) {
        const msg = r.msg || '无商家权限';
        this.setData({ loading: false, tables: [], err: msg, errPerm: /权限|superman/i.test(msg) });
        return;
      }
      this.setData({ loading: false, tables: (r && r.tables) || [] });
    }).catch(e => this.setData({ loading: false, err: (e && (e.msg || e.errMsg || e.message)) || '加载失败，请重试' }));
  },
  onInput(e) { this.setData({ input: e.detail.value }); },
  add() {
    const list = table.expandBatch(this.data.input);
    if (!list.length) { wx.showToast({ title: '请先填写桌号，如 A1', icon: 'none' }); return; }
    api.call('table.save', { numbers: list }).then(r => {
      if (r && r.ok === false) { wx.showToast({ title: r.msg || '添加失败', icon: 'none' }); return; }
      const added = (r && r.added) || [];
      const skipped = (r && r.skipped) || [];
      this.setData({ input: '' });
      this.load();
      wx.showToast({
        title: added.length ? '已添加 ' + added.length + ' 桌' + (skipped.length ? '，' + skipped.length + ' 个已存在' : '') : '桌号已存在',
        icon: 'none'
      });
    }).catch(() => wx.showToast({ title: '网络异常，请重试', icon: 'none' }));
  },
  // 生成某桌的小程序码（已生成过会直接复用云端 fileID）
  // withData=true 时云函数把图片内容也一起回传，前端直接写本地文件，不必再下载云存储
  genOne(no, withData) {
    return api.call('table.qrcode', { no, withData: withData !== false }).then(r => {
      if (r && r.ok === false) throw new Error(r.msg || '生成失败');
      return r;
    });
  },
  gen(e) {
    const no = e.currentTarget.dataset.no;
    if (this.data.busy) return;
    this.setData({ busy: no });
    wx.showLoading({ title: '生成中', mask: true });
    const finish = () => {
      wx.hideLoading(); this.setData({ busy: '' }); this.load();
      wx.showToast({ title: '桌 ' + no + ' 桌码已生成', icon: 'none' });
    };
    this.genOne(no, true).then(r => {
      if (!r || !r.base64) { finish(); return; }
      // 顺手落到本地：生成后立刻点预览不用再等一次取图
      this.writeLocal(no, r.base64).then(p => { (this._qr || (this._qr = {}))[no] = p; }).catch(() => {}).then(finish);
    }).catch(err => {
      wx.hideLoading(); this.setData({ busy: '' });
      wx.showModal({ title: '生成失败', content: (err && err.message) || '请稍后重试', showCancel: false });
    });
  },
  // 一键补生成：只处理还没有码的桌子，逐张生成（小程序码接口有频率限制，不要并发）
  genAll() {
    if (this.data.busy) return;
    const todo = (this.data.tables || []).filter(t => !t.qrFileID);
    if (!todo.length) { wx.showToast({ title: '所有桌号都已生成', icon: 'none' }); return; }
    let done = 0;
    const step = () => {
      if (done >= todo.length) {
        wx.hideLoading(); this.setData({ busy: '' }); this.load();
        wx.showToast({ title: '已生成 ' + done + ' 张桌码', icon: 'none' });
        return;
      }
      const t = todo[done];
      wx.showLoading({ title: '生成 ' + (done + 1) + '/' + todo.length, mask: true });
      this.setData({ busy: t.no });
      // 批量只要 fileID，不回图片内容（几十张一起回传会拖慢响应）
      this.genOne(t.no, false).then(() => { done++; step(); }).catch(err => {
        wx.hideLoading(); this.setData({ busy: '' }); this.load();
        wx.showModal({ title: '生成中断', content: '桌 ' + t.no + '：' + ((err && err.message) || '生成失败'), showCancel: false });
      });
    };
    step();
  },
  // ===== 取图：预览和保存都要先有一张本地图 =====
  // 优先级：内存缓存 → 云函数回传的 base64 写本地文件 → wx.cloud.downloadFile 兜底
  // 之所以不走 downloadFile 优先：云函数上传的图片没有 openid 归属，云存储权限一收紧就下不动，
  // 表现就是「预览空白 / 保存失败」，而 base64 这条路完全绕开存储权限
  writeLocal(no, base64) {
    return new Promise((resolve, reject) => {
      const filePath = wx.env.USER_DATA_PATH + '/table_' + no + '.png';
      wx.getFileSystemManager().writeFile({
        filePath, data: base64, encoding: 'base64',
        success: () => resolve(filePath),
        fail: e => reject(new Error('图片写入失败：' + ((e && e.errMsg) || '未知错误')))
      });
    });
  },
  downloadLocal(fileID) {
    return new Promise((resolve, reject) => {
      if (!fileID) { reject(new Error('该桌还没有生成桌码')); return; }
      wx.cloud.downloadFile({ fileID })
        .then(r => resolve(r.tempFilePath))
        .catch(e => reject(new Error('图片下载失败：' + ((e && (e.errMsg || e.message)) || '请检查云存储读权限'))));
    });
  },
  ensureLocal(no) {
    const cache = this._qr || (this._qr = {});
    if (cache[no]) return Promise.resolve(cache[no]);
    const keep = p => { cache[no] = p; return p; };
    return this.genOne(no, true).then(r => {
      if (r && r.base64) return this.writeLocal(no, r.base64).then(keep);
      return this.downloadLocal(r && r.fileID).then(keep);
    });
  },
  preview(e) {
    const no = e.currentTarget.dataset.no;
    wx.showLoading({ title: '加载中', mask: true });
    this.ensureLocal(no).then(p => {
      wx.hideLoading();
      wx.previewImage({ urls: [p], current: p });
    }).catch(err => {
      wx.hideLoading();
      wx.showModal({ title: '预览失败', content: (err && err.message) || '请稍后重试', showCancel: false });
    });
  },
  save(e) {
    const no = e.currentTarget.dataset.no;
    if (this.data.busy) return;
    this.setData({ busy: no });
    wx.showLoading({ title: '准备图片', mask: true });
    this.ensureLocal(no).then(p => {
      wx.hideLoading(); this.setData({ busy: '' });
      wx.saveImageToPhotosAlbum({
        filePath: p,
        success: () => wx.showModal({
          title: '已保存到相册',
          content: '桌 ' + no + ' 的桌码已保存，可直接打印（建议 A6/桌牌尺寸，加一句「微信扫码点餐」）',
          showCancel: false
        }),
        fail: err => {
          const msg = String((err && err.errMsg) || '');
          if (/auth|authorize|deny/i.test(msg)) {
            wx.showModal({
              title: '需要相册权限', content: '保存图片需要「添加到相册」权限，去设置里打开后再保存',
              confirmText: '去设置', success: r => { if (r.confirm) wx.openSetting(); }
            });
          } else {
            wx.showModal({ title: '保存失败', content: msg || '请稍后重试', showCancel: false });
          }
        }
      });
    }).catch(err => {
      wx.hideLoading(); this.setData({ busy: '' });
      wx.showModal({ title: '保存失败', content: (err && err.message) || '请稍后重试', showCancel: false });
    });
  },
  del(e) {
    const no = e.currentTarget.dataset.no;
    wx.showModal({
      title: '删除桌号 ' + no,
      content: '删除后该桌码立即失效，已打印的桌牌需要重新生成',
      confirmText: '删除', confirmColor: '#e4393c',
      success: r => {
        if (!r.confirm) return;
        api.call('table.remove', { no }).then(() => {
          if (this._qr) delete this._qr[no]; // 本地缓存的图一起清掉，避免删了还能预览
          this.load(); wx.showToast({ title: '已删除', icon: 'none' });
        });
      }
    });
  }
}));

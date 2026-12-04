// 店员管理：店长在小程序内添加 / 停用 / 删除店员
// 店员权限固定为「订单 / 菜品 / 配菜柜」，云端每个管理接口仍按 openid 现算，端内只做展示与入口
const api = require('../../utils/api');
const pwd = require('../../utils/pwd');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/staff',
    list: [], env: [], loading: true, busy: false,
    phone: '', name: ''
  }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/staff' });
    this.load();
  },
  load() {
    this.setData({ loading: true });
    api.call('staff.list').then(r => {
      if (r && r.ok === false) {
        this.setData({ loading: false });
        wx.showToast({ title: r.msg || '加载失败', icon: 'none' });
        return;
      }
      this.setData({ list: (r && r.list) || [], env: (r && r.env) || [], loading: false });
    }).catch(() => this.setData({ loading: false }));
  },
  fPhone(e) { this.setData({ phone: e.detail.value }); },
  fName(e) { this.setData({ name: e.detail.value }); },

  // 添加：手机号必填，姓名选填
  add() {
    if (this.data.busy) return;
    const phone = String(this.data.phone || '').replace(/\D/g, '');
    if (!/^1\d{10}$/.test(phone)) {
      wx.showToast({ title: '请填写 11 位手机号', icon: 'none' });
      return;
    }
    // 先本地查重，省一次白输密码
    if ((this.data.list || []).some(x => x.phone === phone)) {
      wx.showToast({ title: '该手机号已在店员列表里', icon: 'none' });
      return;
    }
    this.write({ phone, name: String(this.data.name || '').trim() });
  },
  // 点姓名：改备注（手机号不变，避免误改后店员直接掉权限）
  rename(e) {
    const s = this.data.list[e.currentTarget.dataset.i];
    if (!s) return;
    wx.showModal({
      title: '备注姓名',
      editable: true,
      placeholderText: '最多 12 个字，如 小王',
      content: s.name || '',
      success: m => {
        if (!m.confirm) return;
        const name = String(m.content || '').trim();
        // 空值不当成「清空备注」：弹窗里直接点确定不该把名字抹掉
        if (!name) { wx.showToast({ title: '备注名不能为空', icon: 'none' }); return; }
        if (name === (s.name || '')) return;
        this.write({ _id: s._id, phone: s.phone, name });
      }
    });
  },
  write(payload) {
    if (this.data.busy) return;
    this.setData({ busy: true });
    pwd.confirm(this, { title: payload._id ? '修改店员' : '添加店员', desc: '添加店员等于给这人开后台权限（订单 / 菜品 / 配菜柜），需输入设置密码确认' }).then(p => {
      if (!p) { this.setData({ busy: false }); return; }
      api.call('staff.save', Object.assign({ pwdToken: p.token }, payload)).then(r => {
        this.setData({ busy: false });
        if (r && r.ok === false) {
          if (r.pwdRequired) pwd.reset();
          wx.showToast({ title: r.msg || '保存失败', icon: 'none' });
          return;
        }
        if (!payload._id) this.setData({ phone: '', name: '' });
        wx.showToast({
          title: payload._id ? '已保存' : (r && r.bound ? '已添加，店员可直接登录' : '已添加，等店员授权手机号'),
          icon: 'none'
        });
        this.load();
      }).catch(() => {
        this.setData({ busy: false });
        wx.showToast({ title: '网络异常，请重试', icon: 'none' });
      });
    });
  },

  // 停用立即生效；重新开通要过设置密码
  toggle(e) {
    const i = e.currentTarget.dataset.i;
    const s = this.data.list[i];
    if (!s || this.data.busy) return;
    const enable = !s.enable;
    if (!enable) { this.doToggle(s, false, ''); return; }
    pwd.confirm(this, { title: '重新开通', desc: '开通后该店员可再次进入商家后台（订单 / 菜品 / 配菜柜）' }).then(p => {
      if (!p) return;
      this.doToggle(s, true, p.token);
    });
  },
  doToggle(s, enable, token) {
    if (this.data.busy) return;
    this.setData({ busy: true });
    api.call('staff.toggle', { _id: s._id, enable, pwdToken: token }).then(r => {
      this.setData({ busy: false });
      if (r && r.ok === false) {
        if (r.pwdRequired) pwd.reset();
        wx.showToast({ title: r.msg || '操作失败', icon: 'none' });
        this.load(); // 开关状态以云端为准，失败时拉回真实值
        return;
      }
      wx.showToast({ title: enable ? '已开通' : '已停用', icon: 'none' });
      this.load();
    }).catch(() => {
      this.setData({ busy: false });
      this.load();
    });
  },
  remove(e) {
    const s = this.data.list[e.currentTarget.dataset.i];
    if (!s || this.data.busy) return;
    wx.showModal({
      title: '删除店员',
      content: (s.name || s.phone) + ' 会立刻失去商家后台权限，确定删除？',
      confirmColor: '#e23a2e',
      success: m => {
        if (!m.confirm) return;
        pwd.confirm(this, { title: '删除店员', desc: '删除后该手机号不再是店员，需要重新添加' }).then(p => {
          if (!p) return;
          this.setData({ busy: true });
          api.call('staff.remove', { _id: s._id, pwdToken: p.token }).then(r => {
            this.setData({ busy: false });
            if (r && r.ok === false) {
              if (r.pwdRequired) pwd.reset();
              wx.showToast({ title: r.msg || '删除失败', icon: 'none' });
              return;
            }
            wx.showToast({ title: '已删除', icon: 'none' });
            this.load();
          }).catch(() => {
            this.setData({ busy: false });
            wx.showToast({ title: '网络异常，请重试', icon: 'none' });
          });
        });
      }
    });
  }
}));

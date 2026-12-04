// 设置密码弹窗：营销 / 会员 / 退单退款 保存前的二次确认（防误操作）
// 用法：页面 wxml 放 <pwd-dialog id="pwdDialog" />，js 里 pwd.confirm(this, {...})
Component({
  data: { show: false, title: '输入设置密码', desc: '', value: '', err: '' },
  methods: {
    // 打开弹窗，返回 Promise<密码字符串 | null>
    open(opts) {
      const o = opts || {};
      return new Promise(resolve => {
        this._resolve = resolve;
        this.setData({
          show: true,
          title: o.title || '输入设置密码',
          desc: o.desc || '',
          value: '',
          err: ''
        });
      });
    },
    onInput(e) { this.setData({ value: e.detail.value, err: '' }); },
    onCancel() { this.done(null); },
    onOk() {
      const v = String(this.data.value || '').trim();
      if (!v) { this.setData({ err: '请输入设置密码' }); return; }
      this.done(v);
    },
    done(v) {
      const r = this._resolve;
      this._resolve = null;
      this.setData({ show: false, value: '', err: '' });
      if (r) r(v);
    },
    // 遮罩层吞掉滑动，避免穿透到页面
    noop() {}
  }
});

// 确认框的统一用法，对应 views/partials/ui/confirm-dialog.ejs：
//   ConfirmDialog.open('delete-modal', { name: '季度复盘', onConfirm: async () => {…}, onCancel, fallbackFocus })
// fallbackFocus：触发按钮随操作消失（比如整行被删）时，焦点改落到这个元素。
// onConfirm 抛错时确认框保持打开并显示原因，可以重试；焦点圈定、Esc、执行中锁定由 UI SDK 负责。
window.ConfirmDialog = (function () {
  var states = {};

  function setup(id) {
    if (states[id]) return states[id];

    var dialog = document.getElementById(id);
    var name = document.getElementById(id + '-target');
    var status = document.getElementById(id + '-status');
    var confirm = document.getElementById(id + '-confirm');
    var state = { dialog: dialog, name: name, status: status, options: null, done: false };

    confirm.addEventListener('action', function (event) {
      if (!state.options) return;
      status.classList.remove('is-error');
      status.textContent = dialog.getAttribute('pending-announcement');

      event.detail.waitUntil(Promise.resolve().then(state.options.onConfirm).then(function () {
        state.done = true;
      }, function (error) {
        status.classList.add('is-error');
        status.textContent = error.message || t('操作失败，请重试或取消。');
        throw error;
      }));
    });

    dialog.addEventListener('openchange', function (event) {
      if (event.target !== dialog || event.detail.value) return;
      var options = state.options;
      state.options = null;
      if (options && !state.done && options.onCancel) options.onCancel();
    });

    dialog.addEventListener('openchangecomplete', function (event) {
      if (event.target !== dialog || event.detail.value || !state.fallbackFocus) return;
      if (document.activeElement === document.body) state.fallbackFocus.focus({ preventScroll: true });
      state.fallbackFocus = null;
    });

    states[id] = state;
    return state;
  }

  function open(id, options) {
    var state = setup(id);
    state.options = options;
    state.done = false;
    state.fallbackFocus = options.fallbackFocus || null;
    if (state.name) state.name.textContent = options.name || '';
    state.status.textContent = '';
    state.status.classList.remove('is-error');
    // 组件脚本是 module，可能比第一次点击晚到。
    return customElements.whenDefined('ui-alert-dialog').then(function () { state.dialog.api.open(); });
  }

  return { open: open };
})();

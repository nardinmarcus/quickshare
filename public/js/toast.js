// 提示条：全站唯一实现。用法 Toast.success('已保存') / Toast.error('…') / Toast.info('…')。
// 鼠标停在上面或键盘聚焦时不计时；最多同时显示三条。
window.Toast = (function () {
  var ICONS = { success: 'fa-check', error: 'fa-exclamation-circle', info: 'fa-info-circle' };
  var DURATIONS = { success: 4000, info: 4000, error: 7000 };
  var MAX_VISIBLE = 3;
  var region = null;

  function ensureRegion() {
    if (region) return region;
    region = document.createElement('div');
    region.className = 'toast-region';
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', t('通知'));
    document.body.appendChild(region);
    return region;
  }

  function dismiss(toast) {
    if (toast.classList.contains('is-leaving')) return;
    toast.classList.add('is-leaving');
    setTimeout(function () { toast.remove(); }, 200);
  }

  function show(message, type) {
    var kind = ICONS[type] ? type : 'info';
    var toast = document.createElement('div');
    toast.className = 'toast';
    toast.dataset.type = kind;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-atomic', 'true');

    var icon = document.createElement('i');
    icon.className = 'fas ' + ICONS[kind];
    icon.setAttribute('aria-hidden', 'true');

    var text = document.createElement('span');
    text.className = 'toast-message';
    text.textContent = message;

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn';
    close.setAttribute('aria-label', t('关闭通知'));
    close.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
    close.addEventListener('click', function () { dismiss(toast); });

    toast.append(icon, text, close);

    var host = ensureRegion();
    var visible = host.querySelectorAll('.toast:not(.is-leaving)');
    if (visible.length >= MAX_VISIBLE) dismiss(visible[0]);
    host.appendChild(toast);

    var timer = null;
    function start() {
      clearTimeout(timer);
      timer = setTimeout(function () { dismiss(toast); }, DURATIONS[kind]);
    }
    function pause() { clearTimeout(timer); }

    toast.addEventListener('mouseenter', pause);
    toast.addEventListener('mouseleave', start);
    toast.addEventListener('focusin', pause);
    toast.addEventListener('focusout', start);
    start();
  }

  return {
    show: show,
    success: function (message) { show(message, 'success'); },
    error: function (message) { show(message, 'error'); },
    info: function (message) { show(message, 'info'); }
  };
})();

// 分享列表的界面偏好：行高记在本机。菜单和抽屉由 UI SDK 负责。
(function () {
  if (typeof document === 'undefined') return;

  var DENSITY_KEY = 'quickshare:admin-list-density';
  var list = document.getElementById('share-list');
  var densityButtons = Array.prototype.slice.call(document.querySelectorAll('[data-density-option]'));

  function readDensity() {
    try {
      return window.localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable';
    } catch (error) {
      return 'comfortable';
    }
  }

  function applyDensity(density) {
    if (list) list.dataset.density = density;
    densityButtons.forEach(function (button) {
      button.setAttribute('aria-pressed', button.dataset.densityOption === density ? 'true' : 'false');
    });
  }

  densityButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var density = button.dataset.densityOption;
      try { window.localStorage.setItem(DENSITY_KEY, density); } catch (error) { /* storage unavailable */ }
      applyDensity(density);
    });
  });

  applyDensity(readDensity());

  // iOS Safari 只有在页面监听触摸时才会应用 :active，按下反馈依赖它。
  document.addEventListener('touchstart', function () {}, { passive: true });
})();

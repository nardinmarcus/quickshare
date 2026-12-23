// 站点偏好。放在 <head> 里同步执行，首次绘制前就定好深浅色，页面不会闪一下。
(function () {
  const THEME_KEY = 'quickshare-theme';
  const root = document.documentElement;
  const themeColors = Array.from(document.querySelectorAll('meta[name="theme-color"]'));
  const schemeColors = {
    light: themeColors.find((meta) => meta.media.includes('light'))?.content,
    dark: themeColors.find((meta) => meta.media.includes('dark'))?.content
  };

  function readTheme() {
    try {
      const theme = localStorage.getItem(THEME_KEY);
      return theme === 'light' || theme === 'dark' ? theme : 'system';
    } catch (error) {
      return 'system';
    }
  }

  function saveTheme(theme) {
    try {
      if (theme === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, theme);
    } catch (error) {
      // 存不下也不影响本页切换
    }
  }

  // 跟随系统时不写 data-theme，由 tokens.css 的 color-scheme 决定
  function applyTheme(theme) {
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    themeColors.forEach((meta) => {
      const own = meta.media.includes('dark') ? 'dark' : 'light';
      meta.content = schemeColors[theme === 'system' ? own : theme];
    });
  }

  applyTheme(readTheme());

  document.addEventListener('DOMContentLoaded', function () {
    const themeSelect = document.querySelector('[data-preference="theme"]');
    if (!themeSelect) return;

    themeSelect.value = readTheme();
    themeSelect.addEventListener('change', function () {
      saveTheme(themeSelect.value);
      applyTheme(themeSelect.value);
    });

    // 其他标签页改了，这里跟着变
    window.addEventListener('storage', function (event) {
      if (event.key !== THEME_KEY && event.key !== null) return;
      themeSelect.value = readTheme();
      applyTheme(themeSelect.value);
    });
  });
})();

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

  function isEdited(field) {
    if (field.readOnly || field.closest('[hidden]') || field.type === 'file') return false;
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
    if (field.tagName === 'SELECT') return false;
    return field.value !== field.defaultValue;
  }

  // data-unsaved="fields"：里面有改过还没提交的输入框；
  // data-unsaved="visible"：只显示一次的结果（发布回执、新密钥）正开着。
  function hasUnsavedWork() {
    return Array.from(document.querySelectorAll('[data-unsaved="fields"] :is(input, textarea, select)')).some(isEdited)
      || Array.from(document.querySelectorAll('[data-unsaved="visible"]')).some((element) => element.checkVisibility());
  }

  // 语言由服务端渲染，所以存进 cookie 再重新打开本页。
  // 登录失败的页面是 POST 的结果，直接刷新会重复提交，改为重新进入。
  function switchLang(lang) {
    document.cookie = 'lang=' + lang + '; path=/; max-age=31536000; samesite=lax';
    if (hasUnsavedWork()) {
      Toast.info(t('语言已保存。为了不丢失本页内容，下次打开或刷新页面时生效。'));
      return;
    }
    if (root.dataset.page === 'login-page') location.replace(location.pathname + location.search);
    else location.reload();
  }

  document.addEventListener('DOMContentLoaded', function () {
    const langSelect = document.querySelector('[data-preference="lang"]');
    if (langSelect) {
      // 浏览器刷新时会恢复下拉框的旧值，以页面实际语言为准
      langSelect.value = root.lang;
      langSelect.addEventListener('change', function () { switchLang(langSelect.value); });
    }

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

// 翻译函数，服务端（utils/i18n.js）和浏览器共用。
// 键就是中文原文：t('已选择 {count} 项', { count: 3 })。字典里没有的原样返回，所以中文不需要字典。
// 英文需要区分单复数时，字典的值写成 { one, other }，按 count 选择。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
    return;
  }

  // 英文页面会先加载 messages-en.js，填好 I18N_MESSAGES
  root.t = factory().createTranslator(root.I18N_MESSAGES);
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function createTranslator(messages) {
    const dictionary = new Map(Object.entries(messages || {}));

    return function t(source, params) {
      let message = dictionary.has(source) ? dictionary.get(source) : source;
      if (message && typeof message === 'object') {
        message = params && Number(params.count) === 1 ? message.one : message.other;
      }
      if (!params || typeof message !== 'string') return message;
      return message.replace(/\{(\w+)\}/g, function (placeholder, name) {
        return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder;
      });
    };
  }

  return { createTranslator };
});

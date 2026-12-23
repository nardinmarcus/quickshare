const { createTranslator } = require('../public/js/i18n');
const clientMessages = require('../public/js/messages-en');
const serverMessages = require('../locales/en');

const LANG_COOKIE = 'lang';
const translators = {
  'zh-CN': createTranslator(),
  en: createTranslator({ ...clientMessages, ...serverMessages })
};

// 用户选过的语言优先，其次看浏览器；两者都没有时用中文。
function resolveLang(req) {
  const chosen = req.cookies?.[LANG_COOKIE];
  if (Object.hasOwn(translators, chosen || '')) return chosen;
  if (!req.get('accept-language')) return 'zh-CN';
  return req.acceptsLanguages('zh', 'en') === 'zh' ? 'zh-CN' : 'en';
}

// 给模板提供 lang 和 t，并翻译网页接口返回的 error。
// 公开的 /api/v1 是对外契约，返回内容不随语言变化。
function localize(req, res, next) {
  const lang = resolveLang(req);
  const t = translators[lang];
  res.locals.lang = lang;
  res.locals.t = t;

  if (lang !== 'zh-CN' && !/^\/api\/v1(?:\/|$)/i.test(req.path)) {
    const json = res.json;
    res.json = function localizedJson(body) {
      const translated = typeof body?.error === 'string' ? t(body.error) : undefined;
      return json.call(this, translated === undefined ? body : { ...body, error: translated });
    };
  }

  const render = res.render;
  res.render = function localizedRender(...args) {
    this.vary('Accept-Language, Cookie');
    return render.apply(this, args);
  };
  return next();
}

module.exports = { localize, resolveLang };

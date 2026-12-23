// 首页访问开关：开启立即保存；关闭先确认，取消或失败时开关回到已保存的状态。
(function () {
  var toggle = document.getElementById('homepage-access-toggle');
  var status = document.getElementById('homepage-access-status');
  var csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || '';

  if (!toggle || !status) return;

  var persisted = toggle.checked;

  function describe(passwordRequired) {
    return passwordRequired ? t('需要密码') : t('公开发布');
  }

  function render(message, isError) {
    toggle.checked = persisted;
    toggle.disabled = false;
    status.textContent = message;
    status.classList.toggle('is-error', Boolean(isError));
  }

  async function readJson(response) {
    var contentType = response.headers.get('content-type') || '';

    if (!contentType.includes('application/json')) {
      throw new Error(t('服务器返回了无法识别的响应'));
    }

    return response.json();
  }

  async function save(passwordRequired) {
    var hadFocus = document.activeElement === toggle;
    toggle.disabled = true;
    status.classList.remove('is-error');
    status.textContent = t('正在保存首页访问设置…');

    try {
      var response = await fetch('/admin/settings/homepage-access', {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        body: JSON.stringify({ passwordRequired: passwordRequired })
      });
      var data = await readJson(response);

      if (!response.ok || data.success !== true) {
        if (response.status === 401) {
          throw new Error(t('登录已失效，请重新登录管理后台'));
        }
        throw new Error(data.error || t('保存失败'));
      }

      if (typeof data.changed !== 'boolean' || data.passwordRequired !== passwordRequired) {
        throw new Error(t('服务器返回了无效的设置状态'));
      }

      persisted = data.passwordRequired;
      render(t('已保存：{state}', { state: describe(persisted) }));
    } catch (error) {
      render(t('保存失败：{reason}', { reason: error.message || t('请稍后重试') }), true);
      throw error;
    } finally {
      if (hadFocus) toggle.focus();
    }
  }

  toggle.addEventListener('change', function () {
    if (toggle.checked === persisted) return;

    if (toggle.checked) {
      save(true).catch(function () { /* 原因已写在状态行 */ });
      return;
    }

    ConfirmDialog.open('homepage-access-confirm', {
      onConfirm: function () { return save(false); },
      onCancel: function () { toggle.checked = persisted; }
    });
  });
})();

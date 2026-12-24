(function () {
  const form = document.getElementById('api-key-form');
  const nameInput = document.getElementById('api-key-name');
  const secretPanel = document.getElementById('new-api-key-panel');
  const secretValue = document.getElementById('new-api-key-value');
  const copyButton = document.getElementById('copy-api-key-btn');
  const keyRows = document.getElementById('api-keys-body');

  if (!form || !keyRows) return;

  // 标签页：配置和文档分开看。地址里的 #docs 可以直接打开文档。
  const tabs = Array.from(document.querySelectorAll('.api-tabs [role="tab"]'));

  function activateTab(tab) {
    tabs.forEach(item => {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    });
  }

  function activateFromHash() {
    activateTab(tabs.find(tab => '#' + tab.id.replace('tab-', '') === location.hash) || tabs[0]);
  }

  function chooseTab(tab) {
    activateTab(tab);

    // 标签固定在顶部，翻到一半切换时从新内容的开头看起。
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    const offset = panel.getBoundingClientRect().top - tab.closest('.api-tabs').getBoundingClientRect().bottom;
    if (offset < 0) window.scrollBy({ top: offset, behavior: 'instant' });

    history.replaceState(history.state, '', '#' + tab.id.replace('tab-', ''));
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => chooseTab(tab));
    tab.addEventListener('keydown', event => {
      const target = {
        ArrowRight: tabs[(index + 1) % tabs.length],
        ArrowLeft: tabs[(index - 1 + tabs.length) % tabs.length],
        Home: tabs[0],
        End: tabs[tabs.length - 1]
      }[event.key];

      if (!target) return;
      event.preventDefault();
      chooseTab(target);
      target.focus();
    });
  });

  window.addEventListener('hashchange', activateFromHash);
  activateFromHash();

  function csrfToken() {
    return document.querySelector('meta[name="csrf-token"]')?.content || '';
  }

  // 没有密钥时表格和授权区各有一句空提示，两处一起切换。
  function updateEmptyState() {
    const count = keyRows.querySelectorAll('tr[data-api-key-id]').length;
    const empty = count === 0;
    document.getElementById('api-key-count').textContent = String(count);
    document.getElementById('api-keys-empty').hidden = !empty;
    document.getElementById('api-grants-empty').hidden = !empty;
  }

  // 新密钥的行和授权面板用服务端渲染的同一份模板，字段填好后与刷新后的页面一致。
  function fromTemplate(id, apiKey) {
    const node = document.getElementById(id).content.firstElementChild.cloneNode(true);
    node.dataset.apiKeyId = apiKey.id;
    node.querySelector('[data-key-name]').textContent = apiKey.name;
    node.querySelector('.api-key-prefix').textContent = apiKey.key_prefix;
    return node;
  }

  function addKeyRow(apiKey) {
    const row = fromTemplate('api-key-row-template', apiKey);
    row.querySelector('.api-key-version').textContent = String(apiKey.credential_version || '1');

    const created = row.querySelector('time');
    created.dateTime = new Date(Number(apiKey.created_at)).toISOString();
    created.textContent = window.AdminTime.format(apiKey.created_at);

    row.querySelectorAll('button[data-label]').forEach(button => {
      button.setAttribute('aria-label', button.dataset.label + ' ' + apiKey.name);
    });

    keyRows.prepend(row);
    addGrantPanel(apiKey);
    updateEmptyState();
  }

  function showSecret(secret) {
    secretValue.textContent = secret;
    secretPanel.hidden = false;
  }

  function keyOf(button) {
    const row = button.closest('tr');
    return { row, id: row.dataset.apiKeyId, name: row.querySelector('[data-key-name]').textContent };
  }

  function rotateKey(button) {
    const { row, id, name } = keyOf(button);

    ConfirmDialog.open('rotate-key-dialog', {
      name,
      onConfirm: async () => {
        const response = await fetch('/admin/apis/keys/' + encodeURIComponent(id) + '/rotate', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken()
          },
          body: JSON.stringify({})
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || t('轮换 API 密钥失败'));
        }

        // The new secret is shown exactly once, in the same panel used for a
        // freshly created key; it is never rendered into the table.
        showSecret(data.apiKey.secret);
        document.querySelectorAll('[data-api-key-id="' + id + '"] .api-key-prefix').forEach(prefix => {
          prefix.textContent = data.apiKey.key_prefix;
        });
        row.querySelector('.api-key-version').textContent = String(data.apiKey.credential_version || '');
        secretPanel.scrollIntoView({ block: 'center' });
        Toast.success(t('API 密钥已轮换，请立即复制新密钥'));
      }
    });
  }

  function deleteKey(button) {
    const { row, id, name } = keyOf(button);

    ConfirmDialog.open('delete-key-dialog', {
      name,
      fallbackFocus: nameInput,
      onConfirm: async () => {
        const response = await fetch('/admin/apis/keys/' + encodeURIComponent(id), {
          method: 'DELETE',
          headers: {
            Accept: 'application/json',
            'X-CSRF-Token': csrfToken()
          }
        });
        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || t('删除 API 密钥失败'));
        }

        row.remove();
        document.querySelector('.api-grant-panel[data-api-key-id="' + id + '"]')?.remove();
        updateEmptyState();
        Toast.success(t('API 密钥已删除'));
      }
    });
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();

    const name = nameInput.value.trim();
    const submit = form.querySelector('button[type="submit"]');

    if (!name) {
      nameInput.focus();
      return;
    }

    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');

    try {
      const response = await fetch('/admin/apis/keys', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken()
        },
        body: JSON.stringify({ name })
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || t('创建 API 密钥失败'));
      }

      showSecret(data.apiKey.secret);
      nameInput.value = '';
      addKeyRow(data.apiKey);
      Toast.success(t('API 密钥已创建'));
    } catch (error) {
      Toast.error(error.message);
    } finally {
      form.setAttribute('aria-busy', 'false');
      submit.disabled = false;
    }
  });

  copyButton?.addEventListener('click', async function () {
    const secret = secretValue.textContent;

    if (!secret) return;

    try {
      await navigator.clipboard.writeText(secret);
      Toast.success(t('API 密钥已复制'));
      if (copyButton && !copyButton.dataset.flashTimer) {
        const original = copyButton.textContent;
        copyButton.textContent = t('已复制');
        copyButton.classList.add('is-copied');
        copyButton.dataset.flashTimer = String(setTimeout(() => {
          copyButton.textContent = original;
          copyButton.classList.remove('is-copied');
          delete copyButton.dataset.flashTimer;
        }, 1600));
      }
    } catch (error) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(secretValue);
      selection.removeAllRanges();
      selection.addRange(range);
      Toast.info(t('已选中密钥，请手动复制'));
    }
  });

  // Scope checkboxes save themselves: toggling one is the decision, so
  // the panel reports 保存中 / 已保存 / 保存失败 in place instead of
  // asking for a separate save press that is easy to forget.
  const scopeSaveTimers = new Map();

  // 折叠时也能看到这把密钥已保存的范围。
  function showScopeSummary(panel, scopes) {
    panel.querySelector('[data-scope-summary]').textContent = Array.from(panel.querySelectorAll('.api-scope-checkbox'))
      .filter(checkbox => scopes.includes(checkbox.dataset.scope))
      .map(checkbox => checkbox.dataset.short)
      .join(t('、')) || t('无范围');
  }

  async function saveScopes(panel) {
    const id = panel?.dataset.apiKeyId;

    if (!id || !panel) return;

    const status = panel.querySelector('.api-scope-status');
    const scopes = Array.from(panel.querySelectorAll('.api-scope-checkbox'))
      .filter(checkbox => checkbox.checked)
      .map(checkbox => checkbox.dataset.scope);

    if (status) status.textContent = t('保存中…');

    try {
      const response = await fetch('/admin/apis/keys/' + encodeURIComponent(id) + '/scopes', {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken()
        },
        body: JSON.stringify({ scopes })
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || t('保存授权范围失败'));
      }

      showScopeSummary(panel, scopes);
      if (status) status.textContent = t('已保存');
    } catch (error) {
      if (status) status.textContent = t('保存失败，请改动任意一项重试');
      Toast.error(error.message);
    }
  }

  function queueScopeSave(panel) {
    const id = panel?.dataset.apiKeyId;
    if (!id) return;

    // Coalesce rapid toggles into one save with the final state.
    if (scopeSaveTimers.has(id)) clearTimeout(scopeSaveTimers.get(id));
    scopeSaveTimers.set(id, setTimeout(() => {
      scopeSaveTimers.delete(id);
      saveScopes(panel);
    }, 350));
  }

  // --- Per-Share grants (T12; edit grant + auto-edit opt-in, T13;
  // --- publish grant, T15) -------------------------------------------
  // The grant panels are owner tooling: they list what the API itself
  // never exposes (which Shares a Key may touch) and grant/revoke the
  // read, update and publish permissions. Publish is independent: it
  // neither rides along with an edit grant nor implies read. The
  // auto-edit toggle opts the Key into read+update grants on its OWN
  // future creations only — never publish.

  function permissionLabel(permissions) {
    const labels = [];

    if (permissions.read) labels.push(t('只读'));
    if (permissions.update) labels.push(t('编辑'));
    if (permissions.publish) labels.push(t('上下架'));

    return labels.join(t('、')) || t('无');
  }

  async function loadGrants(panel) {
    const keyId = panel.dataset.apiKeyId;
    const list = panel.querySelector('[data-grant-list]');
    const count = panel.querySelector('[data-grant-count]');

    if (!keyId || !list) return;

    try {
      const response = await fetch('/admin/apis/keys/' + encodeURIComponent(keyId) + '/grants', {
        headers: { Accept: 'application/json' }
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || t('加载授权失败'));
      }

      list.replaceChildren();
      count.textContent = data.grants.length ? t('{count} 项授权', { count: data.grants.length }) : t('未授权');

      if (data.grants.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'admin-muted';
        empty.textContent = t('暂无授权。');
        list.appendChild(empty);
        return;
      }

      for (const grant of data.grants) {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = (grant.shareTitle ? grant.shareTitle + ' (' + grant.shareId + ')' : grant.shareId)
          + ' · ' + permissionLabel(grant.permissions)
          + (grant.shareExists ? '' : ' · ' + t('Share 已不存在'));
        const revoke = document.createElement('button');
        revoke.type = 'button';
        revoke.className = 'cyber-btn cyber-btn-secondary api-grant-revoke-btn';
        revoke.dataset.shareId = grant.shareId;
        revoke.dataset.shareName = grant.shareTitle || grant.shareId;
        revoke.textContent = t('撤回');
        item.append(label, revoke);
        list.appendChild(item);
      }
    } catch (error) {
      list.replaceChildren();
      count.textContent = t('加载授权失败');
      const failed = document.createElement('li');
      failed.className = 'admin-muted';
      failed.textContent = error.message;
      list.appendChild(failed);
    }
  }

  async function grantAccess(panel, select) {
    const keyId = panel.dataset.apiKeyId;
    const shareId = select.value;
    const permissionSelect = panel.querySelector('[data-grant-permission]');
    const permissionChoice = permissionSelect ? permissionSelect.value : 'read';
    const permissions = permissionChoice === 'update'
      ? { read: true, update: true }
      : permissionChoice === 'publish'
        ? { publish: true }
        : { read: true };

    if (!keyId || !shareId) return;

    try {
      const response = await fetch('/admin/apis/keys/' + encodeURIComponent(keyId) + '/grants', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken()
        },
        body: JSON.stringify({ shareId, permissions })
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || t('授予权限失败'));
      }

      select.value = '';
      Toast.success(permissions.update
        ? t('已授予编辑权限（含读取）')
        : permissions.publish
          ? t('已授予上下架权限（不含读取）')
          : t('已授予只读权限'));
      await loadGrants(panel);
    } catch (error) {
      Toast.error(error.message);
    }
  }

  async function toggleAutoGrant(panel, checkbox) {
    const keyId = panel.dataset.apiKeyId;
    const enabled = checkbox.checked;

    if (!keyId) return;

    checkbox.disabled = true;

    try {
      const response = await fetch('/admin/apis/keys/' + encodeURIComponent(keyId) + '/auto-grant', {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken()
        },
        body: JSON.stringify({ enabled })
      });
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || t('保存自动编辑设置失败'));
      }

      checkbox.checked = data.apiKey.auto_grant_new_share_edit === true;
      Toast.success(enabled
        ? t('已开启自动编辑：该密钥新建的 Share 将自动授予其读取+编辑权限')
        : t('已关闭自动编辑未来新建'));
    } catch (error) {
      // Never leave the checkbox showing a state the server refused.
      checkbox.checked = !enabled;
      Toast.error(error.message);
    } finally {
      checkbox.disabled = false;
    }
  }

  function revokeAccess(panel, button) {
    const keyId = panel.dataset.apiKeyId;
    const shareId = button.dataset.shareId;

    if (!keyId || !shareId) return;

    ConfirmDialog.open('revoke-grant-dialog', {
      name: button.dataset.shareName,
      fallbackFocus: panel.querySelector('[data-grant-share]'),
      onConfirm: async () => {
        const response = await fetch(
          '/admin/apis/keys/' + encodeURIComponent(keyId) + '/grants/' + encodeURIComponent(shareId),
          {
            method: 'DELETE',
            headers: {
              Accept: 'application/json',
              'X-CSRF-Token': csrfToken()
            }
          }
        );
        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || t('撤回授权失败'));
        }

        await loadGrants(panel);
        Toast.success(t('授权已撤回'));
      }
    });
  }

  function wireGrantPanel(panel) {
    const form = panel.querySelector('[data-grant-form]');

    form?.addEventListener('submit', function (event) {
      event.preventDefault();
      grantAccess(panel, form.querySelector('[data-grant-share]'));
    });

    panel.querySelector('[data-auto-grant-toggle]')?.addEventListener('change', function (event) {
      toggleAutoGrant(panel, event.target);
    });

    panel.querySelector('[data-grant-list]')?.addEventListener('click', function (event) {
      const button = event.target.closest('.api-grant-revoke-btn');

      if (button) revokeAccess(panel, button);
    });

    const scopeBoxes = Array.from(panel.querySelectorAll('.api-scope-checkbox'));
    showScopeSummary(panel, scopeBoxes.filter(box => box.checked).map(box => box.dataset.scope));
    scopeBoxes.forEach(box => box.addEventListener('change', () => queueScopeSave(panel)));

    loadGrants(panel);
  }

  function addGrantPanel(apiKey) {
    const panel = fromTemplate('api-grant-panel-template', apiKey);
    panel.querySelector('[data-auto-grant-toggle]').checked = apiKey.auto_grant_new_share_edit === true;
    // A freshly created Key is create-only.
    const heldScopes = Array.isArray(apiKey.scopes) ? apiKey.scopes : ['share:create'];
    panel.querySelectorAll('.api-scope-checkbox').forEach(checkbox => {
      checkbox.checked = heldScopes.includes(checkbox.dataset.scope);
    });
    panel.open = true;
    document.getElementById('api-grant-panels').prepend(panel);
    wireGrantPanel(panel);
  }

  document.querySelectorAll('.api-grant-panel').forEach(wireGrantPanel);

  keyRows.addEventListener('click', function (event) {
    const rotateButton = event.target.closest('.api-key-rotate-btn');

    if (rotateButton) {
      rotateKey(rotateButton);
      return;
    }

    const button = event.target.closest('.api-key-delete-btn');

    if (button) deleteKey(button);
  });
})();

function setFieldValue(field, value) {
  if (!field || typeof value !== 'string') return false
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  descriptor?.set?.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

let detectedForms = []
let refreshTimer = null
let hasSubmittedLogin = false
let isCheckingLogin = false

// 独立 Shadow DOM 隔离站点样式，用户名和标签名称只通过 textContent 写入。
function chooseSaveTab(tabs, username) {
  return new Promise(resolve => {
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = ':host{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:#0006;font:14px system-ui;color:#172033}form{box-sizing:border-box;width:min(360px,calc(100vw - 24px));padding:24px;background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 12px 36px #0004}strong,label,p{display:block;margin:0 0 12px}p{overflow-wrap:anywhere}select{box-sizing:border-box;width:100%;padding:10px;margin-bottom:18px}button{padding:9px 16px;margin-right:8px;cursor:pointer}button[type=submit]{background:#2563eb;color:white;border:1px solid #2563eb;border-radius:6px}'
    const form = document.createElement('form')
    form.setAttribute('role', 'dialog')
    form.setAttribute('aria-modal', 'true')
    form.setAttribute('aria-label', '保存到 SafeVault')
    const title = document.createElement('strong')
    title.textContent = '保存到 SafeVault'
    const summary = document.createElement('p')
    summary.textContent = `检测到「${username}」可能已登录，请选择保存位置。`
    const label = document.createElement('label')
    label.textContent = '保存到标签（必选）'
    const select = document.createElement('select')
    select.required = true
    const placeholder = document.createElement('option')
    placeholder.value = ''
    placeholder.textContent = '请选择自定义标签'
    select.appendChild(placeholder)
    tabs.forEach(tab => {
      const option = document.createElement('option')
      option.value = tab.id
      option.textContent = tab.name
      select.appendChild(option)
    })
    label.appendChild(select)
    const save = document.createElement('button')
    save.type = 'submit'
    save.textContent = '保存'
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = '取消'
    let finished = false
    const finish = tabId => {
      if (finished) return
      finished = true
      window.removeEventListener('pagehide', handlePageHide)
      host.remove()
      resolve(tabId)
    }
    const handlePageHide = () => finish(null)
    window.addEventListener('pagehide', handlePageHide, { once: true })
    cancel.addEventListener('click', () => finish(null))
    form.addEventListener('submit', event => { event.preventDefault(); if (select.value) finish(select.value) })
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); finish(null) }
      // 键盘焦点保留在保存对话框内。
      if (event.key === 'Tab') {
        const controls = [select, save, cancel]
        const index = controls.indexOf(shadow.activeElement)
        event.preventDefault()
        controls[(index + (event.shiftKey ? 2 : 1)) % 3].focus()
      }
    })
    form.append(title, summary, label, save, cancel)
    shadow.append(style, form)
    document.documentElement.appendChild(host)
    select.focus()
  })
}

function refreshDetectedForms() {
  detectedForms = globalThis.SafeVaultFieldDetector.detectLoginForms(document.querySelectorAll('input'))
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    refreshDetectedForms()
    if (hasSubmittedLogin) void checkPendingLogin()
  }, 120)
}

async function checkPendingLogin() {
  if (isCheckingLogin) return
  isCheckingLogin = true
  try {
    refreshDetectedForms()
    const hasLoginForm = detectedForms.some(form => form.passwordField || form.newPasswordFields.length > 0)
    const hasChallengeField = Boolean(document.querySelector('input[autocomplete="one-time-code"]'))
    const response = await chrome.runtime.sendMessage({ type: 'checkPendingLogin', hasLoginForm, hasChallengeField })
    if (!response?.ok || !response.data?.pending) return
    const { username } = response.data
    // 页面跳转且登录表单消失只能说明“可能成功”，由用户确认后才写入保险箱。
    const tabs = response.data.tabs || []
    if (!tabs.length) {
      window.alert('请先在 SafeVault 主程序创建自定义标签，再通过插件保存账号。')
      await chrome.runtime.sendMessage({ type: 'discardPendingLogin' })
      return
    }
    const tabId = await chooseSaveTab(tabs, username)
    if (!tabId) {
      await chrome.runtime.sendMessage({ type: 'discardPendingLogin' })
      return
    }
    const saved = await chrome.runtime.sendMessage({ type: 'acceptPendingLogin', tabId })
    if (!saved?.ok) window.alert('账号未能保存，请打开 SafeVault 插件手动添加。')
  } catch (error) {
    console.warn('SafeVault 检查待保存账号失败：', error)
  } finally {
    isCheckingLogin = false
  }
}

function fillCredential(credential) {
  refreshDetectedForms()
  const target = detectedForms.find(form => form.kind !== 'password-change')
  if (!target) return false
  const usernameFilled = credential.username && target.usernameField
    ? setFieldValue(target.usernameField, credential.username)
    : true
  const passwordFilled = target.passwordField
    ? setFieldValue(target.passwordField, credential.password || '')
    : true
  return usernameFilled && passwordFilled
}

function containsLoginInput(node) {
  if (!(node instanceof Element)) return false
  return node.matches('input') || Boolean(node.querySelector('input'))
}

const observer = new MutationObserver(mutations => {
  if (mutations.some(mutation => [...mutation.addedNodes, ...mutation.removedNodes].some(containsLoginInput))) scheduleRefresh()
})

refreshDetectedForms()
observer.observe(document.documentElement, { childList: true, subtree: true })
setTimeout(() => { void checkPendingLogin() }, 1200)

window.addEventListener('pagehide', () => {
  observer.disconnect()
  if (refreshTimer) clearTimeout(refreshTimer)
}, { once: true })

document.addEventListener('submit', event => {
  refreshDetectedForms()
  const target = detectedForms.find(form => (form.kind === 'password-change' || form.kind === 'login')
    && (form.formKey === event.target || form.newPasswordFields.some(field => event.target?.contains?.(field))))
  if (!target) return
  if (target.kind === 'login') {
    const username = target.usernameField?.value?.trim()
    const password = target.passwordField?.value
    if (!username || !password) return
    hasSubmittedLogin = true
    chrome.runtime.sendMessage({
      type: 'loginSubmitted',
      accountName: document.title?.trim().slice(0, 200) || location.hostname,
      username,
      password,
    }).catch(error => console.warn('SafeVault 暂存登录账号失败：', error))
    setTimeout(() => { void checkPendingLogin() }, 1500)
    return
  }
  const values = target.newPasswordFields.map(field => field.value).filter(Boolean)
  if (values.length === 0 || (values.length > 1 && values.some(value => value !== values[0]))) return
  if (!window.confirm('是否将新密码保存到 SafeVault？主程序必须保持解锁。')) return
  chrome.runtime.sendMessage({ type: 'updateCredential', newPassword: values[0] })
}, true)

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'requestCredentialList') {
    chrome.runtime.sendMessage({ type: 'getCredentials' }, sendResponse)
    return true
  }
  if (message?.type === 'fillAccount' && typeof message.accountId === 'string') {
    chrome.runtime.sendMessage({ type: 'getCredential', accountId: message.accountId }, response => {
      if (!response?.ok || !response.data) {
        sendResponse(response || { ok: false, code: 'EMPTY_RESPONSE' })
        return
      }
      const success = fillCredential(response.data)
      chrome.runtime.sendMessage({ type: 'reportFillResult', accountId: message.accountId, success })
      sendResponse({ ok: success, code: success ? 'FILLED' : 'FIELDS_NOT_FOUND' })
    })
    return true
  }
  if (message?.type === 'saveCredential') {
    chrome.runtime.sendMessage({
      type: 'saveCredential',
      accountName: message.accountName,
      username: message.username,
      password: message.password,
      tabId: message.tabId,
    }, sendResponse)
    return true
  }
  if (message?.type === 'requestTabs' || message?.type === 'renameTab') {
    chrome.runtime.sendMessage(message.type === 'requestTabs' ? { type: 'listTabs' } : message, sendResponse)
    return true
  }
  return false
})

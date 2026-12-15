const fs = require('fs')
const path = require('path')
const { randomBytes } = require('crypto')

const DEFAULT_APP_SETTINGS = Object.freeze({ idleTimeoutMinutes: 15, iconId: 4 })

function isValidIconId(value) {
  return Number.isInteger(value) && value >= 1 && value <= 4
}

function isValidTheme(value) {
  return ['secure', 'compact', 'warm'].includes(value) || (typeof value === 'string' && /^custom:[a-z][a-z0-9-]{2,31}$/.test(value))
}

function isValidIdleTimeoutMinutes(value) {
  return Number.isInteger(value) && value >= 0 && value <= 1440
}

function normalizeIdleTimeoutMinutes(value, fallback = DEFAULT_APP_SETTINGS.idleTimeoutMinutes) {
  return isValidIdleTimeoutMinutes(value) ? value : fallback
}

function getDefaultSettingsFile() {
  const { app } = require('electron')
  return path.join(app.getPath('userData'), 'safe_vault_settings.json')
}

function createAppSettingsManager({ settingsFile, fsApi = fs, safeStorageApi } = {}) {
  const targetFile = settingsFile || getDefaultSettingsFile()

  function readSettings() {
    try {
      const parsed = JSON.parse(fsApi.readFileSync(targetFile, 'utf8'))
      return {
        idleTimeoutMinutes: normalizeIdleTimeoutMinutes(parsed?.idleTimeoutMinutes),
        iconId: isValidIconId(parsed?.iconId) ? parsed.iconId : DEFAULT_APP_SETTINGS.iconId,
        // 仅保留系统加密后的凭据；旧配置无需迁移，也不保存明文主密码。
        ...(typeof parsed?.protectedPassword === 'string' ? { protectedPassword: parsed.protectedPassword } : {}),
        ...(parsed?.passwordless === true && typeof parsed?.protectedPassword === 'string' ? { passwordless: true,
          ...(typeof parsed.previousProtectedPassword === 'string' ? { previousProtectedPassword: parsed.previousProtectedPassword } : {}) } : {}),
        ...(isValidTheme(parsed?.theme) ? { theme: parsed.theme } : {}),
      }
    } catch {
      return { ...DEFAULT_APP_SETTINGS }
    }
  }

  function canRememberPassword() {
    return Boolean(safeStorageApi?.isEncryptionAvailable())
      && safeStorageApi.getSelectedStorageBackend?.() !== 'basic_text'
  }

  function rememberPassword(password) {
    if (!canRememberPassword()) return { success: false, error: '系统加密服务不可用，无法开启本机免密。' }
    if (typeof password !== 'string' || !password) return { success: false, error: '主密码不能为空。' }
    try {
      const settings = { ...readSettings(), idleTimeoutMinutes: 0,
        protectedPassword: safeStorageApi.encryptString(password).toString('base64') }
      // 重新设置主密码或 PIN 时退出系统托管模式。
      delete settings.passwordless
      delete settings.previousProtectedPassword
      fsApi.mkdirSync(path.dirname(targetFile), { recursive: true })
      fsApi.writeFileSync(`${targetFile}.tmp`, JSON.stringify(settings, null, 2), 'utf8')
      fsApi.renameSync(`${targetFile}.tmp`, targetFile)
      return { success: true }
    } catch (error) {
      return { success: false, error: error.message }
    }
  }

  function readRememberedPassword() {
    const settings = readSettings()
    if (settings.idleTimeoutMinutes !== 0 || !settings.protectedPassword || !canRememberPassword()) return null
    return safeStorageApi.decryptString(Buffer.from(settings.protectedPassword, 'base64'))
  }

  function readPasswordCandidates() {
    const settings = readSettings()
    const current = readRememberedPassword()
    if (!current) return []
    return [current, ...(settings.previousProtectedPassword
      ? [safeStorageApi.decryptString(Buffer.from(settings.previousProtectedPassword, 'base64'))] : [])]
  }

  function finishPasswordRemoval() {
    const settings = readSettings()
    if (!settings.previousProtectedPassword) return
    delete settings.previousProtectedPassword
    fsApi.writeFileSync(`${targetFile}.tmp`, JSON.stringify(settings, null, 2), 'utf8')
    fsApi.renameSync(`${targetFile}.tmp`, targetFile)
  }

  async function removePassword(currentPassword, changePassword) {
    if (!canRememberPassword()) return { success: false, error: '系统加密服务不可用，无法取消主密码 / PIN。' }
    const previousSettings = readSettings()
    let result
    try {
      // 先持久化随机密钥及旧凭据兜底，再替换密码库；进程意外退出后仍有可用的解密入口。
      const nextPassword = randomBytes(32).toString('base64')
      const settings = { ...previousSettings, idleTimeoutMinutes: 0, passwordless: true,
        protectedPassword: safeStorageApi.encryptString(nextPassword).toString('base64'),
        previousProtectedPassword: safeStorageApi.encryptString(currentPassword).toString('base64') }
      fsApi.mkdirSync(path.dirname(targetFile), { recursive: true })
      fsApi.writeFileSync(`${targetFile}.tmp`, JSON.stringify(settings, null, 2), 'utf8')
      fsApi.renameSync(`${targetFile}.tmp`, targetFile)
      result = await changePassword(currentPassword, nextPassword)
      if (!result.success && !result.passwordChanged) {
        fsApi.writeFileSync(`${targetFile}.tmp`, JSON.stringify(previousSettings, null, 2), 'utf8')
        fsApi.renameSync(`${targetFile}.tmp`, targetFile)
        return result
      }
      finishPasswordRemoval()
      return result
    } catch (error) {
      // 新密码已生效时不能撤销系统凭据；清理失败保留兜底，由下次启动完成恢复。
      if (result?.success) return { ...result, warning: `PIN 已取消，但旧凭据清理待重试：${error.message}` }
      return { success: false, passwordChanged: result?.passwordChanged, error: error.message }
    }
  }

  function saveIdleTimeoutMinutes(minutes, { forgetPassword = false, resetPasswordless = false } = {}) {
    if (readSettings().passwordless && !resetPasswordless && (minutes > 0 || forgetPassword)) {
      return { success: false, error: '请先设置新的主密码 / PIN，再关闭本机免密或启用自动锁定。' }
    }
    if (!isValidIdleTimeoutMinutes(minutes)) {
      return { success: false, error: '自动锁定时间必须是 1 到 1440 分钟，或选择不自动锁定。' }
    }
    try {
      fsApi.mkdirSync(path.dirname(targetFile), { recursive: true })
      const temporaryFile = `${targetFile}.tmp`
      const settings = { ...readSettings(), idleTimeoutMinutes: minutes }
      // 恢复定时锁定时同时撤销重启免密，避免下次启动绕过用户的锁定选择。
      if (minutes > 0 || forgetPassword) delete settings.protectedPassword
      if (resetPasswordless) {
        delete settings.passwordless
        delete settings.previousProtectedPassword
      }
      fsApi.writeFileSync(temporaryFile, JSON.stringify(settings, null, 2), 'utf8')
      fsApi.renameSync(temporaryFile, targetFile)
      return { success: true, settings }
    } catch (error) {
      return { success: false, error: error.message }
    }
  }

  function saveIconId(iconId) {
    if (!isValidIconId(iconId)) return { success: false, error: '无效的图标选项。' }
    try {
      fsApi.mkdirSync(path.dirname(targetFile), { recursive: true })
      const temporaryFile = `${targetFile}.tmp`
      // 与自动锁定设置写入同一文件时保留其他设置，避免切换图标覆盖锁定时间。
      const settings = { ...readSettings(), iconId }
      fsApi.writeFileSync(temporaryFile, JSON.stringify(settings, null, 2), 'utf8')
      fsApi.renameSync(temporaryFile, targetFile)
      return { success: true, settings }
    } catch (error) {
      return { success: false, error: error.message }
    }
  }

  function saveTheme(theme) {
    if (!isValidTheme(theme)) return { success: false, error: '无效的主题选项。' }
    try {
      // 封面在解锁前无法读取业务数据，仅在独立配置中保留不含敏感信息的主题引用。
      const settings = { ...readSettings(), theme }
      fsApi.mkdirSync(path.dirname(targetFile), { recursive: true })
      fsApi.writeFileSync(`${targetFile}.tmp`, JSON.stringify(settings, null, 2), 'utf8')
      fsApi.renameSync(`${targetFile}.tmp`, targetFile)
      return { success: true, theme }
    } catch (error) {
      return { success: false, error: error.message }
    }
  }

  return { readSettings, saveIdleTimeoutMinutes, saveIconId, saveTheme, canRememberPassword, rememberPassword, readRememberedPassword,
    readPasswordCandidates, removePassword, finishPasswordRemoval }
}

module.exports = {
  DEFAULT_APP_SETTINGS,
  createAppSettingsManager,
  normalizeIdleTimeoutMinutes,
  isValidIconId,
}

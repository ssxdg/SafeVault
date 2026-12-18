import React, { useState, useRef } from 'react'
import { Table, Button, Space, Dropdown } from 'antd'
import AccountCard from './AccountCard'
import UrlCard from './UrlCard'
import Modal from './Modal'
import NotePreview from './NotePreview'

const SORT_STORAGE_KEY = 'safe-vault-content-sort'
const SORT_OPTIONS = [
  { value: 'useCount-desc', label: '使用次数：多到少' },
  { value: 'useCount-asc', label: '使用次数：少到多' },
  { value: 'name-asc', label: '名称：升序' },
  { value: 'name-desc', label: '名称：降序' },
  { value: 'createdAt-desc', label: '添加时间：新到旧' },
  { value: 'createdAt-asc', label: '添加时间：旧到新' },
  { value: 'updatedAt-desc', label: '修改时间：新到旧' },
  { value: 'updatedAt-asc', label: '修改时间：旧到新' },
]
// 中文名称按本地语言规则比较，数字名称按数值顺序排列（如账号 2、账号 10）。
const nameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const normalizeUseCount = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0

const getAccountSiteKey = account => {
  const value = account.loginUrl?.trim()
  if (!value) return `account:${account.id}`
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return `account:${account.id}`
    // 仅合并同一登录地址；不同路径仍是不同入口，避免把同域下的不同系统混为一张卡片。
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}${url.search}${url.hash}`
  } catch {
    return `account:${account.id}`
  }
}

function ContentArea({
  tab,
  tabs,
  viewMode = 'card',
  onViewModeChange,
  onAddAccount, onUpdateAccount, onDeleteAccount,
  onAddUrl, onUpdateUrl, onDeleteUrl,
  onIncrementAccountUse, onIncrementUrlUse,
  showStatus,
  onConfirm,
}) {
  // 视图模式由 App 持有，因为切换到记事本会卸载本组件；这里只负责渲染和回传用户选择。
  const [searchQuery, setSearchQuery] = useState('')
  const [modal, setModal] = useState(null)
  const [sortMode, setSortMode] = useState(() => {
    try {
      const saved = localStorage.getItem(SORT_STORAGE_KEY)
      return SORT_OPTIONS.some(option => option.value === saved) ? saved : 'useCount-desc'
    } catch {
      return 'useCount-desc'
    }
  })
  const [collapsedGroups, setCollapsedGroups] = useState({ tabId: null, keys: [] })
  // modal shape: { type: 'account'|'url', mode: 'add'|'edit', data: {} }
  // 排序快照必须在任何条件返回前创建，保证标签被删除到空状态时 React hook 顺序仍保持稳定。
  const sortOrderRef = useRef({ tabId: null, searchQuery: '', sortMode: '', accountUses: new Map(), urlUses: new Map() })

  if (!tab) {
    return (
      <div className="content-area content-empty-state">
        <p>请选择或创建一个标签</p>
      </div>
    )
  }

  const q = searchQuery.toLowerCase()

  const previousOrder = sortOrderRef.current
  const refreshUsage = previousOrder.tabId !== tab.id || previousOrder.searchQuery !== searchQuery || previousOrder.sortMode !== sortMode
  // 复制、打开链接后不立即跳动；切换排序/标签/搜索才刷新使用次数快照。
  // 每次仅保留当前条目的计数，新条目正常参与排序，删除项不会长期留在缓存中。
  const snapshotUses = (items, previous) => {
    let nextOrder = 0
    if (!refreshUsage) for (const value of previous.values()) nextOrder = Math.max(nextOrder, value.order + 1)
    return new Map((items || []).map(item => [item.id,
      !refreshUsage && previous.has(item.id) ? previous.get(item.id) : { count: normalizeUseCount(item.useCount), order: nextOrder++ },
    ]))
  }
  sortOrderRef.current = { tabId: tab.id, searchQuery, sortMode,
    accountUses: snapshotUses(tab.accounts, previousOrder.accountUses),
    urlUses: snapshotUses(tab.urls, previousOrder.urlUses),
  }
  const [sortField, sortDirection] = sortMode.split('-')
  const direction = sortDirection === 'asc' ? 1 : -1
  const compareItems = usage => (a, b) => {
    // 保存归一化会按实际次数重排原数组，同次数也需要快照序号避免复制后跳动。
    if (sortField === 'useCount') return (usage.get(a.id).count - usage.get(b.id).count) * direction || usage.get(a.id).order - usage.get(b.id).order
    if (sortField === 'name') return nameCollator.compare(a.accountName || a.name || '', b.accountName || b.name || '') * direction
    const timeA = Date.parse(a[sortField])
    const timeB = Date.parse(b[sortField])
    // 旧记录没有时间时排到最后，不把缺失时间误当成最近添加。
    if (!Number.isFinite(timeA)) return Number.isFinite(timeB) ? 1 : 0
    if (!Number.isFinite(timeB)) return -1
    return (timeA - timeB) * direction
  }

  const handleSortChange = event => {
    const value = event.target.value
    setSortMode(value)
    // 排序是本机界面偏好，不触发密码库加密写盘或 Git 同步。
    try { localStorage.setItem(SORT_STORAGE_KEY, value) }
    catch { showStatus('排序已切换，本机偏好暂时无法保存') }
  }

  const filteredAccounts = (tab.accounts || [])
    .filter(a =>
      !q ||
      a.accountName?.toLowerCase().includes(q) ||
      a.username?.toLowerCase().includes(q) ||
      a.email?.toLowerCase().includes(q) ||
      a.loginUrl?.toLowerCase().includes(q) ||
      a.note?.toLowerCase().includes(q)
    )
    .sort(compareItems(sortOrderRef.current.accountUses))

  const accountGroups = []
  const accountGroupsBySite = new Map()
  for (const account of filteredAccounts) {
    const siteKey = getAccountSiteKey(account)
    if (!accountGroupsBySite.has(siteKey)) {
      const group = []
      accountGroupsBySite.set(siteKey, group)
      accountGroups.push(group)
    }
    accountGroupsBySite.get(siteKey).push(account)
  }
  // 列表沿用卡片的站点分组，组内账号仍保持各自的复制、编辑和删除入口。
  const accountGroupRows = accountGroups.map(accounts => ({
    key: getAccountSiteKey(accounts[0]),
    accounts,
    primary: accounts[0],
  }))

  const filteredUrls = (tab.urls || [])
    .filter(u =>
      !q ||
      u.name?.toLowerCase().includes(q) ||
      u.url?.toLowerCase().includes(q) ||
      u.note?.toLowerCase().includes(q)
    )
    .sort(compareItems(sortOrderRef.current.urlUses))

  const handleModalSave = (formData, targetTabId) => {
    if (modal.type === 'account') {
      if (modal.mode === 'add') onAddAccount(formData, targetTabId)
      else onUpdateAccount(modal.data.id, formData, targetTabId)
    } else {
      if (modal.mode === 'add') onAddUrl(formData)
      else onUpdateUrl(modal.data.id, formData)
    }
    setModal(null)
  }

  const moveTargets = (tabs || []).filter(item => item.id !== tab.id).map(item => ({ key: item.id, label: item.name }))
  const renderMoveAction = (type, item, isTable = false) => (
    <Dropdown trigger={['click']} disabled={!moveTargets.length}
      getPopupContainer={trigger => trigger.closest('.app') || document.body}
      menu={{ items: moveTargets, onClick: ({ key, domEvent }) => {
        domEvent.stopPropagation()
        // 只传目标标签，不用旧卡片快照覆盖移动期间可能更新的密码或备注。
        if (type === 'account') onUpdateAccount(item.id, {}, key)
        else onUpdateUrl(item.id, {}, key)
      } }}>
      {isTable ? (
        <Button type="link" size="small" disabled={!moveTargets.length} title="移动到标签" onClick={event => event.stopPropagation()}>移动标签 ▾</Button>
      ) : (
        <button type="button" className="icon-btn move-tab-btn" disabled={!moveTargets.length} title="移动到标签" aria-label="移动到标签"
          onClick={event => event.stopPropagation()}>移动 ▾</button>
      )}
    </Dropdown>
  )

  const copy = async (text, label, onCopied) => {
    if (!text) return
    try {
      const result = window.electronAPI?.copySecret
        ? await window.electronAPI.copySecret(text)
        : await navigator.clipboard.writeText(text).then(() => ({ success: true }))
      if (result?.success === false) throw new Error(result.error)
      showStatus(`已复制${label}`)
      onCopied?.()
    } catch {
      showStatus(`复制${label}失败`)
    }
  }

  const openExternalUrl = async (url, onOpened) => {
    if (!url) return
    if (window.electronAPI?.openUrl) {
      const result = await window.electronAPI.openUrl(url)
      if (result?.success === false) {
        showStatus(result.error || '无法打开链接')
        return
      }
      onOpened?.()
      return
    }

    // 浏览器调试环境没有 Electron 主进程，仍按 http/https 白名单打开，保持和桌面端行为接近。
    try {
      const parsed = new URL(url.includes('://') ? url : `https://${url}`)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('unsupported protocol')
      window.open(parsed.toString(), '_blank', 'noopener')
      onOpened?.()
    } catch {
      showStatus('仅支持 http/https 链接')
    }
  }

  const confirmDeleteAccount = (account, onDelete) => {
    onConfirm({
      title: '删除账号密码',
      message: `确定要删除「${account.accountName || '此账号'}」吗？`,
      detail: '删除后该账号密码记录将无法恢复。',
      confirmText: '删除',
      type: 'warning',
    }, onDelete)
  }

  const confirmDeleteUrl = (urlItem, onDelete) => {
    onConfirm({
      title: '删除网址',
      message: `确定要删除「${urlItem.name || '此网址'}」吗？`,
      detail: '删除后该网址记录将无法恢复。',
      confirmText: '删除',
      type: 'warning',
    }, onDelete)
  }

  const accountColumns = [
    {
      title: '账户名称',
      dataIndex: 'accountName',
      key: 'accountName',
      width: 120,
      ellipsis: true,
      render: (text) => text || '未命名账号'
    },
    {
      title: '账号',
      dataIndex: 'username',
      key: 'username',
      width: 140,
      ellipsis: true,
      render: (text) => text || '-'
    },
    {
      title: '密码',
      dataIndex: 'password',
      key: 'password',
      width: 100,
      ellipsis: true,
      render: (text) => text ? '••••••••' : '-'
    },
    {
      title: '邮箱',
      dataIndex: 'email',
      key: 'email',
      width: 160,
      ellipsis: true,
      render: (text) => text || '-'
    },
    {
      title: '备注',
      dataIndex: 'note',
      key: 'note',
      width: 240,
      render: text => text ? <NotePreview note={text} /> : '-',
    },
    {
      title: '操作',
      key: 'actions',
      width: 370,
      fixed: 'right',
      render: (_, record) => (
        <Space size={4}>
          <Button 
            type="link"
            size="small"
            icon={<span>📋</span>}
            onClick={() => copy(record.username, '账号', () => onIncrementAccountUse(record.id))}
            disabled={!record.username}
            title="复制账号"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            账号
          </Button>
          <Button 
            type="link"
            size="small"
            icon={<span>🔑</span>}
            onClick={() => copy(record.password, '密码', () => onIncrementAccountUse(record.id))}
            disabled={!record.password}
            title="复制密码"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            密码
          </Button>
          {renderMoveAction('account', record, true)}
          <Button 
            type="link"
            size="small"
            icon={<span>✏️</span>}
            onClick={() => setModal({ type: 'account', mode: 'edit', data: record })}
            title="编辑"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            danger
            icon={<span>🗑️</span>}
            title="删除"
            onClick={() => confirmDeleteAccount(record, () => onDeleteAccount(record.id))}
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            删除
          </Button>
        </Space>
      )
    }
  ]

  const accountGroupColumns = [
    {
      title: '站点',
      key: 'site',
      width: 180,
      ellipsis: true,
      render: (_, record) => record.primary.accountName || '未命名账号',
    },
    {
      title: '账号',
      key: 'count',
      width: 100,
      render: (_, record) => `${record.accounts.length} 个账号`,
    },
    {
      title: '登录网址',
      key: 'url',
      ellipsis: true,
      render: (_, record) => record.primary.loginUrl ? (
        <a href="#" onClick={event => {
          event.preventDefault()
          event.stopPropagation()
          openExternalUrl(record.primary.loginUrl, () => onIncrementAccountUse(record.primary.id))
        }}>{record.primary.loginUrl}</a>
      ) : '-',
    },
    {
      title: '操作',
      key: 'actions',
      width: 130,
      render: (_, record) => record.primary.loginUrl ? (
        <Button type="link" size="small" onClick={event => {
          event.stopPropagation()
          setModal({ type: 'account', mode: 'add', data: {
            accountName: record.primary.accountName,
            loginUrl: record.primary.loginUrl,
            loginTargets: record.primary.loginTargets,
          } })
        }}>添加同站账号</Button>
      ) : '-',
    },
  ]

  // 网址列表视图与账号列表视图保持同一套交互能力：打开、复制、编辑、删除和使用次数统计都可用。
  const urlColumns = [
    {
      title: '网站名称',
      dataIndex: 'name',
      key: 'name',
      width: 140,
      ellipsis: true,
      render: (text) => text || '未命名网址',
    },
    {
      title: '网址',
      dataIndex: 'url',
      key: 'url',
      width: 260,
      ellipsis: true,
      render: (text, record) => text ? (
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault()
            openExternalUrl(text, () => onIncrementUrlUse(record.id))
          }}
          style={{ color: '#2563EB', textDecoration: 'none' }}
          onMouseEnter={(e) => e.target.style.textDecoration = 'underline'}
          onMouseLeave={(e) => e.target.style.textDecoration = 'none'}
        >
          {text}
        </a>
      ) : '-',
    },
    {
      title: 'Token / Key',
      dataIndex: 'token',
      key: 'token',
      width: 160,
      ellipsis: true,
      render: (text) => text ? '••••••••' : '-',
    },
    {
      title: '备注',
      dataIndex: 'note',
      key: 'note',
      width: 240,
      render: text => text ? <NotePreview note={text} /> : '-',
    },
    {
      title: '操作',
      key: 'actions',
      width: 400,
      fixed: 'right',
      render: (_, record) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            icon={<span>🔗</span>}
            onClick={() => openExternalUrl(record.url, () => onIncrementUrlUse(record.id))}
            disabled={!record.url}
            title="打开网址"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            打开
          </Button>
          <Button
            type="link"
            size="small"
            icon={<span>📋</span>}
            onClick={() => copy(record.url, '网址', () => onIncrementUrlUse(record.id))}
            disabled={!record.url}
            title="复制网址"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            网址
          </Button>
          <Button
            type="link"
            size="small"
            icon={<span>🔑</span>}
            onClick={() => copy(record.token, 'Token', () => onIncrementUrlUse(record.id))}
            disabled={!record.token}
            title="复制 Token"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            Token
          </Button>
          {renderMoveAction('url', record, true)}
          <Button
            type="link"
            size="small"
            icon={<span>✏️</span>}
            onClick={() => setModal({ type: 'url', mode: 'edit', data: record })}
            title="编辑"
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            danger
            icon={<span>🗑️</span>}
            title="删除"
            onClick={() => confirmDeleteUrl(record, () => onDeleteUrl(record.id))}
            style={{ padding: '0 4px', height: '24px', fontSize: '12px' }}
          >
            删除
          </Button>
        </Space>
      ),
    },
  ]

  const hasContent = filteredAccounts.length > 0 || filteredUrls.length > 0

  return (
    <div className="content-area">
      <div className="content-header">
        <input
          className="search-input"
          type="text"
          placeholder="搜索账号、网址..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <label className="content-sort">
          <span>排序</span>
          <select value={sortMode} onChange={handleSortChange} aria-label="标签内容排序">
            {SORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <div className="view-toggle">
          <button
            className={`view-btn ${viewMode === 'card' ? 'active' : ''}`}
            onClick={() => onViewModeChange?.('card')}
            title="卡片视图"
          >
            📇
          </button>
          <button
            className={`view-btn ${viewMode === 'list' ? 'active' : ''}`}
            onClick={() => onViewModeChange?.('list')}
            title="列表视图"
          >
            📋
          </button>
        </div>
        <div className="content-actions">
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setModal({ type: 'account', mode: 'add', data: {} })}
          >
            + 账号密码
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setModal({ type: 'url', mode: 'add', data: {} })}
          >
            + 网址
          </button>
        </div>
      </div>

      <div className="content-scroll">
        {!hasContent ? (
          <div className="content-no-results">
            {searchQuery ? '没有找到匹配的内容' : '暂无数据，点击右上角按钮添加'}
          </div>
        ) : (
          <>
            {filteredAccounts.length > 0 && (
              <div className="card-section">
                <div className="section-title">账号密码</div>
                {viewMode === 'card' ? (
                  <div className="card-grid">
                    {accountGroups.map(accounts => (
                      <AccountCard
                        key={getAccountSiteKey(accounts[0])}
                        accounts={accounts}
                        renderMoveAction={account => renderMoveAction('account', account)}
                        onEdit={acc => setModal({ type: 'account', mode: 'edit', data: acc })}
                        onAddAnother={() => setModal({ type: 'account', mode: 'add', data: {
                          accountName: accounts[0].accountName, loginUrl: accounts[0].loginUrl,
                          loginTargets: accounts[0].loginTargets,
                        } })}
                        onDelete={acc => onDeleteAccount(acc.id)}
                        onIncrementUse={acc => onIncrementAccountUse(acc.id)}
                        showStatus={showStatus}
                        onConfirm={onConfirm}
                      />
                    ))}
                  </div>
                ) : (
                  <Table
                    columns={accountGroupColumns}
                    dataSource={accountGroupRows}
                    pagination={false}
                    size="small"
                    expandable={{
                      expandRowByClick: true,
                      // 每个标签与新站点默认展开；用户仍可手动收起某个站点。
                      expandedRowKeys: accountGroupRows.filter(record => collapsedGroups.tabId !== tab.id || !collapsedGroups.keys.includes(record.key)).map(record => record.key),
                      onExpand: (expanded, record) => setCollapsedGroups(previous => {
                        const keys = previous.tabId === tab.id ? previous.keys : []
                        return { tabId: tab.id, keys: expanded ? keys.filter(key => key !== record.key) : [...keys, record.key] }
                      }),
                      expandedRowRender: record => (
                        <Table
                          columns={accountColumns}
                          dataSource={record.accounts}
                          rowKey="id"
                          pagination={false}
                          size="small"
                          scroll={{ x: 1130 }}
                        />
                      ),
                    }}
                    scroll={{ x: 750 }}
                    style={{ fontSize: '13px' }}
                  />
                )}
              </div>
            )}
            {filteredUrls.length > 0 && (
              <div className="card-section">
                <div className="section-title">网址</div>
                {viewMode === 'card' ? (
                  <div className="card-grid">
                    {filteredUrls.map(url => (
                      <UrlCard
                        key={url.id}
                        urlItem={url}
                        moveAction={renderMoveAction('url', url)}
                        onEdit={() => setModal({ type: 'url', mode: 'edit', data: url })}
                        onDelete={() => onDeleteUrl(url.id)}
                        onIncrementUse={() => onIncrementUrlUse(url.id)}
                        showStatus={showStatus}
                        onConfirm={onConfirm}
                      />
                    ))}
                  </div>
                ) : (
                  <Table
                    columns={urlColumns}
                    dataSource={filteredUrls}
                    rowKey="id"
                    pagination={false}
                    size="small"
                    scroll={{ x: 1240 }}
                    style={{ fontSize: '13px' }}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>

      {modal && (
        <Modal modal={modal} tabs={tabs} currentTabId={tab.id} onSave={handleModalSave} onClose={() => setModal(null)} />
      )}
    </div>
  )
}

export default ContentArea

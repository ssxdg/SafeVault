import React, { useState, useRef, useEffect } from 'react'

const SIDEBAR_MIN_WIDTH = 140
const SIDEBAR_MAX_WIDTH = 420
const SIDEBAR_DEFAULT_WIDTH = 200
const SIDEBAR_WIDTH_KEY = 'safe-vault-sidebar-width'

function Sidebar({
  tabs,
  activeTabId,
  activeSection,
  collapsed,
  onToggleCollapse,
  onTabSelect,
  onNotesSelect,
  onClipboardSelect,
  onTabAdd,
  onTabDelete,
  onTabRename,
  onTabReorder,
  onConfirm,
}) {
  const [editingId, setEditingId] = useState(null)
  const [editingName, setEditingName] = useState('')
  const [showNewInput, setShowNewInput] = useState(false)
  const [newTabName, setNewTabName] = useState('')
  const [dragOverIndex, setDragOverIndex] = useState(null)
  const dragIndexRef = useRef(null)
  const renameInputRef = useRef(null)
  const newTabInputRef = useRef(null)
  const sidebarRef = useRef(null)
  const resizeRef = useRef(null)
  const [isResizing, setIsResizing] = useState(false)
  const [maxWidth, setMaxWidth] = useState(SIDEBAR_MAX_WIDTH)
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
      return saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH ? saved : SIDEBAR_DEFAULT_WIDTH
    } catch {
      // 本机偏好不可读时使用默认宽度，不影响密码库数据。
      return SIDEBAR_DEFAULT_WIDTH
    }
  })
  const visibleWidth = Math.min(sidebarWidth, maxWidth)

  useEffect(() => {
    // 为右侧编辑区预留空间，窗口缩小时临时限制宽度，放大后恢复用户偏好。
    const observer = new ResizeObserver(([entry]) => {
      setMaxWidth(Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, entry.contentRect.width - 280)))
    })
    observer.observe(sidebarRef.current.parentElement)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    // 指针拖动期间只更新布局，停止后再保存偏好，减少主线程同步存储开销。
    if (isResizing) return
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth)) }
    catch (error) { console.error('保存侧栏宽度失败：', error) }
  }, [isResizing, sidebarWidth])

  useEffect(() => {
    if (collapsed) {
      resizeRef.current = null
      setIsResizing(false)
    }
  }, [collapsed])

  const handleResizeEnd = () => {
    resizeRef.current = null
    setIsResizing(false)
  }

  const handleResizeKeyDown = event => {
    const widths = { ArrowLeft: visibleWidth - 10, ArrowRight: visibleWidth + 10,
      Home: SIDEBAR_MIN_WIDTH, End: maxWidth }
    if (!(event.key in widths)) return
    event.preventDefault()
    setSidebarWidth(Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxWidth, widths[event.key])))
  }

  const handleDoubleClick = (e, tab) => {
    e.stopPropagation()
    if (tab.id === 'default-tab') return
    setEditingId(tab.id)
    setEditingName(tab.name)
    setTimeout(() => renameInputRef.current?.select(), 0)
  }

  const commitRename = () => {
    if (editingName.trim()) onTabRename(editingId, editingName.trim())
    setEditingId(null)
  }

  const handleRenameKeyDown = (e) => {
    if (e.key === 'Enter') commitRename()
    if (e.key === 'Escape') setEditingId(null)
  }

  const handleAddClick = () => {
    setShowNewInput(true)
    setNewTabName('')
    setTimeout(() => newTabInputRef.current?.focus(), 0)
  }

  const commitNewTab = () => {
    if (newTabName.trim()) onTabAdd(newTabName.trim())
    setShowNewInput(false)
    setNewTabName('')
  }

  const handleNewTabKeyDown = (e) => {
    if (e.key === 'Enter') commitNewTab()
    if (e.key === 'Escape') { setShowNewInput(false); setNewTabName('') }
  }

  const handleDelete = (e, tabId) => {
    e.stopPropagation()
    const tab = tabs.find(t => t.id === tabId)
    onConfirm({
      title: '删除标签',
      message: `确定要删除「${tab?.name || '此标签'}」吗？`,
      detail: '该标签下的账号密码和网址数据也会一起删除，此操作无法撤销。',
      confirmText: '删除',
      type: 'warning',
    }, () => onTabDelete(tabId))
  }

  // Drag & Drop for reorder
  const handleDragStart = (e, index) => {
    dragIndexRef.current = index
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDragOver = (e, index) => {
    e.preventDefault()
    if (dragIndexRef.current !== index) setDragOverIndex(index)
  }

  const handleDrop = (e, index) => {
    e.preventDefault()
    const from = dragIndexRef.current
    if (from === null || from === index) { setDragOverIndex(null); return }
    const newTabs = [...tabs]
    const [moved] = newTabs.splice(from, 1)
    newTabs.splice(index, 0, moved)
    onTabReorder(newTabs)
    dragIndexRef.current = null
    setDragOverIndex(null)
  }

  const handleDragEnd = () => {
    dragIndexRef.current = null
    setDragOverIndex(null)
  }

  // 收起按钮文案集中计算，确保按钮的悬浮提示、无障碍标签和图标状态始终表达同一个动作。
  const collapseButtonTitle = collapsed ? '展开侧边栏' : '收起侧边栏'

  return (
    <div ref={sidebarRef} className={`sidebar${collapsed ? ' collapsed' : ''}${isResizing ? ' sidebar-resizing' : ''}`}
      style={{ '--sidebar-width': `${visibleWidth}px` }}>
      <div className="sidebar-collapse-row">
        <button
          type="button"
          className="sidebar-collapse-btn"
          onClick={onToggleCollapse}
          title={collapseButtonTitle}
          aria-label={collapseButtonTitle}
          aria-expanded={!collapsed}
        >
          {collapsed ? '☰' : '‹'}
        </button>
      </div>

      {/* 侧栏收起时只保留窄栏按钮，避免隐藏内容继续占用点击区域或被键盘焦点误选中。 */}
      {!collapsed && (
        <>
          {/* 指针捕获确保拖出分隔线后仍可调宽；键盘方向键也可完成相同操作。 */}
          <div className="sidebar-resize-handle" role="separator" tabIndex={0}
            aria-label="调整菜单栏宽度" aria-orientation="vertical"
            aria-valuemin={SIDEBAR_MIN_WIDTH} aria-valuemax={maxWidth} aria-valuenow={visibleWidth}
            title="拖动调整宽度，双击恢复默认；方向键微调"
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return
              event.preventDefault()
              event.currentTarget.focus()
              event.currentTarget.setPointerCapture(event.pointerId)
              resizeRef.current = { pointerId: event.pointerId, startX: event.clientX, width: visibleWidth }
              setIsResizing(true)
            }}
            onPointerMove={event => {
              const drag = resizeRef.current
              if (!drag || drag.pointerId !== event.pointerId) return
              setSidebarWidth(Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxWidth, drag.width + event.clientX - drag.startX)))
            }}
            onPointerUp={event => {
              handleResizeEnd()
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
            }}
            onPointerCancel={handleResizeEnd} onLostPointerCapture={handleResizeEnd}
            onKeyDown={handleResizeKeyDown}
            onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)} />
          <div className="sidebar-tabs">
            <div
              className={`sidebar-tab sidebar-notes-btn${activeSection === 'notes' ? ' active' : ''}`}
              onClick={onNotesSelect}
            >
              <span className="tab-name">记事本</span>
            </div>
            <button
              type="button"
              className={`sidebar-tab sidebar-clipboard-btn${activeSection === 'clipboard' ? ' active' : ''}`}
              onClick={onClipboardSelect}
              aria-current={activeSection === 'clipboard' ? 'page' : undefined}
            >
              <span className="tab-name">剪贴板</span>
            </button>
            <div className="sidebar-divider" />
            {tabs.map((tab, index) => (
              <div
                key={tab.id}
                className={`sidebar-tab${activeSection === 'tabs' && activeTabId === tab.id ? ' active' : ''}${dragOverIndex === index ? ' drag-over' : ''}`}
                onClick={() => { if (editingId !== tab.id) onTabSelect(tab.id) }}
                onDoubleClick={(e) => handleDoubleClick(e, tab)}
                draggable
                onDragStart={(e) => handleDragStart(e, index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDrop={(e) => handleDrop(e, index)}
                onDragEnd={handleDragEnd}
              >
                {editingId === tab.id ? (
                  <input
                    ref={renameInputRef}
                    className="tab-rename-input"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={handleRenameKeyDown}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <>
                    <span className="tab-name">{tab.name}</span>
                    {tab.id !== 'default-tab' && <button
                      className="tab-delete-btn"
                      onClick={(e) => handleDelete(e, tab.id)}
                      title="删除标签"
                    >
                      ×
                    </button>}
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="sidebar-footer">
            {showNewInput ? (
              <div className="new-tab-input-wrap">
                <input
                  ref={newTabInputRef}
                  className="new-tab-input"
                  value={newTabName}
                  onChange={(e) => setNewTabName(e.target.value)}
                  onBlur={commitNewTab}
                  onKeyDown={handleNewTabKeyDown}
                  placeholder="输入标签名称"
                />
              </div>
            ) : (
              <button className="add-tab-btn" onClick={handleAddClick}>
                + 添加标签
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export default Sidebar

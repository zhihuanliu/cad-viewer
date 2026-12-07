/** 在 CAD 画布内完成“选取 → 悬浮确认/取消 → 加入聊天”的交互闭环。 */

import {
  AcApDocManager,
  AcApI18n,
  getMarkupStore,
  markupGeometryBounds,
  markupGeometryCenter
} from '@mlightcad/cad-simple-viewer'

import {
  MAX_OBJECT_IDS,
  selectedBounds,
  selectedObjectIds,
  selectedPoint
} from './context.js'

const I18N_ROOT = 'etDsh.pick'

/**
 * 把任意批注几何的 WCS 包围盒转成 CSS 屏幕坐标。
 * 点状批注（text/stamp/symbol）退化为单点，无包围盒时返回 undefined。
 * @param {import('@mlightcad/cad-simple-viewer').AcApMarkupRecord | undefined} record
 * @param {import('@mlightcad/cad-simple-viewer').AcTrView2d} view
 * @returns {{min: {x: number, y: number}, max: {x: number, y: number}} | undefined}
 */
export function markupScreenBox(record, view) {
  if (!record) return undefined
  const bounds = markupGeometryBounds(record.geometry)
  if (bounds) {
    const min = view.worldToScreen({ x: bounds.min.x, y: bounds.min.y })
    const max = view.worldToScreen({ x: bounds.max.x, y: bounds.max.y })
    return { min, max }
  }
  const center = markupGeometryCenter(record.geometry)
  const p = view.worldToScreen(center)
  return { min: { x: p.x, y: p.y }, max: { x: p.x, y: p.y } }
}

function interpolate(template, values) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template
  )
}

/**
 * 选取确认条：宿主侧进入“加入聊天”选取态后，在画布内浮动显示
 * 当前选中内容，等待用户确认加入或取消。
 */
export class CadPickConfirmation {
  /**
   * @param {import('@mlightcad/cad-simple-viewer').AcTrView2d} view
   * @param {object} options
   * @param {(kind: 'rectangle' | 'entities') => void} options.onConfirm
   *   用户确认后发送的上下文类型。
   */
  constructor(view, { onConfirm, onCancel }) {
    /** @type {boolean} 宿主是否已进入选取态。 */
    this.armed = false
    this.view = view
    this.onConfirm = onConfirm
    this.onCancel = onCancel
    this.trackPointer = event => {
      if (this.armed && !this.root.contains(event.target))
        this.anchor = { x: event.clientX, y: event.clientY }
    }
    view.container.addEventListener('pointerdown', this.trackPointer, true)
    view.container.addEventListener('pointerup', this.trackPointer, true)
    this.root = document.createElement('div')
    this.root.className = 'et-dsh-pick-confirm'
    this.root.hidden = true
    this.root.setAttribute('role', 'dialog')
    this.root.setAttribute('aria-label', this.t('panelTitle'))
    this.countEl = document.createElement('span')
    this.countEl.className = 'et-dsh-pick-count'
    this.confirmEl = document.createElement('button')
    this.confirmEl.type = 'button'
    this.confirmEl.className = 'et-dsh-pick-primary'
    this.confirmEl.addEventListener('click', () => this.confirm())
    this.cancelEl = document.createElement('button')
    this.cancelEl.type = 'button'
    this.cancelEl.className = 'et-dsh-pick-ghost'
    this.cancelEl.addEventListener('click', () => this.cancel())
    this.root.append(this.countEl, this.confirmEl, this.cancelEl)
    view.container.appendChild(this.root)
    this.boundSync = () => this.sync()
    view.events.viewChanged.addEventListener(this.boundSync)
    const events = view.selectionSet.events
    events.selectionAdded.addEventListener(this.boundSync)
    events.selectionRemoved.addEventListener(this.boundSync)
    this.unsubscribe = getMarkupStore().subscribe(this.boundSync)
  }

  t(key, params) {
    const text = AcApI18n.t(`${I18N_ROOT}.${key}`)
    return params ? interpolate(text, params) : text
  }

  destroy() {
    const events = this.view.selectionSet.events
    events.selectionAdded.removeEventListener(this.boundSync)
    events.selectionRemoved.removeEventListener(this.boundSync)
    this.view.container.removeEventListener(
      'pointerdown',
      this.trackPointer,
      true
    )
    this.view.container.removeEventListener(
      'pointerup',
      this.trackPointer,
      true
    )
    this.unsubscribe?.()
    this.view.events.viewChanged.removeEventListener(this.boundSync)
    this.view.container.removeChild(this.root)
  }

  /** @param {boolean} armed 宿主切换选取态。 */
  setArmed(armed) {
    this.pendingKind = undefined
    this.anchor = undefined
    this.armed = armed
    if (!armed) this.hide()
    else this.sync()
  }

  /** 按当前选择刷新文案并定位。 */
  sync() {
    if (!this.armed) {
      this.hide()
      return
    }
    const { count, screenBox, reason } = this.pickState()
    if (!count) {
      this.hide()
      return
    }
    this.confirmEl.disabled = reason === 'tooMany'
    this.root.classList.toggle('et-dsh-pick-warn', reason === 'tooMany')
    this.countEl.textContent = this.t(
      reason === 'tooMany' ? 'tooMany' : 'selected',
      reason === 'tooMany' ? {} : { count }
    )
    this.confirmEl.textContent = this.t('confirm')
    this.cancelEl.textContent = this.t('cancel')
    this.root.hidden = false
    this.position(screenBox)
  }

  /**
   * 当前选中的批注/图元状态：数量、发送类型、屏幕框、禁用原因。
   * 批注选中始终优先（与侧栏旧交互保持一致的矩形语义）。
   */
  pickState() {
    const view = this.view
    const layoutId = view.activeLayoutBtrId
    if (!layoutId || layoutId !== view.modelSpaceBtrId)
      return { count: 0, kind: '', screenBox: undefined, reason: undefined }
    const record = getMarkupStore()?.get(getMarkupStore().selectedId)
    const point = selectedPoint(record, layoutId)
    if (point || selectedBounds(record, layoutId)) {
      return {
        count: 1,
        kind: point ? 'point' : 'rectangle',
        screenBox: markupScreenBox(record, view),
        reason: undefined
      }
    }
    const ids = view.selectionSet.ids
    if (!ids.length)
      return { count: 0, kind: '', screenBox: undefined, reason: undefined }
    if (ids.length > MAX_OBJECT_IDS)
      return {
        count: ids.length,
        kind: '',
        screenBox: undefined,
        reason: 'tooMany'
      }
    const filtered = selectedObjectIds(
      ids,
      AcApDocManager.instance.curDocument.database.tables.blockTable,
      layoutId
    )
    if (!filtered.length)
      return { count: 0, kind: '', screenBox: undefined, reason: undefined }
    return {
      count: filtered.length,
      kind: 'entities',
      screenBox: undefined,
      reason: undefined
    }
  }

  confirm() {
    const { count, kind } = this.pickState()
    if (!this.armed || !count || !kind) return
    // 宿主异步请求同一版本的快照，发送快照后才能清空选择。
    this.setArmed(false)
    this.pendingKind = kind
    this.onConfirm(kind)
  }

  cancel() {
    this.setArmed(false)
    this.clearSelection()
    this.onCancel()
  }

  clearSelection() {
    this.pendingKind = undefined
    this.view.selectionSet.clear()
    getMarkupStore()?.setSelectedId(undefined)
    this.hide()
  }

  hide() {
    this.root.hidden = true
  }

  /**
   * 把确认条定位到选中区域附近。批注有屏幕包围盒时放在它的上方，
   * 纯图元选区退化为画布底部，避免遍历实体几何。
   */
  position(box) {
    const container = this.view.container
    const containerRect = container.getBoundingClientRect()
    const { width, height } = this.root.getBoundingClientRect()
    let x = this.anchor
      ? this.anchor.x - containerRect.left
      : containerRect.width / 2
    let y = this.anchor
      ? this.anchor.y - containerRect.top
      : containerRect.height
    if (box) {
      const canvas = this.view.canvas.getBoundingClientRect()
      x = canvas.left - containerRect.left + (box.min.x + box.max.x) / 2
      y = canvas.top - containerRect.top + Math.min(box.min.y, box.max.y)
    }
    this.root.style.left =
      Math.max(8, Math.min(x - width / 2, containerRect.width - width - 8)) +
      'px'
    this.root.style.top =
      Math.max(
        8,
        Math.min(
          y < height + 16 ? y + 8 : y - height - 8,
          containerRect.height - height - 8
        )
      ) + 'px'
  }
}

/** 在 CAD 画布内完成“选取 → 悬浮确认/取消 → 加入聊天”的交互闭环。 */
import type { AcApMarkupRecord, AcTrView2d } from '@mlightcad/cad-simple-viewer'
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
} from './context.ts'
import { acuiManualText } from './locale.ts'

const I18N_ROOT = 'etDsh.pick'

/** 屏幕坐标(内容坐标空间的点)。 */
interface ScreenBox {
  min: { x: number; y: number }
  max: { x: number; y: number }
}

/**
 * 把任意批注几何的 WCS 包围盒转成 CSS 屏幕坐标。
 * 点状批注(text/stamp/symbol)退化为单点,无包围盒时返回 undefined。
 */
export function markupScreenBox(
  record: AcApMarkupRecord | undefined,
  view: AcTrView2d
): ScreenBox | undefined {
  if (!record) return undefined
  const bounds = markupGeometryBounds(record.geometry)
  if (bounds) {
    const min = view.worldToScreen({ x: bounds.min.x, y: bounds.min.y })
    const max = view.worldToScreen({ x: bounds.max.x, y: bounds.max.y })
    return { min, max }
  }
  const center = markupGeometryCenter(record.geometry)
  const p = view.worldToScreen(
    center as Parameters<typeof view.worldToScreen>[0]
  )
  return { min: { x: p.x, y: p.y }, max: { x: p.x, y: p.y } }
}

function interpolate(template: string, values: Record<string, unknown>) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template
  )
}

/** 选取确认条的可用开关与回填回调。 */
interface PickOptions {
  /** 当前会话是否已打开可引用的图纸。 */
  editing: () => boolean
  taskActive?: () => boolean
  onPurpose?: (purpose: string, kind: string) => void
  available: () => boolean
  /** 用户确认后发送的上下文类型。 */
  onTask?: (kind: string) => void
  onConfirm: (kind: 'rectangle' | 'entities' | 'point') => void
}

/**
 * 在 CAD 命令空闲时,为已有选区提供加入聊天的画布操作。
 */
export class CadPickConfirmation {
  private editing: () => boolean
  private onContextMenu: (event: MouseEvent) => void
  private requested = false
  private taskActive: () => boolean
  private purposeEls: HTMLButtonElement[]
  private onPurpose: NonNullable<PickOptions['onPurpose']>
  private available: () => boolean
  private view: AcTrView2d
  private onConfirm: (kind: 'rectangle' | 'entities' | 'point') => void
  private trackPointer: (event: PointerEvent) => void
  private root: HTMLDivElement
  private countEl: HTMLSpanElement
  private taskButton = document.createElement('button')
  private confirmEl: HTMLButtonElement
  private cancelEl: HTMLButtonElement
  private onCommandStart: () => void
  private onCommandEnd: () => void
  private boundSync: () => void
  private refreshFrame = 0
  private positionFrame = 0
  private anchor: { x: number; y: number } | undefined
  private dismissedKey: string | undefined
  /** 确认后宿主正在请求的上下文类型(宿主发回快照后清空选择)。 */
  pendingKind: string | undefined

  constructor(
    view: AcTrView2d,
    {
      onTask,
      onConfirm,
      onPurpose,
      taskActive,
      available,
      editing
    }: PickOptions
  ) {
    this.editing = editing
    this.onContextMenu = event => {
      if (
        !editing() ||
        view.isMouseNavigationGesture(event) ||
        view.isMouseSelectionGesture(event) ||
        AcApDocManager.instance.commandManager.activeCommand ||
        !this.pickState().count
      )
        return
      if (!available()) return
      event.preventDefault()
      this.anchor = { x: event.clientX, y: event.clientY }
      this.dismissedKey = undefined
      this.requested = true
      this.sync()
    }
    view.canvas.addEventListener('contextmenu', this.onContextMenu)
    this.available = available
    this.taskActive = taskActive ?? (() => false)
    this.view = view
    this.onConfirm = onConfirm
    this.onPurpose = onPurpose ?? (() => {})
    this.trackPointer = (event: PointerEvent) => {
      if (!this.root.contains(event.target as Node)) {
        if (event.type === 'pointerdown' && editing()) {
          this.requested = false
          this.hide()
        }
        this.anchor = { x: event.clientX, y: event.clientY }
      }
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
    this.purposeEls = []
    if (onPurpose) {
      for (const purpose of ['target', 'reference', 'preserve']) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'et-dsh-pick-purpose'
        button.dataset.purpose = purpose
        button.addEventListener('click', () => this.confirmPurpose(purpose))
        this.purposeEls.push(button)
      }
    }
    this.confirmEl = document.createElement('button')
    this.confirmEl.type = 'button'
    this.confirmEl.className = 'et-dsh-pick-primary'
    this.confirmEl.addEventListener('click', () => this.confirm())
    this.cancelEl = document.createElement('button')
    this.cancelEl.type = 'button'
    this.cancelEl.className = 'et-dsh-pick-ghost'
    this.cancelEl.addEventListener('click', () => this.cancel())
    this.taskButton.type = 'button'
    this.taskButton.className = 'et-dsh-pick-ghost'
    this.taskButton.onclick = () => {
      const { kind } = this.pickState()
      if (kind) {
        this.cancel()
        onTask?.(kind)
      }
    }
    this.root.append(
      this.taskButton,
      this.countEl,
      ...this.purposeEls,
      this.confirmEl,
      this.cancelEl
    )
    // 浮条上的点击不能冒泡成 CAD 画布上的一次点选。
    for (const type of [
      'pointerdown',
      'pointerup',
      'mousedown',
      'mouseup',
      'click',
      'dblclick'
    ]) {
      this.root.addEventListener(type, event => event.stopPropagation())
    }
    view.container.appendChild(this.root)
    this.onCommandStart = () => {
      this.requested = false
      this.hide()
    }
    this.onCommandEnd = () => {
      cancelAnimationFrame(this.refreshFrame)
      this.refreshFrame = requestAnimationFrame(() => this.sync())
    }
    view.editor.events.commandWillStart.addEventListener(this.onCommandStart)
    view.editor.events.commandEnded.addEventListener(this.onCommandEnd)
    // Pan/zoom changes coordinates, not the selection or translated labels.
    this.boundSync = () => {
      if (this.root.hidden || this.positionFrame) return
      this.positionFrame = requestAnimationFrame(() => {
        this.positionFrame = 0
        if (this.root.hidden) return
        const store = getMarkupStore()
        const record = store.selectedId
          ? store.get(store.selectedId)
          : undefined
        this.position(markupScreenBox(record, view))
      })
    }
    view.events.viewChanged.addEventListener(this.boundSync)
  }

  t(key: string, params?: Record<string, unknown>) {
    const text = AcApI18n.t(`${I18N_ROOT}.${key}`)
    return params ? interpolate(text, params) : text
  }

  destroy() {
    this.view.canvas.removeEventListener('contextmenu', this.onContextMenu)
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
    this.view.editor.events.commandWillStart.removeEventListener(
      this.onCommandStart
    )
    this.view.editor.events.commandEnded.removeEventListener(this.onCommandEnd)
    cancelAnimationFrame(this.refreshFrame)
    cancelAnimationFrame(this.positionFrame)
    this.view.events.viewChanged.removeEventListener(this.boundSync)
    this.view.container.removeChild(this.root)
  }

  /** 按当前选择刷新文案并定位。 */
  sync() {
    if (
      (this.editing() && !this.requested) ||
      !this.available() ||
      AcApDocManager.instance.commandManager.activeCommand
    ) {
      this.hide()
      return
    }
    const { count, screenBox, reason } = this.pickState()
    if (
      this.dismissedKey !== undefined &&
      this.selectionKey() !== this.dismissedKey
    ) {
      this.dismissedKey = undefined
      this.pendingKind = undefined
    }
    if (!count || this.dismissedKey !== undefined) {
      this.hide()
      return
    }
    this.taskButton.textContent = acuiManualText('modify')
    this.taskButton.disabled = reason === 'tooMany'
    this.confirmEl.disabled = reason === 'tooMany'
    this.root.classList.toggle('et-dsh-pick-warn', reason === 'tooMany')
    this.countEl.textContent = this.t(
      reason === 'tooMany' ? 'tooMany' : 'selected',
      reason === 'tooMany' ? {} : { count }
    )
    this.confirmEl.textContent = this.t('confirm')
    this.cancelEl.textContent = this.t('cancel')
    const showPurpose = reason !== 'tooMany' && this.taskActive()
    for (const button of this.purposeEls) {
      button.hidden = !showPurpose
      if (showPurpose) {
        const purpose = button.dataset.purpose!
        button.textContent = this.t(
          `purpose${purpose[0].toUpperCase()}${purpose.slice(1)}`
        )
      }
    }
    this.root.hidden = false
    this.position(screenBox)
  }

  /**
   * 当前选中的批注/图元状态:数量、发送类型、屏幕框、禁用原因。
   * 批注选中始终优先(与侧栏旧交互保持一致的矩形语义)。
   */
  pickState(): {
    count: number
    kind: '' | 'point' | 'rectangle' | 'entities'
    screenBox: ScreenBox | undefined
    reason: 'tooMany' | undefined
  } {
    const view = this.view
    const layoutId = view.activeLayoutBtrId
    if (!layoutId || layoutId !== view.modelSpaceBtrId)
      return { count: 0, kind: '', screenBox: undefined, reason: undefined }
    const record = getMarkupStore()?.get(
      getMarkupStore().selectedId as string
    ) as AcApMarkupRecord | undefined
    const point = selectedPoint(record, layoutId)
    if (point || selectedBounds(record, layoutId)) {
      return {
        count: 1,
        kind: point ? 'point' : 'rectangle',
        screenBox: markupScreenBox(record, view),
        reason: undefined
      }
    }
    const ids = view.selectionSet.ids as string[]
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

  selectionKey() {
    return JSON.stringify([
      this.view.activeLayoutBtrId,
      getMarkupStore().selectedId,
      (this.view.selectionSet.ids as string[]).slice()
    ])
  }

  confirm() {
    const { count, kind } = this.pickState()
    if (
      this.root.hidden ||
      !this.available() ||
      AcApDocManager.instance.commandManager.activeCommand ||
      !count ||
      !kind
    )
      return
    // 宿主异步请求同一版本的快照,发送快照后才能清空选择。
    this.cancel()
    this.pendingKind = kind
    this.onConfirm(kind)
  }

  /** 用途按钮与“加入聊天”同一条快照通道，快照落到任务引用里。 */
  confirmPurpose(purpose: string) {
    const { count, kind } = this.pickState()
    if (
      this.root.hidden ||
      !this.available() ||
      !this.taskActive() ||
      AcApDocManager.instance.commandManager.activeCommand ||
      !count ||
      !kind
    )
      return
    this.cancel()
    this.pendingKind = kind
    this.onPurpose(purpose, kind)
  }

  cancel() {
    this.pendingKind = undefined
    this.dismissedKey = this.selectionKey()
    this.hide()
  }

  clearSelection() {
    this.pendingKind = undefined
    this.view.selectionSet.clear()
    getMarkupStore()?.setSelectedId(undefined)
    this.hide()
  }

  hide() {
    if (!this.root.hidden) this.root.hidden = true
  }

  /**
   * 把确认条定位到选中区域附近。批注有屏幕包围盒时放在它的上方,
   * 纯图元选区退化为画布底部,避免遍历实体几何。
   */
  position(box?: ScreenBox) {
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
      Math.max(55, Math.min(x - width / 2, containerRect.width - width - 67)) +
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

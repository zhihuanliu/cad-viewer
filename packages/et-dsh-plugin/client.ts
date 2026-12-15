/**
 * 把 DSH 会话附件交给侧栏内的开源 CAD 查看器。
 *
 * DSH 客户端以独立脚本加载本文件(window.__ModuleLoader__.load),
 * 因此保持无 import/export 的脚本形态,依赖在 factory(require) 中获得。
 */

/** 本文件用到的 React 钩子最小面(DMSH 宿主提供 react 运行时)。 */
// 类型查询会在编译时擦除，侧栏仍能作为宿主的普通脚本加载。
type FrameRequest = import('./frame-requests.js').FrameRequest
type ContextRequest = import('./frame-requests.js').ContextRequest

type TaskSummary = NonNullable<
  Awaited<ReturnType<typeof import('./host/vault.js').getTask>>
>
type TaskRecord = Required<TaskSummary>
type Candidate = TaskRecord['rounds'][number]['candidates'][number]
type RegisteredDrawing = ReturnType<
  typeof import('./host/vault.js').publicDrawing
>
type VersionComparison = Awaited<
  ReturnType<typeof import('./host/vault.js').compareVersions>
>
type TaskStatus =
  | string
  | { key: string; params: Record<string, unknown> }
  | null
type PreviewState = {
  groups: {
    groupId: string
    intent: string
    label: string
    accepted: boolean
  }[]
  failed: { error: string }[]
}
interface ReactLike {
  createElement: (
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => void
  useRef: <T>(initial: T) => { current: T }
  useState: <T>(initial: T) => [T, (next: T | ((prev: T) => T)) => void]
}

/** DSH 客户端模块加载器。 */
interface DshModuleLoader {
  load(entry: {
    id: string
    factory: (require: (id: string) => unknown) => unknown
  }): void
}

;(
  window as unknown as { __ModuleLoader__: DshModuleLoader }
).__ModuleLoader__.load({
  id: '@local/et-dsh-plugin',
  factory(require: (id: string) => unknown) {
    const {
      createElement: h,
      useEffect,
      useRef,
      useState
    } = require('react') as ReactLike
    const TAB_KIND = 'et-cad'
    const TAB_ID = '@local/et-dsh-plugin/et-cad-viewer'
    const NS = 'etDsh'
    const routeRoot = window.location.pathname?.startsWith('/dsh/')
      ? '/dsh/et-dsh'
      : '/et-dsh'
    const FILE_PREFIX = 'dsh-resource://file/session/'
    const drawingName = /\.(dwg|dxf)$/i
    // 样式随 DSH 插槽加载,继承宿主主题,并限制在插件自己的侧栏内。
    // 使用宿主主题变量(--dsw-alias-*)而非大面积品牌色:宿主右侧栏面板本身是
    // 浅蓝渐变背景,满宽亮蓝按钮会把“点击瞬间”渲染成一片蓝色,观感突兀。
    const panelStyles = `
      .et-cad-files {display:grid;gap:4px;max-height:36vh;overflow:auto}
      .et-cad-files button {text-align:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:6px 8px;background:transparent;color:inherit;border:none;border-radius:6px;cursor:pointer}
      .et-cad-files button:hover,.et-cad-files button[aria-current=true] {background:color-mix(in srgb,currentColor 9%,transparent)}
      .et-cad-files input {width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#aaa);background:inherit;color:inherit;padding:6px;border-radius:6px}
      .et-cad-draft-toolbar {
        padding: 10px 12px 9px;
        border-bottom: 1px solid var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 13%, Canvas));
        background: var(--dsw-alias-bg-base, Canvas);
        color: var(--dsw-alias-label-primary, CanvasText);
        font-size: 12px;
        line-height: 1.5;
        flex: none;
        min-width: 0;
      }
      .et-cad-toolbar-note {
        display: flex;
        align-items: baseline;
        gap: 6px;
        margin-top: 6px;
        color: var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, Canvas));
        overflow-wrap: anywhere;
      }
      .et-cad-toolbar-note[data-tone="feedback"] { color: inherit; }
      .et-cad-toolbar-source {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 600;
      }
      .et-cad-task-card {
        flex: none;
        max-height: 46%;
        overflow: auto;
        padding: 10px 12px;
        border-bottom: 1px solid var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 13%, Canvas));
        background: var(--dsw-alias-bg-base, Canvas);
        color: var(--dsw-alias-label-primary, CanvasText);
        font-size: 12px;
        line-height: 1.5;
        min-width: 0;
      }
      .et-cad-task-header {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 6px;
        flex-wrap: wrap;
      }
      .et-cad-task-title {
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .et-cad-badge {
        padding: 1px 7px;
        border-radius: 999px;
        background: color-mix(in srgb, CanvasText 10%, transparent);
        white-space: nowrap;
      }
      .et-cad-badge[data-tone='accent'] {
        background: #315fdb1a;
        color: #315fdb;
      }
      .et-cad-badge[data-tone='warn'] {
        background: #c2410c1a;
        color: #c2410c;
      }
      .et-cad-task-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-top: 6px;
      }
      .et-cad-task-button {
        box-sizing: border-box;
        padding: 3px 10px;
        border: 1px solid var(--dsw-alias-border-l3, color-mix(in srgb, CanvasText 20%, Canvas));
        border-radius: 9px;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
      .et-cad-task-button:hover {
        background: color-mix(in srgb, CanvasText 8%, transparent);
      }
      .et-cad-task-button[data-kind='primary'] {
        background: CanvasText;
        border-color: transparent;
        color: Canvas;
        font-weight: 600;
      }
      .et-cad-task-button:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .et-cad-ref-row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 4px;
        min-width: 0;
      }
      .et-cad-purpose-tag {
        flex: none;
        padding: 0 7px;
        border-radius: 7px;
        font-weight: 600;
      }
      .et-cad-purpose-tag[data-purpose='target'] {
        background: #b453091a;
        color: #b45309;
      }
      .et-cad-purpose-tag[data-purpose='reference'] {
        background: #0369a11a;
        color: #0369a1;
      }
      .et-cad-purpose-tag[data-purpose='preserve'] {
        background: #15803d1a;
        color: #15803d;
      }
      .et-cad-ref-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1 1 auto;
      }
      .et-cad-candidate {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 4px;
        flex-wrap: wrap;
      }
      .et-cad-candidate-summary {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex: 1 1 auto;
        min-width: 60px;
      }
      .et-cad-section-label {
        margin-top: 8px;
        font-weight: 600;
        opacity: 0.8;
      }
      .et-cad-history-row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 4px;
        flex-wrap: wrap;
      }
      .et-cad-history-note {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1 1 auto;
        opacity: 0.75;
      }
      .et-cad-conflict-box {
        margin-top: 6px;
        padding: 6px 8px;
        border: 1px solid #c2410c55;
        border-radius: 10px;
        background: #c2410c12;
      }
      .et-cad-task-select {
        box-sizing: border-box;
        width: 100%;
        min-height: 28px;
        padding-inline: 8px;
        margin-top: 4px;
        border: 1px solid var(--dsw-alias-border-l3, color-mix(in srgb, CanvasText 20%, Canvas));
        border-radius: 8px;
        background: var(--dsw-alias-bg-base, Canvas);
        color: inherit;
        font: inherit;
      }
      .et-cad-compare-box {
        margin-top: 6px;
        border-top: 1px dashed var(--dsw-alias-border-l2, color-mix(in srgb, CanvasText 13%, Canvas));
        padding-top: 6px;
      }
    `
    // 状态占位符插值：{version}、{label} 等。
    function interpolate(template: string, values: Record<string, unknown>) {
      return Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
        template
      )
    }
    /** 侧栏文案(与 DSH 一样按 7 个语言文件补全)。 */
    const messages: Record<string, Record<string, string>> = {
      zh: {
        title: 'CAD 图纸',
        attachments: '会话图纸',
        empty: '请在会话中上传 DWG 或 DXF 图纸。',
        loadingViewer: '正在启动 CAD 查看器…',
        opening: '正在打开图纸…',
        openFailed: '无法打开图纸，请重试。',
        listFailed: '无法读取会话图纸列表。',
        viewerFailed: '无法启动 CAD 查看器。',
        waitingForAttachment: '正在等待会话图纸…',
        description: '使用 CAD 工具栏查看 DWG 和 DXF 图纸。',
        duplicateName: '有同名图纸，请从列表选择原图。',
        entityCount: '{count} 个图元',
        modelSpaceOnly: '请切换到模型空间后添加。',
        tooManyEntities: '所选图元超过 200 个，请缩小选区。',
        addingContext: '正在添加到草稿…',
        contextStale: '图纸或选区已变化，请重新选择。',
        contextAdded: '已添加到当前会话草稿。',
        draftUnavailable: '当前草稿暂时无法编辑，请稍后再试。',
        newTask: '新建改图任务',
        workspaceFiles: '工作区图纸',
        taskList: '会话改图任务',
        noTask: '选择图纸后新建改图任务，或在任务列表中继续。',
        taskTitle: '改图任务',
        baselineBadge: '底稿 V{version}',
        adoptedBadge: '当前采用 V{version}',
        draftBadge: '待采用',
        requirementLabel: '要求：',
        refsLabel: '引用',
        refTarget: '目标',
        refReference: '参考',
        refPreserve: '保留',
        locate: '定位',
        locateHint: '打开目标图纸后定位',
        candidateSourceStructured: '结构化改动',
        candidateSourceWholeDxf: '整图修订',
        candidateSourceSuggestion: '检查意见',
        candidatePending: '待处理',
        candidateAdopted: '已采用 V{version}',
        candidateRejected: '已拒绝',
        adopt: '采用',
        preview: '预览',
        roundTitle: '第 {round} 轮',
        conflictNewer: '目标图纸已有新版本 V{version}，当前方案基于旧底稿。',
        redoOnVersion: '基于 V{version} 重做',
        viewChanges: '查看 V{from} → V{to} 变化',
        versionHistory: '版本历史',
        openVersion: '打开',
        compareVersions: '对比',
        restoreHere: '恢复到此版',
        compareTarget: '对比 V{from} 与 V{to}',
        noStructuredDiff: '整图候选无对象级差异数据',
        delivered: '已交付 V{version}，文件已加入草稿',
        adoptOk: '已采用为 V{version}',
        adoptConflict: '采用冲突：底稿已过期',
        refAdded: '已添加{label}引用',
        restoreOk: '已从 V{from} 恢复为 V{to}',
        taskCreated: '已创建任务，底稿 V{version}',
        rebasedOk: '已切换底稿到 V{version}',
        historyEmpty: '暂无版本记录',
        drawingsEmpty: '工作区暂无已登记图纸',
        closeTask: '结束任务',
        busy: '处理中…',
        loading: '加载中…',
        previewStructured: '结构化预览',
        previewReady: '预览就绪：可逐组取舍后导出采用',
        previewFailed: '预览失败：{reason}',
        groupAdopt: '采用',
        groupUndo: '撤销',
        exportAdopt: '导出并采用',
        closePreview: '关闭预览'
      },
      en: {
        title: 'CAD drawings',
        attachments: 'Session drawings',
        empty: 'Upload a DWG or DXF drawing in the conversation.',
        loadingViewer: 'Starting the CAD viewer…',
        opening: 'Opening drawing…',
        openFailed: 'Could not open the drawing. Try again.',
        listFailed: 'Could not load the session drawings.',
        viewerFailed: 'Could not start the CAD viewer.',
        waitingForAttachment: 'Waiting for the session drawing…',
        description: 'Preview DWG and DXF drawings with the CAD toolbar.',
        duplicateName:
          'Several drawings share this name. Choose the source from the list.',
        entityCount: '{count} objects',
        modelSpaceOnly: 'Switch to Model space to add CAD context.',
        tooManyEntities: 'Select 200 objects or fewer.',
        addingContext: 'Adding to draft…',
        contextStale: 'The drawing or selection changed. Select it again.',
        contextAdded: 'Added to this conversation draft.',
        draftUnavailable: 'The draft is unavailable for editing. Try again.',
        newTask: 'Start a modification task',
        workspaceFiles: 'Workspace drawings',
        taskList: 'Modification tasks',
        noTask:
          'Select a drawing to start a task, or resume one from the list.',
        taskTitle: 'Modification task',
        baselineBadge: 'Baseline V{version}',
        adoptedBadge: 'Current V{version}',
        draftBadge: 'Pending',
        requirementLabel: 'Requirement: ',
        refsLabel: 'References',
        refTarget: 'Target',
        refReference: 'Reference',
        refPreserve: 'Preserve',
        locate: 'Locate',
        locateHint: 'Open the target drawing to locate.',
        candidateSourceStructured: 'Structured changes',
        candidateSourceWholeDxf: 'Whole-drawing revision',
        candidateSourceSuggestion: 'Review note',
        candidatePending: 'Pending',
        candidateAdopted: 'Adopted as V{version}',
        candidateRejected: 'Rejected',
        adopt: 'Adopt',
        preview: 'Preview',
        roundTitle: 'Round {round}',
        conflictNewer:
          'The drawing already has version V{version}; this plan is based on an older baseline.',
        redoOnVersion: 'Redo on V{version}',
        viewChanges: 'View V{from} → V{to} changes',
        versionHistory: 'Version history',
        openVersion: 'Open',
        compareVersions: 'Compare',
        restoreHere: 'Restore here',
        compareTarget: 'Compare V{from} and V{to}',
        noStructuredDiff: 'No object-level diff data for this revision',
        delivered: 'Delivered as V{version}; the file was added to the draft',
        adoptOk: 'Adopted as V{version}',
        adoptConflict: 'Adoption conflict: the baseline is stale',
        refAdded: 'Added {label} reference',
        restoreOk: 'Restored V{from} content as V{to}',
        taskCreated: 'Task created; baseline V{version}',
        rebasedOk: 'Baseline switched to V{version}',
        historyEmpty: 'No version records yet',
        drawingsEmpty: 'No registered workspace drawings yet',
        closeTask: 'End task',
        busy: 'Working…',
        loading: 'Loading…',
        previewStructured: 'Structured preview',
        previewReady: 'Preview ready: pick groups, then export & adopt',
        previewFailed: 'Preview failed: {reason}',
        groupAdopt: 'Apply',
        groupUndo: 'Undo',
        exportAdopt: 'Export & adopt',
        closePreview: 'Close preview'
      },
      ja: {
        title: 'CAD 図面',
        attachments: 'セッションの図面',
        empty: '会話に DWG または DXF 図面をアップロードしてください。',
        loadingViewer: 'CAD ビューアーを起動しています…',
        opening: '図面を開いています…',
        openFailed: '図面を開けませんでした。もう一度お試しください。',
        listFailed: 'セッションの図面一覧を取得できませんでした。',
        viewerFailed: 'CAD ビューアーを起動できませんでした。',
        waitingForAttachment: 'セッションの図面を待っています…',
        description: 'CAD ツールバーで DWG および DXF 図面をプレビューします。',
        duplicateName:
          '同名の図面があります。一覧から元の図面を選択してください。',
        entityCount: '図形 {count} 個',
        modelSpaceOnly: 'モデル空間に切り替えてから追加してください。',
        tooManyEntities: '選択する図形を 200 個以下にしてください。',
        addingContext: '下書きに追加しています…',
        contextStale:
          '図面または選択範囲が変更されました。もう一度選択してください。',
        contextAdded: 'この会話の下書きに追加しました。',
        draftUnavailable: '下書きを編集できません。もう一度お試しください。',
        newTask: '変更タスクを作成',
        workspaceFiles: 'ワークスペースの図面',
        taskList: '会話の変更タスク',
        noTask: '図面を選んでタスクを作成するか、一覧から再開してください。',
        taskTitle: '図面変更タスク',
        baselineBadge: '基準版 V{version}',
        adoptedBadge: '採用版 V{version}',
        draftBadge: '採用待ち',
        requirementLabel: '要件：',
        refsLabel: '参照項目',
        refTarget: '変更対象',
        refReference: '参照',
        refPreserve: '保持',
        locate: '位置を表示',
        locateHint: '対象図面を開いて位置を表示してください',
        candidateSourceStructured: '構造化変更',
        candidateSourceWholeDxf: '図面全体の改訂',
        candidateSourceSuggestion: 'レビュー所見',
        candidatePending: '処理待ち',
        candidateAdopted: 'V{version} として採用済み',
        candidateRejected: '却下済み',
        adopt: '採用',
        preview: 'プレビュー',
        roundTitle: '第 {round} ラウンド',
        conflictNewer:
          '対象図面は V{version} に更新されました。この案は旧版に基づいています。',
        redoOnVersion: 'V{version} を基に再作成',
        viewChanges: 'V{from} → V{to} の変更を表示',
        versionHistory: '版履歴',
        openVersion: '開く',
        compareVersions: '比較',
        restoreHere: 'この版を復元',
        compareTarget: 'V{from} と V{to} を比較',
        noStructuredDiff: '図面全体の改訂には図形別の差分情報がありません',
        delivered: 'V{version} を納品し、下書きにファイルを追加しました',
        adoptOk: 'V{version} として採用しました',
        adoptConflict: '基準版が古いため採用できません',
        refAdded: '{label}の参照を追加しました',
        restoreOk: 'V{from} を V{to} として復元しました',
        taskCreated: '基準版 V{version} でタスクを作成しました',
        rebasedOk: '基準版を V{version} に変更しました',
        historyEmpty: '版履歴はまだありません',
        drawingsEmpty: '登録された図面はありません',
        closeTask: 'タスクを閉じる',
        busy: '処理中…',
        loading: '読み込み中…',
        previewStructured: '構造化変更のプレビュー',
        previewReady: '各グループを確認してから書き出して採用できます',
        previewFailed: 'プレビュー失敗：{reason}',
        groupAdopt: '適用',
        groupUndo: '取り消し',
        exportAdopt: '書き出して採用',
        closePreview: 'プレビューを閉じる'
      },
      ko: {
        title: 'CAD 도면',
        attachments: '세션 도면',
        empty: '대화에 DWG 또는 DXF 도면을 업로드하세요.',
        loadingViewer: 'CAD 뷰어를 시작하는 중…',
        opening: '도면을 여는 중…',
        openFailed: '도면을 열 수 없습니다. 다시 시도하세요.',
        listFailed: '세션 도면 목록을 불러올 수 없습니다.',
        viewerFailed: 'CAD 뷰어를 시작할 수 없습니다.',
        waitingForAttachment: '세션 도면을 기다리는 중…',
        description: 'CAD 도구 모음으로 DWG 및 DXF 도면을 미리 봅니다.',
        duplicateName:
          '이름이 같은 도면이 있습니다. 목록에서 원본을 선택하세요.',
        entityCount: '객체 {count}개',
        modelSpaceOnly: '모형 공간으로 전환한 뒤 추가하세요.',
        tooManyEntities: '객체를 200개 이하로 선택하세요.',
        addingContext: '초안에 추가하는 중…',
        contextStale: '도면 또는 선택 항목이 변경되었습니다. 다시 선택하세요.',
        contextAdded: '이 대화의 초안에 추가했습니다.',
        draftUnavailable: '초안을 편집할 수 없습니다. 다시 시도하세요.',
        newTask: '도면 수정 작업 만들기',
        workspaceFiles: '작업 공간 도면',
        taskList: '대화의 수정 작업',
        noTask: '도면을 선택해 작업을 만들거나 목록에서 이어서 작업하세요.',
        taskTitle: '도면 수정 작업',
        baselineBadge: '기준 버전 V{version}',
        adoptedBadge: '현재 채택 버전 V{version}',
        draftBadge: '채택 대기',
        requirementLabel: '요구 사항',
        refsLabel: '참조 항목',
        refTarget: '수정 대상',
        refReference: '참조',
        refPreserve: '보존',
        locate: '위치 표시',
        locateHint: '대상 도면을 열어 위치를 확인하세요',
        candidateSourceStructured: '구조화된 변경',
        candidateSourceWholeDxf: '전체 도면 수정',
        candidateSourceSuggestion: '검토 의견',
        candidatePending: '처리 대기',
        candidateAdopted: 'V{version}으로 채택됨',
        candidateRejected: '거부됨',
        adopt: '채택',
        preview: '미리 보기',
        roundTitle: '{round}차',
        conflictNewer:
          '대상 도면은 V{version}으로 갱신되었습니다. 이 제안은 이전 버전을 기준으로 합니다.',
        redoOnVersion: 'V{version} 기준으로 다시 작성',
        viewChanges: 'V{from} → V{to} 변경 보기',
        versionHistory: '버전 이력',
        openVersion: '열기',
        compareVersions: '비교',
        restoreHere: '이 버전 복원',
        compareTarget: 'V{from}과 V{to} 비교',
        noStructuredDiff: '전체 도면 수정에는 객체별 차이 정보가 없습니다',
        delivered: 'V{version}을 전달하고 초안에 파일을 추가했습니다',
        adoptOk: 'V{version}으로 채택했습니다',
        adoptConflict: '기준 버전이 오래되어 채택할 수 없습니다',
        refAdded: '{label} 참조를 추가했습니다',
        restoreOk: 'V{from}을 V{to}로 복원했습니다',
        taskCreated: '기준 버전 V{version}으로 작업을 만들었습니다',
        rebasedOk: '기준 버전을 V{version}으로 바꿨습니다',
        historyEmpty: '버전 이력이 없습니다',
        drawingsEmpty: '등록된 작업 공간 도면이 없습니다',
        closeTask: '작업 닫기',
        busy: '처리 중…',
        loading: '불러오는 중…',
        previewStructured: '구조화된 변경 미리 보기',
        previewReady: '그룹별로 확인한 뒤 내보내고 채택하세요',
        previewFailed: '미리 보기 실패: {reason}',
        groupAdopt: '적용',
        groupUndo: '실행 취소',
        exportAdopt: '내보내고 채택',
        closePreview: '미리 보기 닫기'
      },
      tr: {
        title: 'CAD çizimleri',
        attachments: 'Oturum çizimleri',
        empty: 'Sohbete bir DWG veya DXF çizimi yükleyin.',
        loadingViewer: 'CAD görüntüleyici başlatılıyor…',
        opening: 'Çizim açılıyor…',
        openFailed: 'Çizim açılamadı. Tekrar deneyin.',
        listFailed: 'Oturum çizimleri yüklenemedi.',
        viewerFailed: 'CAD görüntüleyici başlatılamadı.',
        waitingForAttachment: 'Oturum çizimi bekleniyor…',
        description: 'CAD araç çubuğuyla DWG ve DXF çizimlerini önizleyin.',
        duplicateName:
          'Aynı adlı birden fazla çizim var. Kaynağı listeden seçin.',
        entityCount: '{count} nesne',
        modelSpaceOnly: 'Eklemek için model alanına geçin.',
        tooManyEntities: 'En fazla 200 nesne seçin.',
        addingContext: 'Taslağa ekleniyor…',
        contextStale: 'Çizim veya seçim değişti. Yeniden seçin.',
        contextAdded: 'Bu sohbetin taslağına eklendi.',
        draftUnavailable: 'Taslak düzenlenemiyor. Tekrar deneyin.',
        newTask: 'Çizim değişikliği başlat',
        workspaceFiles: 'Çalışma alanı çizimleri',
        taskList: 'Sohbet görevleri',
        noTask:
          'Bir çizim seçerek görev başlatın veya listedeki göreve devam edin.',
        taskTitle: 'Çizim değişikliği',
        baselineBadge: 'Temel sürüm V{version}',
        adoptedBadge: 'Kabul edilen V{version}',
        draftBadge: 'Kabul bekliyor',
        requirementLabel: 'Gereksinim',
        refsLabel: 'Başvurular',
        refTarget: 'Hedef',
        refReference: 'Referans',
        refPreserve: 'Koru',
        locate: 'Konumu göster',
        locateHint: 'Konumu görmek için hedef çizimi açın',
        candidateSourceStructured: 'Yapılandırılmış değişiklikler',
        candidateSourceWholeDxf: 'Tam çizim revizyonu',
        candidateSourceSuggestion: 'İnceleme notu',
        candidatePending: 'Bekliyor',
        candidateAdopted: 'V{version} olarak kabul edildi',
        candidateRejected: 'Reddedildi',
        adopt: 'Kabul et',
        preview: 'Önizle',
        roundTitle: '{round}. tur',
        conflictNewer:
          'Hedef çizim V{version} sürümüne güncellendi. Öneri eski sürüme dayanıyor.',
        redoOnVersion: 'V{version} üzerinden yeniden yap',
        viewChanges: 'V{from} → V{to} değişikliklerini göster',
        versionHistory: 'Sürüm geçmişi',
        openVersion: 'Aç',
        compareVersions: 'Karşılaştır',
        restoreHere: 'Bu sürümü geri yükle',
        compareTarget: 'V{from} ile V{to} karşılaştırması',
        noStructuredDiff: 'Tam revizyon için nesne düzeyinde fark bilgisi yok',
        delivered: 'V{version} teslim edildi ve dosya taslağa eklendi',
        adoptOk: 'V{version} olarak kabul edildi',
        adoptConflict: 'Temel sürüm güncel olmadığı için kabul edilemedi',
        refAdded: '{label} başvurusu eklendi',
        restoreOk: 'V{from}, V{to} olarak geri yüklendi',
        taskCreated: 'V{version} temel alınarak görev oluşturuldu',
        rebasedOk: 'Temel sürüm V{version} oldu',
        historyEmpty: 'Henüz sürüm kaydı yok',
        drawingsEmpty: 'Çalışma alanında kayıtlı çizim yok',
        closeTask: 'Görevi kapat',
        busy: 'İşleniyor…',
        loading: 'Yükleniyor…',
        previewStructured: 'Yapılandırılmış önizleme',
        previewReady: 'Grupları seçip dışa aktararak kabul edebilirsiniz',
        previewFailed: 'Önizleme başarısız: {reason}',
        groupAdopt: 'Uygula',
        groupUndo: 'Geri al',
        exportAdopt: 'Dışa aktar ve kabul et',
        closePreview: 'Önizlemeyi kapat'
      },
      cs: {
        title: 'Výkresy CAD',
        attachments: 'Výkresy relace',
        empty: 'Nahrajte do konverzace výkres DWG nebo DXF.',
        loadingViewer: 'Spouští se prohlížeč CAD…',
        opening: 'Otevírá se výkres…',
        openFailed: 'Výkres nelze otevřít. Zkuste to znovu.',
        listFailed: 'Seznam výkresů relace nelze načíst.',
        viewerFailed: 'Prohlížeč CAD nelze spustit.',
        waitingForAttachment: 'Čeká se na výkres relace…',
        description: 'Náhled výkresů DWG a DXF s panelem nástrojů CAD.',
        duplicateName:
          'Více výkresů má stejný název. Vyberte zdroj ze seznamu.',
        entityCount: 'Počet objektů: {count}',
        modelSpaceOnly: 'Před přidáním přepněte do modelového prostoru.',
        tooManyEntities: 'Vyberte nejvýše 200 objektů.',
        addingContext: 'Přidává se do konceptu…',
        contextStale: 'Výkres nebo výběr se změnil. Vyberte ho znovu.',
        contextAdded: 'Přidáno do konceptu této konverzace.',
        draftUnavailable: 'Koncept nelze upravit. Zkuste to znovu.',
        newTask: 'Zahájit úpravu výkresu',
        workspaceFiles: 'Výkresy pracovního prostoru',
        taskList: 'Úlohy v konverzaci',
        noTask:
          'Vyberte výkres a založte úlohu nebo pokračujte výběrem ze seznamu.',
        taskTitle: 'Úprava výkresu',
        baselineBadge: 'Výchozí verze V{version}',
        adoptedBadge: 'Přijatá verze V{version}',
        draftBadge: 'Čeká na přijetí',
        requirementLabel: 'Požadavek',
        refsLabel: 'Odkazy',
        refTarget: 'Cíl',
        refReference: 'Předloha',
        refPreserve: 'Zachovat',
        locate: 'Najít ve výkresu',
        locateHint: 'Pro zobrazení polohy otevřete cílový výkres',
        candidateSourceStructured: 'Strukturované změny',
        candidateSourceWholeDxf: 'Revize celého výkresu',
        candidateSourceSuggestion: 'Připomínka',
        candidatePending: 'Čeká na zpracování',
        candidateAdopted: 'Přijato jako V{version}',
        candidateRejected: 'Zamítnuto',
        adopt: 'Přijmout',
        preview: 'Náhled',
        roundTitle: 'Kolo {round}',
        conflictNewer:
          'Výkres již má verzi V{version}. Návrh vychází ze starší verze.',
        redoOnVersion: 'Přepracovat podle V{version}',
        viewChanges: 'Zobrazit změny V{from} → V{to}',
        versionHistory: 'Historie verzí',
        openVersion: 'Otevřít',
        compareVersions: 'Porovnat',
        restoreHere: 'Obnovit tuto verzi',
        compareTarget: 'Porovnání V{from} a V{to}',
        noStructuredDiff:
          'Pro celý výkres nejsou rozdíly po objektech k dispozici',
        delivered: 'Verze V{version} byla dodána a soubor přidán do konceptu',
        adoptOk: 'Přijato jako V{version}',
        adoptConflict: 'Výchozí verze je zastaralá',
        refAdded: 'Přidán odkaz typu {label}',
        restoreOk: 'V{from} obnovena jako V{to}',
        taskCreated: 'Úloha vytvořena z verze V{version}',
        rebasedOk: 'Výchozí verze změněna na V{version}',
        historyEmpty: 'Historie verzí je prázdná',
        drawingsEmpty: 'V pracovním prostoru nejsou registrované výkresy',
        closeTask: 'Zavřít úlohu',
        busy: 'Zpracovává se…',
        loading: 'Načítání…',
        previewStructured: 'Náhled strukturovaných změn',
        previewReady: 'Vyberte skupiny a poté změny exportujte a přijměte',
        previewFailed: 'Náhled se nezdařil: {reason}',
        groupAdopt: 'Použít',
        groupUndo: 'Vrátit',
        exportAdopt: 'Exportovat a přijmout',
        closePreview: 'Zavřít náhled'
      },
      ar: {
        title: 'رسومات CAD',
        attachments: 'رسومات الجلسة',
        empty: 'حمّل رسمًا بتنسيق DWG أو DXF في المحادثة.',
        loadingViewer: 'جارٍ تشغيل عارض CAD…',
        opening: 'جارٍ فتح الرسم…',
        openFailed: 'تعذر فتح الرسم. حاول مرة أخرى.',
        listFailed: 'تعذر تحميل قائمة رسومات الجلسة.',
        viewerFailed: 'تعذر تشغيل عارض CAD.',
        waitingForAttachment: 'جارٍ انتظار رسم الجلسة…',
        description: 'عاين رسومات DWG وDXF باستخدام شريط أدوات CAD.',
        duplicateName:
          'تشترك عدة رسومات في الاسم نفسه. اختر الرسم المصدر من القائمة.',
        entityCount: 'عدد العناصر: {count}',
        modelSpaceOnly: 'انتقل إلى فضاء النموذج قبل الإضافة.',
        tooManyEntities: 'حدد 200 عنصر أو أقل.',
        addingContext: 'جارٍ الإضافة إلى المسودة…',
        contextStale: 'تغيّر الرسم أو التحديد. أعد التحديد.',
        contextAdded: 'تمت الإضافة إلى مسودة هذه المحادثة.',
        draftUnavailable: 'لا يمكن تحرير المسودة الآن. حاول مجدداً.',
        newTask: 'إنشاء مهمة لتعديل الرسم',
        workspaceFiles: 'رسومات مساحة العمل',
        taskList: 'مهام التعديل في المحادثة',
        noTask: 'اختر رسماً لإنشاء مهمة أو تابع مهمة من القائمة.',
        taskTitle: 'مهمة تعديل الرسم',
        baselineBadge: 'النسخة الأساسية V{version}',
        adoptedBadge: 'النسخة المعتمدة V{version}',
        draftBadge: 'بانتظار الاعتماد',
        requirementLabel: 'المتطلبات',
        refsLabel: 'الإحالات',
        refTarget: 'هدف التعديل',
        refReference: 'مرجع',
        refPreserve: 'حماية',
        locate: 'عرض الموقع',
        locateHint: 'افتح الرسم المستهدف لعرض الموقع',
        candidateSourceStructured: 'تغييرات منظّمة',
        candidateSourceWholeDxf: 'مراجعة الرسم بالكامل',
        candidateSourceSuggestion: 'ملاحظة مراجعة',
        candidatePending: 'قيد الانتظار',
        candidateAdopted: 'اعتُمدت بالنسخة V{version}',
        candidateRejected: 'مرفوضة',
        adopt: 'اعتماد',
        preview: 'معاينة',
        roundTitle: 'الجولة {round}',
        conflictNewer:
          'تحدّث الرسم إلى V{version} والمقترح مبني على نسخة أقدم.',
        redoOnVersion: 'إعادة العمل انطلاقاً من V{version}',
        viewChanges: 'عرض التغييرات من V{from} إلى V{to}',
        versionHistory: 'سجل النسخ',
        openVersion: 'فتح',
        compareVersions: 'مقارنة',
        restoreHere: 'استعادة هذه النسخة',
        compareTarget: 'مقارنة V{from} مع V{to}',
        noStructuredDiff:
          'لا تتوفر فروق على مستوى العناصر لمراجعة الرسم بالكامل',
        delivered: 'سُلّمت V{version} وأضيف الملف إلى المسودة',
        adoptOk: 'اعتُمدت بالنسخة V{version}',
        adoptConflict: 'تعذّر الاعتماد لتقادم النسخة الأساسية',
        refAdded: 'أضيفت إحالة من نوع {label}',
        restoreOk: 'استُعيدت V{from} كنسخة V{to}',
        taskCreated: 'أُنشئت المهمة على أساس V{version}',
        rebasedOk: 'تغيّرت النسخة الأساسية إلى V{version}',
        historyEmpty: 'سجل النسخ فارغ',
        drawingsEmpty: 'لا توجد رسومات مسجلة في مساحة العمل',
        closeTask: 'إغلاق المهمة',
        busy: 'جارٍ التنفيذ…',
        loading: 'جارٍ التحميل…',
        previewStructured: 'معاينة التغييرات المنظّمة',
        previewReady: 'اختر مجموعات التغيير ثم صدّر الرسم واعتمده',
        previewFailed: 'تعذّرت المعاينة: {reason}',
        groupAdopt: 'تطبيق',
        groupUndo: 'تراجع',
        exportAdopt: 'تصدير واعتماد',
        closePreview: 'إغلاق المعاينة'
      }
    }

    /** 会话附件引用(与 Host 索引一致)。 */
    interface AttachmentItem extends Drawing {
      bytes?: number
    }

    /** 查看器 iframe 发回的上下文状态。 */
    interface CadMessage {
      drawingId?: string
      type?: string
      requestId?: number
      attachmentId?: string
      name?: string
      bytes?: ArrayBuffer
      kind?: string
      revision?: number
      bboxWcs?: number[]
      pointWcs?: number[]
      objectIds?: string[]
      paperSpace?: boolean
      hasBounds?: boolean
      hasPoint?: boolean
      entityCount?: number
      purpose?: string
      ok?: boolean
      state?: PreviewState
      reason?: string
      deliveryPath?: string
      version?: number
      tooMany?: boolean
    }

    /** 侧栏面板收到的导航信息。 */
    interface Navigation {
      contentId?: string
      navigation?: {
        address?: string
        params?: {
          name?: string
          requestId?: string
          draftId?: string
          sessionId?: string
        }
      }
    }

    /** 传给 DrawingPanel 的扁平导航(含回退后的 address)。 */
    interface PanelNavigation {
      address?: string
      params?: {
        name?: string
        requestId?: string
        draftId?: string
        sessionId?: string
      }
    }

    /** 已打开/待打开的本地图纸(draft 或工作区引用)。 */
    interface Drawing {
      attachmentId: string
      name: string
      path?: string
      workspace?: boolean
      drawingId?: string
    }

    /**
     * 把已核对版本的快照转成 cad-context/v1 引用内容。
     * @returns {{payload: object, detail: string} | {error: string}} 返回错误键时
     *   无法生成引用。
     */
    function snapshotContent(
      sessionId: string,
      t: PanelProps['t'],
      source: Drawing,
      kind: string,
      message: CadMessage
    ) {
      const bounds = message.bboxWcs
      const ids = message.objectIds
      const payload: Record<string, unknown> = {
        type: 'cad-context/v1',
        source: {
          sessionId,
          ...(source.workspace ? {} : { attachmentId: source.attachmentId }),
          name: source.name,
          format: source.name.split('.').at(-1)!.toLowerCase(),
          ...(source.path ? { path: source.path } : {}),
          ...(source.drawingId ? { drawingId: source.drawingId } : {})
        },
        space: 'model'
      }
      if (
        kind === 'rectangle' &&
        Array.isArray(bounds) &&
        bounds.length === 4 &&
        bounds.every(Number.isFinite) &&
        bounds[0] < bounds[2] &&
        bounds[1] < bounds[3]
      ) {
        payload.bboxWcs = bounds
        return { payload, detail: bounds.join(', ') }
      }
      if (
        kind === 'point' &&
        Array.isArray(message.pointWcs) &&
        message.pointWcs.length === 2 &&
        message.pointWcs.every(Number.isFinite)
      ) {
        payload.pointWcs = message.pointWcs
        return { payload, detail: message.pointWcs.join(', ') }
      }
      if (
        kind === 'entities' &&
        Array.isArray(ids) &&
        ids.length > 0 &&
        ids.length <= 200 &&
        ids.every(id => typeof id === 'string' && id.length > 0)
      ) {
        payload.objectIds = ids
        return { payload, detail: t('entityCount', { count: ids.length }) }
      }
      if (kind === 'entities' && (ids?.length ?? 0) > 200) {
        return { error: 'tooManyEntities' }
      }
      return { error: 'contextStale' }
    }

    /** 将已核对版本的快照写入草稿，返回侧栏应展示的状态键。 */
    function insertSnapshotQuote({
      sessionId,
      source,
      kind,
      message,
      inputActions,
      t
    }: Pick<PanelProps, 'sessionId' | 'inputActions' | 't'> & {
      source: Drawing
      kind: string
      message: CadMessage
    }) {
      const built = snapshotContent(sessionId, t, source, kind, message)
      if ('error' in built && built.error !== undefined) return built.error
      const added = inputActions?.insertQuote(JSON.stringify(built.payload), {
        label: source.name,
        title: source.path ?? `${source.name} · ${source.attachmentId}`,
        body: built.detail
      })
      return added ? 'contextAdded' : 'draftUnavailable'
    }

    /** JSON API 请求封装：失败时带上 HTTP 状态与响应体。 */
    async function apiRequest(
      path: string,
      options: { method?: string; body?: unknown; signal?: AbortSignal } = {}
    ) {
      const response = await fetch(path, {
        cache: 'no-store',
        method: options.method ?? 'GET',
        headers: { 'Content-Type': 'application/json' },
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal
      })
      let body = null
      try {
        body = await response.json()
      } catch {
        // 非 JSON 响应按状态处理。
      }
      if (!response.ok) {
        const error = new Error(body?.message ?? `HTTP ${response.status}`)
        Object.assign(error, { status: response.status, body })
        throw error
      }
      return body
    }

    function decode(value: string) {
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }

    function resourcePath(address: string | undefined, sessionId: string) {
      if (!address?.startsWith(FILE_PREFIX)) return null
      const [scope, ...parts] = address
        .split(/[?#]/, 1)[0]
        .slice(FILE_PREFIX.length)
        .split('/')
      try {
        if (decodeURIComponent(scope) !== sessionId) return null
        const path = parts.map(part => decodeURIComponent(part)).join('/')
        return drawingName.test(path) ? path : null
      } catch {
        return null
      }
    }

    /** 草稿写入接口(缺省时“加入聊天”按钮不可用)。 */
    interface InputActions {
      insertQuote: (text: string, summary?: unknown) => boolean
      submit?: () => void
    }

    interface PanelProps {
      sessionId: string
      navigation: PanelNavigation
      inputActions?: InputActions
      draftFile?: { name: string }
      readWorkspaceFile?: (
        sessionId: string,
        path: string,
        signal: AbortSignal
      ) => Promise<{
        absolutePath: string
        version: string
        bytes: ArrayBuffer
      }>
      t: (key: string, params?: Record<string, unknown>) => string
      useTabInfo?: () => { tab: Navigation }
      useInput?: <T>(select: (state: unknown) => T) => T
    }

    /** 不可变版本文档的查看器内身份（客户端按此身份与任务绑定对齐）。 */
    function versionAttachmentId(drawingId: string, version: number) {
      return `version:${drawingId}:${version}`
    }

    /** 每个对比窗口只从已授权的同源文件地址打开一张不可变图纸。 */
    function ReviewPane({
      sessionId,
      source,
      name,
      onOpened,
      t
    }: {
      sessionId: string
      source: string
      name: string
      onOpened?: () => void
      t: PanelProps['t']
    }) {
      const frame = useRef<HTMLIFrameElement | null>(null)
      const callback = useRef(onOpened)
      callback.current = onOpened
      const [failure, setFailure] = useState(false)
      useEffect(() => {
        const controller = new AbortController()
        async function receive(event: MessageEvent) {
          if (
            event.source !== frame.current?.contentWindow ||
            event.origin !== window.location.origin
          )
            return
          if (event.data?.type === 'cad.opened') {
            callback.current?.()
            return
          }
          if (event.data?.type === 'cad.open-failed') {
            setFailure(true)
            return
          }
          if (event.data?.type !== 'cad.ready') return
          try {
            const res = await fetch(source, { signal: controller.signal })
            if (!res.ok) throw new Error(String(res.status))
            const bytes = await res.arrayBuffer()
            frame.current?.contentWindow?.postMessage(
              {
                type: 'cad.open',
                requestId: 1,
                attachmentId: source,
                name,
                bytes
              },
              window.location.origin,
              [bytes]
            )
          } catch {
            if (!controller.signal.aborted) setFailure(true)
          }
        }
        window.addEventListener('message', receive)
        return () => {
          controller.abort()
          window.removeEventListener('message', receive)
        }
      }, [source, name])
      return h(
        'section',
        { style: { minWidth: 0 } },
        name,
        failure ? t('openFailed') : null,
        h('iframe', {
          ref: frame,
          title: name,
          src: routeRoot + '/viewer/?session=' + encodeURIComponent(sessionId),
          style: { width: '100%', height: '320px', border: 0 }
        })
      )
    }
    /** 将任务绑定到当前聊天，协调独立的审阅窗口与修改预览。 */
    function DrawingPanel({
      sessionId,
      navigation,
      inputActions,
      draftFile,
      readWorkspaceFile,
      t
    }: PanelProps) {
      const frame = useRef<HTMLIFrameElement | null>(null)
      const sequence = useRef(0)
      const handled = useRef<string | undefined>(undefined)
      const latestContext = useRef<CadMessage | null>(null)
      const pendingContext = useRef<{
        request: ContextRequest
        source: Drawing
        purpose?: string
        automaticName?: string
      } | null>(null)
      const contextTimeout = useRef<number | undefined>(undefined)
      const addToChatRef = useRef<((kind: string) => void) | null>(null)
      const indexedAttachments = useRef<AttachmentItem[]>([])
      const workspaceRead = useRef<AbortController | null>(null)
      const localDrawings = useRef(new Map<string, Drawing>())
      const [attachments, setAttachments] = useState<AttachmentItem[]>([])
      const addPurposeRef = useRef<
        ((purpose: string, kind: string) => void) | null
      >(null)
      const versionDrawings = useRef(new Map<string, Drawing>())
      const taskRef = useRef<TaskRecord | null>(null)
      const pendingTaskOpen = useRef<{
        requestId: number
        task: TaskRecord
        attachmentId: string
      } | null>(null)
      const pendingPreview = useRef<{
        requestId: number
        candidate: Candidate
        ready?: boolean
        changes: NonNullable<Candidate['changes']>
      } | null>(null)
      const [preview, setPreview] = useState<
        (PreviewState & { candidateId: string; attachmentId?: string }) | null
      >(null)
      const [ready, setReady] = useState(false)
      const [panel, setPanel] = useState<'files' | 'ai' | null>(null)
      const [query, setQuery] = useState('')
      const [manualActive, setManualActive] = useState(false)
      useEffect(() => {
        const element = frame.current
        if (!element || !ready || typeof MutationObserver === 'undefined')
          return
        const sync = () => {
          const style = getComputedStyle(element)
          const colors = Object.fromEntries(
            [
              'bg-base',
              'label-primary',
              'label-secondary',
              'border-l2',
              'accent-primary'
            ].map(key => [
              key,
              style.getPropertyValue('--dsw-alias-' + key).trim()
            ])
          )
          const probe = document.createElement('span')
          probe.style.color = colors['bg-base'] || 'Canvas'
          element.parentElement?.append(probe)
          const rgb = getComputedStyle(probe)
            .color.match(/\d+/g)
            ?.slice(0, 3)
            .map(Number)
          probe.remove()
          const dark = rgb
            ? rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 < 128
            : matchMedia('(prefers-color-scheme: dark)').matches
          element.contentWindow?.postMessage(
            { type: 'cad.theme', theme: dark ? 'dark' : 'light', colors },
            window.location.origin
          )
        }
        const observer = new MutationObserver(sync)
        for (
          let node: HTMLElement | null = element.parentElement;
          node;
          node = node.parentElement
        )
          observer.observe(node, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme']
          })
        const media = matchMedia('(prefers-color-scheme: dark)')
        media.addEventListener('change', sync)
        sync()
        return () => {
          observer.disconnect()
          media.removeEventListener('change', sync)
        }
      }, [ready, sessionId])
      const [status, setStatus] = useState<string | null>('loadingViewer')
      const [listFailed, setListFailed] = useState(false)
      const [cadContext, setCadContext] = useState<CadMessage | null>(null)
      const [contextStatus, setContextStatus] = useState<string | null>(null)
      const [automaticName, setAutomaticName] = useState<string | null>(null)
      const [task, setTask] = useState<TaskRecord | null>(null)
      const [sessionTasks, setSessionTasks] = useState<TaskSummary[]>([])
      const [drawings, setDrawings] = useState<RegisteredDrawing[]>([])
      const [taskStatus, setTaskStatus] = useState<TaskStatus>(null)
      const [comparison, setComparison] = useState<VersionComparison | null>(
        null
      )
      const [wholeReview, setWholeReview] = useState<{
        id: string
        ready: boolean
      } | null>(null)
      const [compareBase, setCompareBase] = useState<number | null>(null)
      const origin = window.location.origin
      const path = resourcePath(navigation.address, sessionId)
      const indexedId = path
        ? attachments.find(
            item =>
              item.path?.replaceAll('\\', '/') === path.replaceAll('\\', '/')
          )?.attachmentId
        : undefined
      const name = navigation.params?.name
      const intent = path
        ? navigation.address
        : (navigation.params?.requestId ?? name)
      const active =
        localDrawings.current.get(cadContext?.attachmentId ?? '') ??
        attachments.find(
          item => item.attachmentId === cadContext?.attachmentId
        ) ??
        versionDrawings.current.get(cadContext?.attachmentId ?? '')
      const taskSourceReady =
        !!active &&
        (!!active.workspace ||
          !!active.drawingId ||
          attachments.some(item => item.attachmentId === active.attachmentId))
      const ambiguous =
        (automaticName !== null &&
          attachments.filter(item => item.name === automaticName).length > 1) ||
        false
      const sourceReady =
        !!active &&
        !ambiguous &&
        status !== 'opening' &&
        status !== 'openFailed' &&
        status !== 'waitingForAttachment' &&
        status !== 'duplicateName'
      const openStatus =
        listFailed && !path && !navigation.params?.draftId
          ? 'listFailed'
          : ambiguous
            ? 'duplicateName'
            : status

      /** 向查看器 iframe 发消息。iframe 未就绪时挂起到队列,cad.ready 后补发,避免裸 postMessage 抛错。 */
      const queuedFrames = useRef<FrameRequest[]>([])
      function sendFrame(message: FrameRequest, transfer?: Transferable[]) {
        const contentWindow = frame.current?.contentWindow
        if (contentWindow) {
          try {
            if (transfer?.length)
              contentWindow.postMessage(message, origin, transfer)
            else contentWindow.postMessage(message, origin)
            return true
          } catch {
            // 跨源异常(如查看器尚未完成加载),落入队列等待 cad.ready。
          }
        }
        if (message.type === 'cad.open') {
          // 打开请求带二进制,未就绪时无法可靠补发,交由下一次打开请求处理。
          return false
        }
        queuedFrames.current.push(message)
        return false
      }

      function open(attachment: Drawing, bytes?: ArrayBuffer) {
        if (bytes)
          localDrawings.current.set(attachment.attachmentId, attachment)
        else localDrawings.current.delete(attachment.attachmentId)
        window.clearTimeout(contextTimeout.current)
        pendingContext.current = null
        latestContext.current = null
        setCadContext(null)
        setContextStatus(null)
        setStatus('opening')
        sendFrame(
          {
            type: 'cad.open',
            requestId: ++sequence.current,
            attachmentId: attachment.attachmentId,
            name: attachment.name,
            manualEditing: true,
            path: attachment.path,
            bytes
          },
          bytes ? [bytes] : undefined
        )
      }

      function addToChat(kind: string) {
        if (!inputActions?.insertQuote) {
          setContextStatus('draftUnavailable')
          return
        }
        const revision = cadContext?.revision
        if (
          !sourceReady ||
          !active ||
          revision === undefined ||
          pendingContext.current
        )
          return
        const request: ContextRequest = {
          type: 'cad.context-request',
          requestId: ++sequence.current,
          attachmentId: active.attachmentId,
          revision,
          kind
        }
        pendingContext.current = {
          request,
          source: active,
          automaticName: automaticName ?? undefined
        }
        setContextStatus('addingContext')
        contextTimeout.current = window.setTimeout(() => {
          pendingContext.current = null
          setContextStatus('contextStale')
        }, 3000)
        sendFrame(request)
      }
      addToChatRef.current = addToChat

      /** 更新任务状态（引用同步给异步回调读取最新值）。 */
      function setTaskBoth(next: TaskRecord | null) {
        taskRef.current = next
        setTask(next)
      }

      /** 状态键或 {key, params} 转展示文案。 */
      function statusText(statusValue: TaskStatus) {
        if (typeof statusValue === 'string') return t(statusValue)
        if (statusValue?.key)
          return interpolate(t(statusValue.key), statusValue.params ?? {})
        return null
      }

      function purposeKey(purpose: string) {
        return purpose === 'target'
          ? 'refTarget'
          : purpose === 'reference'
            ? 'refReference'
            : 'refPreserve'
      }

      /** 与 Viewer 同步任务绑定；requestId 让侧栏知道绑定已生效。 */
      function bindTaskToDoc(taskState: TaskRecord, attachmentId: string) {
        sendFrame({
          type: 'cad.task-state',
          requestId: ++sequence.current,
          taskId: taskState.taskId,
          drawingId: taskState.drawingId,
          baselineVersion: taskState.baselineVersion,
          attachmentId
        })
      }

      async function loadSessionTasks() {
        try {
          const data = await apiRequest(
            `${routeRoot}/tasks?session=${encodeURIComponent(sessionId)}`
          )
          setSessionTasks(data.tasks ?? [])
        } catch {
          // 任务列表加载失败不阻塞预览。
        }
      }

      async function loadDrawings() {
        try {
          const data = await apiRequest(
            routeRoot + '/drawings?session=' + encodeURIComponent(sessionId)
          )
          setDrawings(data.drawings ?? [])
        } catch {
          // 图纸列表加载失败不阻塞预览。
        }
      }

      /** 打开不可变版本文件（用于历史重开、从历史发起任务、重做底稿）。 */
      async function openVersionFile(
        drawingId: string,
        version: number,
        fileName: string
      ) {
        const response = await fetch(
          `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/versions/${version}?session=${encodeURIComponent(sessionId)}`,
          { cache: 'no-store' }
        )
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const bytes = await response.arrayBuffer()
        // 原图可能是 DWG，而被采用的历史版本可能已导出为 DXF。
        const encodedName = response.headers
          .get('Content-Disposition')
          ?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
        const drawing = {
          attachmentId: `version:${drawingId}:${version}`,
          name: encodedName ? decode(encodedName) : fileName,
          drawingId
        }
        versionDrawings.current.set(drawing.attachmentId, drawing)
        open(drawing, bytes)
        return drawing.attachmentId
      }

      // 无历史任务时直接绑定当前图纸，有历史时先让用户选择继续或新建。
      const requestStart = useRef(false)
      useEffect(() => {
        if (panel !== 'ai' || !requestStart.current) return
        requestStart.current = false
        if (
          !manualActive &&
          !task &&
          !sessionTasks.length &&
          sourceReady &&
          taskSourceReady &&
          !taskStatus
        )
          void startTask()
      }, [panel])
      async function startTask() {
        if (!inputActions?.insertQuote) {
          setTaskStatus('draftUnavailable')
          return
        }
        setTaskStatus({ key: 'busy', params: {} })
        try {
          let body
          if (active?.drawingId) {
            body = {
              sessionId,
              drawingId: active.drawingId,
              requirement: ''
            }
          } else if (active?.workspace && active.path) {
            body = {
              sessionId,
              name: active.name,
              source: { path: active.path }
            }
          } else if (active) {
            body = {
              sessionId,
              name: active.name,
              source: { attachmentId: active.attachmentId }
            }
          } else {
            setTaskStatus('noTask')
            return
          }
          const data = await apiRequest(routeRoot + '/tasks', {
            method: 'POST',
            body
          })
          const created = data.task
          setTaskBoth(created)
          setPreview(null)
          setWholeReview(null)
          setCompareBase(null)
          setComparison(null)
          await Promise.all([loadSessionTasks(), loadDrawings()])
          inputActions.insertQuote(
            JSON.stringify({
              type: 'cad-task/v1',
              taskId: created.taskId,
              drawingId: created.drawingId,
              name: created.name,
              baselineVersion: created.baselineVersion,
              requirement: created.requirement
            }),
            {
              label: `${created.name} · ${t('taskTitle')}`,
              title: created.taskId,
              body: t('baselineBadge', { version: created.baselineVersion })
            }
          )
          setTaskStatus({
            key: 'taskCreated',
            params: { version: created.baselineVersion }
          })
          if (
            !active ||
            active.path ||
            active.drawingId ||
            created.baselineVersion > 1
          ) {
            // 从版本历史发起：把底稿版本打开成目标文档再绑定。
            await openVersionFile(
              created.drawingId,
              created.baselineVersion,
              created.name
            )
            pendingTaskOpen.current = {
              requestId: sequence.current,
              task: created,
              attachmentId: versionAttachmentId(
                created.drawingId,
                created.baselineVersion
              )
            }
          } else {
            bindTaskToDoc(created, active.attachmentId)
          }
        } catch (error) {
          console.warn('[et-dsh] task create failed', error)
          setTaskStatus(
            error instanceof Error && 'status' in error && error.status === 409
              ? 'adoptConflict'
              : 'contextStale'
          )
        }
      }

      /** 用途流程：与“加入聊天”同一条快照通道，快照额外落到任务引用。 */
      function addPurpose(purpose: string, kind: string) {
        if (!taskRef.current || !inputActions?.insertQuote) return
        if (
          !sourceReady ||
          !active ||
          cadContext?.revision === undefined ||
          pendingContext.current
        )
          return
        const request: ContextRequest = {
          type: 'cad.context-request',
          requestId: ++sequence.current,
          attachmentId: active.attachmentId,
          revision: cadContext.revision,
          kind
        }
        pendingContext.current = {
          request,
          source: active,
          automaticName: automaticName ?? undefined,
          purpose
        }
        setContextStatus('addingContext')
        contextTimeout.current = window.setTimeout(() => {
          pendingContext.current = null
          setContextStatus('contextStale')
        }, 3000)
        sendFrame(request)
      }
      addPurposeRef.current = addPurpose

      async function saveTaskRef(
        purpose: string,
        payload: Record<string, unknown>,
        detail: string,
        sourceAttachmentId: string
      ) {
        const current = taskRef.current
        if (!current) return
        try {
          const data = await apiRequest(
            `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}/refs`,
            {
              method: 'POST',
              body: {
                sessionId,
                purpose,
                selection: payload,
                sourceAttachmentId,
                label: detail
              }
            }
          )
          setTaskBoth(data.task)
        } catch (error) {
          console.warn('[et-dsh] ref save failed', error)
          throw error
        }
      }

      function locateRef(ref: TaskRecord['refs'][number]) {
        const current = taskRef.current
        if (!current) return
        const sourceAttachmentId = ref.sourceAttachmentId
        if (
          !sourceAttachmentId ||
          sourceAttachmentId !== cadContext?.attachmentId
        ) {
          setTaskStatus('locateHint')
          return
        }
        sendFrame({
          type: 'cad.locate-ref',
          requestId: ++sequence.current,
          attachmentId: sourceAttachmentId,
          selection: ref.selection
        })
      }

      /** 采用候选：整图候选直接采用；结构化候选由 Viewer 导出字节后调用。 */
      function versionPane(record: { version: number; fileName: string }) {
        if (!task) return null
        const source =
          routeRoot +
          '/drawings/' +
          task.drawingId +
          '/versions/' +
          record.version +
          '?session=' +
          encodeURIComponent(sessionId)
        return h(ReviewPane, {
          key: source,
          sessionId,
          source,
          name: record.fileName,
          t
        })
      }
      async function adoptCandidate(candidate: Candidate) {
        const current = taskRef.current
        if (!current) return
        setTaskStatus({ key: 'busy', params: {} })
        try {
          const body = { sessionId, candidateId: candidate.candidateId }
          const data = await apiRequest(
            `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}/adopt`,
            { method: 'POST', body }
          )
          const version = data.version
          await Promise.all([
            loadSessionTasks(),
            loadDrawings(),
            refreshTaskAfterAdopt(current.taskId)
          ])
          setTaskStatus({
            key: 'adoptOk',
            params: { version: version.version }
          })
          if (inputActions?.insertQuote && version.deliveryPath) {
            inputActions.insertQuote(`@"${version.deliveryPath}"`, {
              label: `${current.name} V${version.version}`,
              title: version.deliveryPath,
              body: `V${version.version}`
            })
          }
        } catch (error) {
          console.warn('[et-dsh] adoption failed', error)
          setTaskStatus(
            error instanceof Error && 'status' in error && error.status === 409
              ? { key: 'adoptConflict', params: {} }
              : 'contextStale'
          )
          await loadDrawings()
        }
      }

      async function refreshTaskAfterAdopt(taskId?: string) {
        if (!taskId) return
        try {
          const data = await apiRequest(
            `${routeRoot}/tasks/${encodeURIComponent(taskId)}?session=${encodeURIComponent(sessionId)}`
          )
          if (taskRef.current?.taskId === taskId) setTaskBoth(data.task)
        } catch {
          // 采用结果已在 adopt 响应中体现。
        }
      }

      /** 基于新版本重做：更新任务底稿并打开新底稿。 */
      async function rebaseTaskTo(version: number) {
        const current = taskRef.current
        if (!current) return
        setTaskStatus({ key: 'busy', params: {} })
        try {
          const data = await apiRequest(
            `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}/rebase`,
            { method: 'POST', body: { sessionId, baselineVersion: version } }
          )
          setTaskBoth(data.task)
          setTaskStatus({ key: 'rebasedOk', params: { version } })
          await openVersionFile(current.drawingId, version, current.name)
          pendingTaskOpen.current = {
            requestId: sequence.current,
            task: data.task,
            attachmentId: versionAttachmentId(current.drawingId, version)
          }
        } catch (error) {
          console.warn('[et-dsh] rebase failed', error)
          setTaskStatus('contextStale')
        }
      }

      /** 恢复某版本内容为新版本，保留此后交付记录。 */
      async function restoreVersionOf(version: number) {
        const current = taskRef.current
        const drawingId =
          current?.drawingId ?? comparison?.drawingId ?? drawings[0]?.drawingId
        if (!drawingId) return
        setTaskStatus({ key: 'busy', params: {} })
        try {
          const data = await apiRequest(
            `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/restore`,
            { method: 'POST', body: { sessionId, version } }
          )
          await loadDrawings()
          setTaskStatus({
            key: 'restoreOk',
            params: { from: version, to: data.version.version }
          })
        } catch (error) {
          console.warn('[et-dsh] restore failed', error)
          setTaskStatus('contextStale')
        }
      }

      /** 两版对比：整图候选只有版本与摘要信息，结构化版才有对象级 diff。 */
      async function compareTo(from: number, to: number) {
        const current = taskRef.current
        const drawingId = current?.drawingId ?? drawings[0]?.drawingId
        if (!drawingId) return
        try {
          const data = await apiRequest(
            `${routeRoot}/drawings/${encodeURIComponent(drawingId)}/compare?session=${encodeURIComponent(sessionId)}&from=${from}&to=${to}`
          )
          setComparison(data.comparison)
        } catch (error) {
          console.warn('[et-dsh] compare failed', error)
          setTaskStatus('contextStale')
        }
      }

      /** 打开会话既有任务：以任务底稿为目标文档并绑定。 */
      async function openTask(taskId: string) {
        setTaskStatus({ key: 'busy', params: {} })
        try {
          const data = await apiRequest(
            `${routeRoot}/tasks/${encodeURIComponent(taskId)}?session=${encodeURIComponent(sessionId)}`
          )
          const loaded = data.task
          setTaskBoth(loaded)
          setComparison(null)
          setPreview(null)
          await openVersionFile(
            loaded.drawingId,
            loaded.baselineVersion,
            loaded.name
          )
          pendingTaskOpen.current = {
            requestId: sequence.current,
            task: loaded,
            attachmentId: versionAttachmentId(
              loaded.drawingId,
              loaded.baselineVersion
            )
          }
          setTaskStatus(null)
        } catch (error) {
          console.warn('[et-dsh] open task failed', error)
          setTaskStatus('contextStale')
        }
      }

      function closeTask() {
        if (pendingPreview.current) closePreview()
        pendingTaskOpen.current = null
        setWholeReview(null)
        setTaskBoth(null)
        setComparison(null)
        setTaskStatus(null)
        setPreview(null)
        sendFrame({
          type: 'cad.task-state',
          requestId: ++sequence.current,
          taskId: null
        })
      }

      /** 结构化候选的隔离预览：在工作副本上打开全部改动组。 */
      function openPreview(candidate: Candidate) {
        const current = taskRef.current
        if (!current || !candidate?.changes?.length) return
        const requestId = ++sequence.current
        pendingPreview.current = {
          requestId,
          candidate,
          changes: candidate.changes
        }
        setTaskStatus({ key: 'busy', params: {} })
        sendFrame({
          type: 'cad.preview-open',
          requestId,
          drawingId: current.drawingId,
          baselineVersion: candidate.baseVersion,
          fileName:
            drawings
              .find(item => item.drawingId === current.drawingId)
              ?.history.find(item => item.version === candidate.baseVersion)
              ?.fileName ?? current.name,
          candidateId: candidate.candidateId,
          changes: candidate.changes,
          acceptedGroupIds: candidate.changes.map(group => group.groupId)
        })
      }

      /** 逐组取舍：把改动组加入/移出已接受集合，工作副本重算。 */
      function togglePreviewGroup(groupId: string) {
        const pending = pendingPreview.current
        if (!pending || !preview) return
        if (!pending.ready) return
        const accepted = new Set(
          preview.groups
            .filter(group => group.accepted)
            .map(group => group.groupId)
        )
        if (accepted.has(groupId)) accepted.delete(groupId)
        else accepted.add(groupId)
        const acceptedGroupIds = [...accepted]
        const requestId = ++sequence.current
        pendingPreview.current = { ...pending, requestId, ready: false }
        setTaskStatus({ key: 'busy', params: {} })
        sendFrame({
          type: 'cad.preview-apply',
          requestId,
          changes: pending.changes,
          acceptedGroupIds
        })
      }

      /** 导出工作副本并采用为正式版本。 */
      function exportPreview() {
        const pending = pendingPreview.current
        const current = taskRef.current
        if (!pending?.ready || !preview || !current || preview.failed?.length)
          return
        const baseName = current.name.replace(/\.[^.]+$/, '')
        const requestId = ++sequence.current
        pendingPreview.current = { ...pending, requestId, ready: false }
        setTaskStatus({ key: 'busy', params: {} })
        sendFrame({
          type: 'cad.preview-export',
          requestId,
          taskId: current.taskId,
          candidateId: pending.candidate.candidateId,
          fileName: `${baseName}-revised.dxf`,
          summary: pending.candidate.summary,
          acceptedChangeIds: preview.groups
            .filter(group => group.accepted)
            .map(group => group.groupId)
        })
      }

      function closePreview() {
        setPreview(null)
        pendingPreview.current = null
        sendFrame({
          type: 'cad.preview-close',
          requestId: ++sequence.current
        })
      }

      useEffect(() => {
        void loadSessionTasks()
        void loadDrawings()
      }, [sessionId])

      // 扩展/MCP 异步回传候选时，任务卡自动刷新，无需用户手动重开。
      useEffect(() => {
        if (!taskRef.current || panel !== 'ai' || manualActive) return
        let disposed = false
        let refreshing = false
        const timer = window.setInterval(() => {
          void (async () => {
            const current = taskRef.current
            if (!current || refreshing || disposed) return
            refreshing = true
            try {
              const data = await apiRequest(
                `${routeRoot}/tasks/${encodeURIComponent(current.taskId)}?session=${encodeURIComponent(sessionId)}`
              )
              if (!disposed && taskRef.current === current) {
                setTaskBoth(data.task)
                await loadDrawings()
              }
            } catch {
              // 轮询失败保持现有任务状态，等待下一拍。
            } finally {
              refreshing = false
            }
          })()
        }, 3000)
        return () => {
          disposed = true
          window.clearInterval(timer)
        }
      }, [sessionId, task?.taskId, panel, manualActive])

      useEffect(() => {
        // 新导航可能还在等附件进入索引,此时旧请求也已失效。
        pendingContext.current = null
        window.clearTimeout(contextTimeout.current)
        setContextStatus(null)
      }, [intent])

      useEffect(() => {
        const controller = new AbortController()
        let timer: number | undefined
        async function refresh() {
          try {
            const response = await fetch(
              `${routeRoot}/attachments/${encodeURIComponent(sessionId)}`,
              { signal: controller.signal, cache: 'no-store' }
            )
            if (!response.ok) throw new Error()
            const items = (await response.json()) as AttachmentItem[]
            if (!controller.signal.aborted) {
              indexedAttachments.current = items
              setAttachments(items)
              setListFailed(false)
            }
          } catch {
            if (!controller.signal.aborted) setListFailed(true)
          } finally {
            if (!controller.signal.aborted)
              timer = window.setTimeout(refresh, 1500)
          }
        }
        void refresh()
        return () => {
          controller.abort()
          window.clearTimeout(timer)
        }
      }, [sessionId])

      useEffect(() => {
        const timeout = window.setTimeout(
          () => setStatus('viewerFailed'),
          20000
        )
        function onMessage(event: MessageEvent) {
          if (
            event.source !== frame.current?.contentWindow ||
            event.origin !== origin
          )
            return
          const message = event.data as CadMessage
          if (
            message?.type === 'cad.panel' &&
            (message.name === 'files' || message.name === 'ai')
          ) {
            const next = message.name
            requestStart.current = next === 'ai'
            setQuery('')
            setPanel(previous => (previous === next ? null : next))
            return
          }
          if (message?.type === 'cad.edit-mode') {
            setPanel(null)
            setManualActive(Boolean(message.ok))
            return
          }
          if (message?.type === 'cad.ready') {
            window.clearTimeout(timeout)
            setReady(true)
            setStatus(null)
            // 查看器就绪后补发等待中的上下文请求。
            const pending = queuedFrames.current.splice(0)
            for (const queued of pending) sendFrame(queued)
          } else if (
            message.type === 'cad.manual-saved' &&
            message.drawingId &&
            message.version &&
            message.name
          ) {
            const attachmentId = versionAttachmentId(
              message.drawingId,
              message.version
            )
            versionDrawings.current.set(attachmentId, {
              attachmentId,
              drawingId: message.drawingId,
              name: message.name
            })
            if (taskRef.current) closeTask()
            void loadDrawings()
          } else if (message?.type === 'cad.context-state') {
            latestContext.current = message
            setCadContext(message)
          } else if (
            message?.type === 'cad.context-snapshot' ||
            message?.type === 'cad.context-stale'
          ) {
            const pending = pendingContext.current
            if (!pending || pending.request.requestId !== message.requestId)
              return
            pendingContext.current = null
            window.clearTimeout(contextTimeout.current)
            const { request, source } = pending
            if (
              message.type === 'cad.context-stale' ||
              message.attachmentId !== source.attachmentId ||
              message.revision !== request.revision ||
              latestContext.current?.revision !== request.revision ||
              (pending.automaticName &&
                indexedAttachments.current.filter(
                  item => item.name === pending.automaticName
                ).length > 1)
            ) {
              setContextStatus('contextStale')
              return
            }
            const built = snapshotContent(
              sessionId,
              t,
              source,
              request.kind,
              message
            )
            if ('error' in built && built.error !== undefined) {
              setContextStatus(built.error)
              return
            }
            if (pending.purpose) {
              void saveTaskRef(
                pending.purpose,
                built.payload,
                built.detail,
                source.attachmentId
              )
                .then(() =>
                  setTaskStatus({
                    key: 'refAdded',
                    params: {
                      label: t(purposeKey(pending.purpose!))
                    }
                  })
                )
                .catch(() => setTaskStatus('contextStale'))
            }
            setContextStatus(
              insertSnapshotQuote({
                sessionId,
                source,
                kind: request.kind,
                message,
                inputActions,
                t
              })
            )
          } else if (
            message?.type === 'cad.pick-confirm' &&
            ['rectangle', 'entities', 'point'].includes(message.kind ?? '')
          ) {
            addToChatRef.current?.(message.kind!)
          } else if (
            message?.type === 'cad.pick-purpose' &&
            ['target', 'reference', 'preserve'].includes(
              message.purpose ?? ''
            ) &&
            ['rectangle', 'entities', 'point'].includes(message.kind ?? '')
          ) {
            addPurposeRef.current?.(message.purpose!, message.kind!)
          } else if (message?.type === 'cad.ref-located') {
            if (message.ok) setTaskStatus(null)
            else setTaskStatus('locateHint')
          } else if (
            message?.type === 'cad.preview-ready' &&
            message.state &&
            pendingPreview.current &&
            pendingPreview.current.requestId === message.requestId
          ) {
            pendingPreview.current = {
              ...pendingPreview.current,
              ready: true
            }
            setPreview({
              candidateId: pendingPreview.current.candidate.candidateId,
              attachmentId: message.attachmentId,
              failed: message.state.failed,
              groups: message.state.groups
            })
            setTaskStatus(
              message.state.failed?.length
                ? {
                    key: 'previewFailed',
                    params: { reason: message.state.failed[0].error }
                  }
                : { key: 'previewReady', params: {} }
            )
          } else if (
            message?.type === 'cad.preview-applied' &&
            message.state &&
            pendingPreview.current &&
            pendingPreview.current.requestId === message.requestId
          ) {
            const state = message.state
            pendingPreview.current.ready = true
            setPreview(current =>
              current
                ? { ...current, failed: state.failed, groups: state.groups }
                : current
            )
            setTaskStatus(
              message.state.failed?.length
                ? {
                    key: 'previewFailed',
                    params: { reason: message.state.failed[0].error }
                  }
                : null
            )
          } else if (
            (message?.type === 'cad.preview-adopted' ||
              message?.type === 'cad.preview-failed') &&
            pendingPreview.current &&
            pendingPreview.current.requestId === message.requestId
          ) {
            const pending = pendingPreview.current
            pendingPreview.current = null
            setPreview(null)
            if (message.type === 'cad.preview-failed') {
              setTaskStatus({
                key: 'previewFailed',
                params: { reason: message.reason ?? 'export' }
              })
            } else {
              const version = message.version
              sendFrame({
                type: 'cad.preview-close',
                requestId: ++sequence.current
              })
              void refreshTaskAfterAdopt(taskRef.current?.taskId)
              void loadDrawings()
              setTaskStatus({
                key: 'adoptOk',
                params: { version: version ?? 0 }
              })
              if (inputActions?.insertQuote && message.deliveryPath) {
                inputActions.insertQuote(`@"${message.deliveryPath}"`, {
                  label: `${pending.candidate.fileName ?? 'drawing'} V${version}`,
                  title: message.deliveryPath,
                  body: `V${version}`
                })
              }
            }
          } else if (message?.type === 'cad.preview-closed') {
            return
          } else if (message?.requestId === sequence.current) {
            if (message.type === 'cad.opened') {
              setStatus(null)
              const pendingOpen = pendingTaskOpen.current
              if (pendingOpen && pendingOpen.requestId === message.requestId) {
                pendingTaskOpen.current = null
                bindTaskToDoc(pendingOpen.task, pendingOpen.attachmentId)
              }
            }
            if (message.type === 'cad.open-failed') setStatus('openFailed')
          }
        }
        window.addEventListener('message', onMessage)
        return () => {
          window.clearTimeout(timeout)
          window.clearTimeout(contextTimeout.current)
          window.removeEventListener('message', onMessage)
        }
      }, [origin, inputActions, sessionId, t])

      useEffect(() => {
        if (!ready || !navigation.params?.draftId || handled.current === intent)
          return
        if (!draftFile) {
          setStatus('openFailed')
          return
        }
        setAutomaticName(null)
        setStatus('opening')
        const controller = new AbortController()
        workspaceRead.current = controller
        let worker: Worker | undefined
        try {
          // 在工作线程按 DSH 的文件字节规则计算 ID,不占用聊天界面的主线程。
          worker = new Worker(routeRoot + '/viewer/draft-file.js')
          controller.signal.addEventListener(
            'abort',
            () => worker?.terminate(),
            { once: true }
          )
          worker.onmessage = ({
            data
          }: MessageEvent<{ bytes?: ArrayBuffer; attachmentId?: string }>) => {
            if (controller.signal.aborted) return
            controller.abort()
            if (!data.bytes) {
              setStatus('openFailed')
              return
            }
            handled.current = intent
            const drawing: Drawing = {
              name: draftFile.name,
              attachmentId: data.attachmentId ?? ''
            }
            open(drawing, data.bytes)
          }
          worker.onerror = () => {
            if (controller.signal.aborted) return
            controller.abort()
            setStatus('openFailed')
          }
          worker.postMessage(draftFile)
        } catch {
          controller.abort()
          setStatus('openFailed')
        }
        return () => controller.abort()
      }, [ready, draftFile, navigation.params?.draftId, intent])

      useEffect(() => {
        if (!ready || !path || handled.current === intent) return
        // 聊天记录沿用会话中已登记的原图,草稿中的新路径才需要读取工作区。
        if (indexedId) {
          handled.current = intent
          setAutomaticName(null)
          open({
            attachmentId: indexedId,
            name: path.split(/[\\/]/).at(-1) ?? path
          })
          return
        }
        const controller = new AbortController()
        workspaceRead.current = controller
        setStatus('opening')
        setAutomaticName(null)
        const openReference = async () => {
          try {
            // 文件引用在草稿中已带路径,走 DSH 原有的会话授权,无需等消息落盘。
            const { absolutePath, version, bytes } = await readWorkspaceFile!(
              sessionId,
              path,
              controller.signal
            )
            if (controller.signal.aborted) return
            const drawing: Drawing = {
              attachmentId: `workspace:${JSON.stringify([absolutePath, version])}`,
              workspace: true,
              name: path.split(/[\\/]/).at(-1) ?? path,
              path: absolutePath
            }
            handled.current = intent
            open(drawing, bytes)
          } catch (error) {
            if (!controller.signal.aborted) {
              setStatus('openFailed')
              console.warn('[et-dsh] workspace drawing:', error)
            }
          }
        }
        void openReference()
        return () => controller.abort()
      }, [ready, path, intent, indexedId, readWorkspaceFile, sessionId])

      useEffect(() => {
        if (!ready || path || !name || !intent || handled.current === intent)
          return
        const matches = attachments.filter(item => item.name === name)
        if (matches.length === 1) {
          handled.current = intent
          setAutomaticName(name)
          open(matches[0])
        } else if (matches.length > 1) {
          handled.current = intent
          setAutomaticName(name)
          setStatus('duplicateName')
        } else {
          setStatus('waitingForAttachment')
        }
      }, [attachments, ready, intent, path, name])

      /** 任务卡与版本历史卡片（置于工具栏与画布之间，可滚动）。 */
      const taskDrawing = task
        ? (drawings.find(item => item.drawingId === task.drawingId) ?? null)
        : null
      const conflictVersionNumber =
        task && taskDrawing && taskDrawing.currentVersion > task.baselineVersion
          ? taskDrawing.currentVersion
          : null
      const taskCardChildren = []
      if (!task) {
        taskCardChildren.push(
          h(
            'button',
            {
              type: 'button',
              className: 'et-cad-task-button',
              'data-kind': 'primary',
              disabled:
                !sourceReady ||
                !taskSourceReady ||
                (typeof taskStatus === 'string'
                  ? taskStatus
                  : taskStatus?.key) === 'busy',
              onClick: () => void startTask()
            },
            t('newTask')
          )
        )
      } else {
        taskCardChildren.push(
          h(
            'div',
            { className: 'et-cad-task-header' },
            h(
              'span',
              { className: 'et-cad-task-title', title: task.taskId },
              `${t('taskTitle')} · ${task.name}`
            ),
            h(
              'span',
              { className: 'et-cad-badge' },
              t('baselineBadge', { version: task.baselineVersion })
            ),
            task.adopted
              ? h(
                  'span',
                  { className: 'et-cad-badge', 'data-tone': 'accent' },
                  t('adoptedBadge', { version: task.adopted.version })
                )
              : h(
                  'span',
                  { className: 'et-cad-badge', 'data-tone': 'warn' },
                  t('draftBadge')
                ),
            h(
              'button',
              {
                type: 'button',
                className: 'et-cad-task-button',
                onClick: closeTask
              },
              t('closeTask')
            )
          ),
          task.requirement
            ? h(
                'div',
                { className: 'et-cad-task-row' },
                t('requirementLabel'),
                task.requirement
              )
            : null,
          conflictVersionNumber
            ? h(
                'div',
                { className: 'et-cad-conflict-box' },
                t('conflictNewer', { version: conflictVersionNumber }),
                h(
                  'div',
                  { className: 'et-cad-task-row' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'et-cad-task-button',
                      onClick: () => void rebaseTaskTo(conflictVersionNumber)
                    },
                    t('redoOnVersion', { version: conflictVersionNumber })
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'et-cad-task-button',
                      onClick: () =>
                        void compareTo(
                          task.baselineVersion,
                          conflictVersionNumber
                        )
                    },
                    t('viewChanges', {
                      from: task.baselineVersion,
                      to: conflictVersionNumber
                    })
                  )
                )
              )
            : null,
          task.refs.length
            ? h(
                'div',
                null,
                h('div', { className: 'et-cad-section-label' }, t('refsLabel')),
                task.refs.map(ref =>
                  h(
                    'div',
                    { key: ref.refId, className: 'et-cad-ref-row' },
                    h(
                      'span',
                      {
                        className: 'et-cad-purpose-tag',
                        'data-purpose': ref.purpose
                      },
                      t(purposeKey(ref.purpose))
                    ),
                    h(
                      'span',
                      { className: 'et-cad-ref-label', title: ref.label },
                      ref.label
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'et-cad-task-button',
                        onClick: () => locateRef(ref)
                      },
                      t('locate')
                    )
                  )
                )
              )
            : null,
          task.rounds.map(round =>
            h(
              'div',
              { key: round.round },
              h(
                'div',
                { className: 'et-cad-section-label' },
                t('roundTitle', { round: round.round })
              ),
              round.candidates.length
                ? round.candidates.map(candidate => {
                    const sourceLabel =
                      candidate.source === 'structured'
                        ? t('candidateSourceStructured')
                        : candidate.source === 'whole-dxf'
                          ? t('candidateSourceWholeDxf')
                          : t('candidateSourceSuggestion')
                    const statusLabel =
                      candidate.status === 'adopted'
                        ? t('candidateAdopted', {
                            version: candidate.adoptedVersion
                          })
                        : candidate.status === 'rejected'
                          ? t('candidateRejected')
                          : t('candidatePending')
                    const adoptable =
                      candidate.status === 'pending' &&
                      candidate.source === 'whole-dxf'
                    return h(
                      'div',
                      {
                        key: candidate.candidateId,
                        className: 'et-cad-candidate'
                      },
                      h('span', { className: 'et-cad-badge' }, sourceLabel),
                      h('span', { className: 'et-cad-badge' }, statusLabel),
                      h(
                        'span',
                        {
                          className: 'et-cad-candidate-summary',
                          title: candidate.summary
                        },
                        candidate.summary
                      ),
                      adoptable && wholeReview?.id === candidate.candidateId
                        ? h(
                            'div',
                            {
                              style: {
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr'
                              }
                            },
                            versionPane(
                              taskDrawing?.history.find(
                                v => v.version === candidate.baseVersion
                              ) ?? {
                                version: candidate.baseVersion,
                                fileName: task.name
                              }
                            ),
                            h(ReviewPane, {
                              sessionId,
                              t,
                              name: candidate.fileName,
                              source:
                                routeRoot +
                                '/tasks/' +
                                task.taskId +
                                '/candidates/' +
                                candidate.candidateId +
                                '/file?session=' +
                                encodeURIComponent(sessionId),
                              onOpened: () =>
                                setWholeReview(current =>
                                  current?.id === candidate.candidateId
                                    ? { ...current, ready: true }
                                    : current
                                )
                            })
                          )
                        : null,
                      adoptable
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'et-cad-task-button',
                              'data-kind': 'primary',
                              disabled:
                                wholeReview?.id === candidate.candidateId &&
                                !wholeReview.ready,
                              onClick: () =>
                                wholeReview?.id === candidate.candidateId &&
                                wholeReview.ready
                                  ? void adoptCandidate(candidate)
                                  : setWholeReview({
                                      id: candidate.candidateId,
                                      ready: false
                                    })
                            },
                            wholeReview?.id === candidate.candidateId
                              ? t('adopt')
                              : t('preview')
                          )
                        : null,
                      candidate.source === 'structured' &&
                        candidate.status === 'pending'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'et-cad-task-button',
                              disabled:
                                candidate.baseVersion !== task.baselineVersion,
                              onClick: () => openPreview(candidate)
                            },
                            t('preview')
                          )
                        : null
                    )
                  })
                : null
            )
          ),
          preview && !comparison
            ? h(
                'div',
                { className: 'et-cad-compare-box' },
                h(
                  'div',
                  { className: 'et-cad-section-label' },
                  t('previewStructured')
                ),
                preview.groups.map(group =>
                  h(
                    'div',
                    { key: group.groupId, className: 'et-cad-history-row' },
                    h('span', { className: 'et-cad-badge' }, group.intent),
                    h(
                      'span',
                      { className: 'et-cad-history-note' },
                      group.label
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'et-cad-task-button',
                        onClick: () => togglePreviewGroup(group.groupId)
                      },
                      group.accepted ? t('groupUndo') : t('groupAdopt')
                    )
                  )
                ),
                h(
                  'div',
                  { className: 'et-cad-task-row' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'et-cad-task-button',
                      'data-kind': 'primary',
                      disabled:
                        !!preview.failed?.length ||
                        !preview.groups.some(group => group.accepted),
                      onClick: exportPreview
                    },
                    t('exportAdopt')
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'et-cad-task-button',
                      onClick: closePreview
                    },
                    t('closePreview')
                  )
                )
              )
            : null,
          taskDrawing
            ? h(
                'div',
                null,
                h(
                  'div',
                  { className: 'et-cad-section-label' },
                  t('versionHistory')
                ),
                h(
                  'select',
                  {
                    value: compareBase ?? '',
                    'aria-label': t('compareVersions'),
                    onChange: (event: { target: HTMLSelectElement }) =>
                      setCompareBase(Number(event.target.value) || null)
                  },
                  h('option', { value: '' }, t('compareVersions')),
                  taskDrawing.history.map(item =>
                    h(
                      'option',
                      { key: item.version, value: item.version },
                      'V' + item.version
                    )
                  )
                ),
                taskDrawing.history.length
                  ? taskDrawing.history.map(record => {
                      const parent = compareBase ?? record.parentVersion
                      return h(
                        'div',
                        {
                          key: record.version,
                          className: 'et-cad-history-row'
                        },
                        h(
                          'span',
                          { className: 'et-cad-badge' },
                          `V${record.version}`
                        ),
                        h(
                          'span',
                          { className: 'et-cad-history-note' },
                          `${record.summary}`
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'et-cad-task-button',
                            onClick: () =>
                              void openVersionFile(
                                taskDrawing.drawingId,
                                record.version,
                                record.fileName
                              )
                          },
                          t('openVersion')
                        ),
                        parent && parent !== record.version
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'et-cad-task-button',
                                onClick: () =>
                                  void compareTo(parent, record.version)
                              },
                              t('compareVersions')
                            )
                          : null,
                        record.version !== taskDrawing.currentVersion
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'et-cad-task-button',
                                onClick: () =>
                                  void restoreVersionOf(record.version)
                              },
                              t('restoreHere')
                            )
                          : null
                      )
                    })
                  : h('div', null, t('historyEmpty'))
              )
            : null,
          comparison
            ? h(
                'div',
                { className: 'et-cad-compare-box' },
                t('compareTarget', {
                  from: comparison.from.version,
                  to: comparison.to.version
                }),
                h(
                  'div',
                  { className: 'et-cad-task-row' },
                  h(
                    'span',
                    { className: 'et-cad-history-note' },
                    `${comparison.from.summary} → ${comparison.to.summary}`
                  )
                ),
                h(
                  'div',
                  {
                    style: { display: 'grid', gridTemplateColumns: '1fr 1fr' }
                  },
                  versionPane(comparison.from),
                  versionPane(comparison.to)
                ),
                comparison.structured?.length
                  ? comparison.structured.map(group => {
                      const ids = new Set<string>()
                      for (const op of group.ops) {
                        for (const id of op.objectIds ?? []) ids.add(id)
                      }
                      return h(
                        'div',
                        { key: group.groupId, className: 'et-cad-history-row' },
                        h('span', { className: 'et-cad-badge' }, group.intent),
                        h(
                          'span',
                          { className: 'et-cad-history-note' },
                          group.label ?? String(group.ops.length)
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'et-cad-task-button',
                            onClick: () =>
                              void openVersionFile(
                                comparison.drawingId,
                                comparison.to.version,
                                comparison.to.fileName
                              )
                          },
                          t('openVersion')
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'et-cad-task-button',
                            onClick: () => {
                              const expected = versionAttachmentId(
                                comparison.drawingId,
                                comparison.to.version
                              )
                              if (cadContext?.attachmentId !== expected) {
                                setTaskStatus('locateHint')
                                return
                              }
                              sendFrame({
                                type: 'cad.locate-ref',
                                requestId: ++sequence.current,
                                attachmentId: cadContext.attachmentId,
                                selection: { objectIds: [...ids] }
                              })
                            }
                          },
                          t('locate')
                        )
                      )
                    })
                  : h(
                      'div',
                      { className: 'et-cad-toolbar-note' },
                      t('noStructuredDiff')
                    )
              )
            : null
        )
      }
      if (taskStatus) {
        taskCardChildren.push(
          h(
            'div',
            {
              role: 'status',
              className: 'et-cad-toolbar-note',
              'data-tone': 'feedback'
            },
            statusText(taskStatus)
          )
        )
      }
      const taskCardNode = h(
        'div',
        {
          className: 'et-cad-task-card',
          hidden: !(task || active || sessionTasks.length || drawings.length)
        },
        taskCardChildren
      )

      return h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            minWidth: 0
          }
        },
        openStatus ||
          contextStatus ||
          cadContext?.paperSpace ||
          (!active && !attachments.length && !drawings.length && !intent)
          ? h(
              'div',
              { role: 'status', className: 'et-cad-draft-toolbar' },
              openStatus
                ? t(openStatus)
                : contextStatus
                  ? t(contextStatus)
                  : cadContext?.paperSpace
                    ? t('modelSpaceOnly')
                    : t('empty')
            )
          : null,
        !manualActive &&
          (panel ||
            ((!active || ambiguous || openStatus === 'openFailed') &&
              ready &&
              (!openStatus || ambiguous || openStatus === 'openFailed') &&
              (attachments.length || drawings.length)))
          ? h(
              'div',
              {
                className: 'et-cad-draft-toolbar',
                style: { maxHeight: '45%', overflow: 'auto' },
                onKeyDown: (e: KeyboardEvent) => {
                  if (e.key === 'Escape') setPanel(null)
                }
              },
              panel &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'et-cad-task-button',
                    style: { float: 'right' },
                    onClick: () => setPanel(null),
                    'aria-label': '×'
                  },
                  '×'
                ),
              panel === 'ai'
                ? h(
                    'div',
                    {},
                    taskCardNode,
                    sessionTasks.length > 0 &&
                      h(
                        'details',
                        {},
                        h(
                          'summary',
                          { style: { cursor: 'pointer' } },
                          t('taskList') + ' (' + sessionTasks.length + ')'
                        ),
                        h(
                          'div',
                          { className: 'et-cad-files' },
                          sessionTasks.map(item =>
                            h(
                              'button',
                              {
                                key: item.taskId,
                                title: item.taskId,
                                onClick: () => void openTask(item.taskId)
                              },
                              item.name +
                                ' · ' +
                                t('baselineBadge', {
                                  version: item.baselineVersion
                                })
                            )
                          )
                        )
                      )
                  )
                : h(
                    'div',
                    { className: 'et-cad-files' },
                    h('input', {
                      type: 'search',
                      placeholder: t('title') + '…',
                      'aria-label': t('title'),
                      value: query,
                      onChange: (event: { target: { value: string } }) =>
                        setQuery(event.target.value)
                    }),
                    attachments.length > 0 && h('strong', {}, t('attachments')),
                    attachments
                      .filter(item =>
                        item.name
                          .toLowerCase()
                          .includes(query.trim().toLowerCase())
                      )
                      .map(item =>
                        h(
                          'button',
                          {
                            key: item.attachmentId,
                            title: item.path ?? item.attachmentId,
                            'aria-current':
                              active?.attachmentId === item.attachmentId,
                            onClick: () => {
                              if (task) closeTask()
                              workspaceRead.current?.abort()
                              handled.current = intent
                              setAutomaticName(null)
                              setPanel(null)
                              open(item)
                            }
                          },
                          item.name +
                            (attachments.filter(
                              other => other.name === item.name
                            ).length > 1
                              ? ' · ' + item.attachmentId.slice(-8)
                              : '')
                        )
                      ),
                    drawings.length > 0 && h('strong', {}, t('workspaceFiles')),
                    drawings
                      .filter(item =>
                        item.name
                          .toLowerCase()
                          .includes(query.trim().toLowerCase())
                      )
                      .map(item =>
                        h(
                          'button',
                          {
                            key: item.drawingId,
                            title: item.name,
                            'aria-current':
                              active?.drawingId === item.drawingId,
                            onClick: () => {
                              if (task) closeTask()
                              workspaceRead.current?.abort()
                              handled.current = intent
                              setPanel(null)
                              setAutomaticName(null)
                              void openVersionFile(
                                item.drawingId,
                                item.currentVersion,
                                item.name
                              ).catch(() => setStatus('openFailed'))
                            }
                          },
                          item.name + ' · V' + item.currentVersion
                        )
                      )
                  )
            )
          : null,
        h('iframe', {
          ref: frame,
          src: `${routeRoot}/viewer/?session=${encodeURIComponent(sessionId)}`,
          title: t('title'),
          allowFullScreen: true,
          style: {
            display: 'block',
            flex: '1 1 0',
            minHeight: 0,
            width: '100%',
            border: 0
          }
        }),
        h('style', null, panelStyles)
      )
    }

    return {
      inject: {
        slots: { required: true },
        locale: { required: true },
        sidebarRightTabs: { required: true },
        sidebarRight: { required: true },
        conversation: { required: false },
        remote: { required: false },
        'remote.workspaceFiles': { required: false }
      },
      apply(ctx: {
        effect: <T>(callback: () => T, name?: string) => T
        locale: {
          register: (
            ns: string,
            messages: Record<string, Record<string, string>>
          ) => void
          bind: (ns: string) => (key: string) => string
        }
        sidebarRightTabs: {
          register: (entry: unknown) => unknown
        }
        sidebarRight: {
          openTab: (
            kind: string,
            navigation: { params: Record<string, string> }
          ) => void
        }
        conversation?: {
          resolveDraftAttachments?: (ids: string[]) => Array<{
            id: string
            kind?: string
            file: { name: string }
          }>
        }
        remote?: {
          workspaceFiles?: {
            readBytes: (
              sessionId: string,
              path: string,
              options: { range: { offset: number } },
              signal?: AbortSignal
            ) => Promise<{
              ok: boolean
              error?: unknown
              value?: {
                bytes?: number
                version?: string
                offset?: number
                eof?: boolean
                data: Uint8Array
                absolutePath?: string
              }
            }>
          }
        }
        slots: {
          inject: (name: string, register: () => unknown) => unknown
          register: (
            entry: { name: string; key?: string; id?: string },
            component?: unknown
          ) => unknown
        }
      }) {
        ctx.effect(
          () => ctx.locale.register(NS, messages),
          'et-dsh-plugin: dictionaries'
        )
        const t = ctx.locale.bind(NS)
        /** 按宿主配置的窗口读图,避免整文件上限,并拒绝拼接不同版本。 */
        async function readWorkspaceFile(
          sessionId: string,
          path: string,
          signal: AbortSignal
        ) {
          let bytes: Uint8Array | undefined
          let version: string | undefined
          const chunks: Uint8Array[] = []
          let offset = 0
          while (!signal.aborted) {
            const result = await ctx.remote!.workspaceFiles!.readBytes(
              sessionId,
              path,
              { range: { offset } },
              signal
            )
            if (!result.ok) throw result.error
            const part = result.value!
            if (offset === 0) {
              if (part.bytes !== undefined) bytes = new Uint8Array(part.bytes)
              version = part.version
            }
            if (
              part.version !== version ||
              part.offset !== offset ||
              part.bytes !== bytes?.length ||
              (!part.eof && !part.data.length)
            )
              throw new Error('Incomplete or changed CAD file')
            if (bytes) bytes.set(part.data, offset)
            else chunks.push(part.data)
            offset += part.data.length
            if (part.eof) {
              if (!bytes) {
                bytes = new Uint8Array(offset)
                let position = 0
                for (const chunk of chunks) {
                  bytes.set(chunk, position)
                  position += chunk.length
                }
              }
              if (offset !== bytes.length)
                throw new Error('Incomplete CAD file')
              return {
                absolutePath: part.absolutePath!,
                version: version!,
                bytes: bytes.buffer
              }
            }
          }
          signal.throwIfAborted()
        }
        const body = (props: {
          sessionId: string
          useTabInfo: () => { tab: Navigation }
          useInput?: <T>(select: (state: unknown) => T) => T
          inputActions?: InputActions
        }) => {
          const { tab } = props.useTabInfo()
          const params = tab.navigation?.params
          const draftId = params?.draftId
          const ownsDraft = props.useInput?.(
            state =>
              !!draftId &&
              !!state &&
              typeof state === 'object' &&
              'attachmentIds' in state &&
              (state as { attachmentIds: string[] }).attachmentIds.includes(
                draftId
              )
          )
          const draftFile =
            ownsDraft && params!.sessionId === props.sessionId
              ? ctx.conversation?.resolveDraftAttachments?.([draftId!])[0]?.file
              : undefined
          return props.sessionId
            ? h(DrawingPanel, {
                key: props.sessionId,
                sessionId: props.sessionId,
                navigation: {
                  ...tab.navigation,
                  address: tab.navigation?.address ?? tab.contentId
                },
                inputActions: props.inputActions,
                draftFile,
                readWorkspaceFile,
                t
              })
            : null
        }
        ctx.effect(
          () =>
            ctx.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              priority: 'extension',
              patterns: ['*.dwg', '*.dxf'],
              canOpen: (address: string) => address.startsWith(FILE_PREFIX),
              title: (address: string) =>
                address.startsWith(FILE_PREFIX)
                  ? decode(address.slice(address.lastIndexOf('/') + 1))
                  : t('title'),
              guide: [
                {
                  id: 'et-cad-viewer',
                  order: 10,
                  title: () => t('title'),
                  description: () => t('description')
                }
              ]
            }),
          'et-dsh-plugin: CAD tab'
        )

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register(
                { name: 'sidebar.right.pane.tab', key: TAB_ID },
                body
              )
            ),
          'et-dsh-plugin: CAD body'
        )

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab.title', () =>
              ctx.slots.register(
                { name: 'sidebar.right.pane.tab.title', key: TAB_ID },
                () => h('span', null, t('title'))
              )
            ),
          'et-dsh-plugin: CAD title'
        )

        // 与宿主附件栏共享同一会话的有序草稿,保留上传、重试、移除等原生行为。
        let draftRequest = 0
        /** 输入框附件状态(选中草稿 ID 列表)。 */
        interface MaybeAttachmentIds {
          attachmentIds?: string[]
        }
        /** 在会话输入框内绑定图纸卡片,按附件栏顺序区分同名文件。 */
        function DraftClickBridge({
          useInput,
          sessionId
        }: {
          useInput: <T>(select: (state: unknown) => T) => T
          sessionId: string
        }) {
          const marker = useRef<HTMLSpanElement | null>(null)
          const ids = useInput(
            state =>
              (state as MaybeAttachmentIds | undefined)?.attachmentIds ?? []
          )
          useEffect(() => {
            const composer = marker.current?.closest('[data-composer-card]')
            if (!composer || !ids?.length) return
            function click(event: Event) {
              const target = event.target as Element | null
              if (!target?.closest || target.closest('button')) return
              const card = target.closest('div[title]') as HTMLElement | null
              const rail = card?.closest('[role="group"]')
              if (
                !rail ||
                !rail.closest('[data-slot="conversation.input.attachments"]') ||
                card!.parentElement?.parentElement !== rail ||
                !drawingName.test(card!.title)
              )
                return
              const items = ctx.conversation?.resolveDraftAttachments?.(ids)
              if (!items || items.length !== rail.children.length) return
              const index = Array.prototype.indexOf.call(
                rail.children,
                card!.parentElement
              )
              const attachment = items[index]
              if (
                attachment?.kind !== 'file' ||
                attachment.file.name !== card!.title
              )
                return
              ctx.sidebarRight.openTab(TAB_KIND, {
                params: {
                  draftId: attachment.id,
                  sessionId,
                  requestId: 'draft-' + ++draftRequest
                }
              })
            }
            composer.addEventListener('click', click)
            return () => composer.removeEventListener('click', click)
          }, [ids, sessionId])
          return h('span', { ref: marker, hidden: true })
        }
        ctx.effect(
          () =>
            ctx.slots.inject('conversation.input.left', () =>
              ctx.slots.register(
                { name: 'conversation.input.left', id: TAB_ID },
                DraftClickBridge
              )
            ),
          'et-dsh-plugin: pending drawing attachment'
        )

        ctx.effect(() => {
          let requestId = Date.now()
          function onAttachmentClick(event: Event) {
            const card =
              event.target instanceof Element
                ? event.target.closest('[data-message-attachments] span[title]')
                : null
            const name = card?.getAttribute('title')
            if (name && drawingName.test(name)) {
              ctx.sidebarRight.openTab(TAB_KIND, {
                params: { name, requestId: String(++requestId) }
              })
            }
          }
          document.addEventListener('click', onAttachmentClick)
          return () => document.removeEventListener('click', onAttachmentClick)
        }, 'et-dsh-plugin: drawing attachment click')
      }
    }
  }
})

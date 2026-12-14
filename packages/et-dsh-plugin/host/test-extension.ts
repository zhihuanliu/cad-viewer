/**
 * 测试扩展:行业 Skill/MCP 的占位实现,验证“结构化改动”这条采用路径。
 *
 * - cover-replace:参照参考区域,把目标对象整组替换为新矩形;
 *   保留对象完全不触碰(由 Host 采用时再加一道保留守卫复核)。
 * - light-placement:在目标区域内按等距网格布灯;落入 LIGHT 图层,
 *   与保留对象区域重叠的灯位跳过。
 *
 * 真实扩展应直接向 tasks/<id>/rounds/<n>/candidates 提交结构化改动;
 * 本文件只是替身,把生成与提交合并成一个可测试的入口。
 */
import type { ChangeGroup, TaskBrief } from './vault.js'
import { addCandidate, taskBrief } from './vault.js'

function boxOf(ref: TaskBrief['refs'][number]): number[] | null {
  const bounds = ref?.selection?.bboxWcs
  if (Array.isArray(bounds) && bounds.length === 4) return bounds
  return null
}

function refsByPurpose(brief: TaskBrief, purpose: string) {
  return (brief.refs ?? []).filter(ref => ref.purpose === purpose)
}

/**
 * 盖板式替换:删除目标引用中的图元,插入一块参考区域的新盖板矩形。
 * 参考区域取参考引用的包围盒,内缩 5% 作为替换盖板。
 */
function buildCoverReplace(brief: TaskBrief) {
  const targets = refsByPurpose(brief, 'target')
  const references = refsByPurpose(brief, 'reference')
  if (!targets.length || !references.length) {
    throw new Error('cover-replace needs target and reference refs')
  }
  const targetIds = targets.flatMap(ref => ref.selection?.objectIds ?? [])
  if (!targetIds.length) {
    throw new Error('target ref must reference entities (objectIds)')
  }
  const referenceBox = boxOf(references[0])
  if (!referenceBox) {
    throw new Error('reference ref must carry a bboxWcs rectangle')
  }
  const [minX, minY, maxX, maxY] = referenceBox
  const insetX = (maxX - minX) * 0.05
  const insetY = (maxY - minY) * 0.05
  const groups: ChangeGroup[] = [
    {
      groupId: 'g-cover',
      intent: 'replace',
      label: '盖板替换(删旧+插新)',
      ops: [
        { op: 'erase', objectIds: targetIds },
        {
          op: 'add',
          type: 'rectangle',
          data: {
            corner1: { x: minX + insetX, y: minY + insetY },
            corner2: { x: maxX - insetX, y: maxY - insetY }
          },
          layer: 'COVER'
        }
      ]
    }
  ]
  return {
    changes: groups,
    summary: `盖板替换:删除 ${targetIds.length} 个目标图元,插入盖板矩形`
  }
}

/**
 * 布灯式新增:在目标区域内按间距布灯,跳过与保留区域重叠的灯位。
 */
function buildLightPlacement(brief: TaskBrief) {
  const targets = refsByPurpose(brief, 'target')
  const preserved = refsByPurpose(brief, 'preserve')
  if (!targets.length) {
    throw new Error('light-placement needs a target region ref')
  }
  const region = boxOf(targets[0])
  if (!region) {
    throw new Error('target ref must carry a bboxWcs rectangle')
  }
  const [minX, minY, maxX, maxY] = region
  if (!(maxX > minX && maxY > minY)) {
    throw new Error('target region must have extent')
  }
  const preservedBoxes = preserved
    .map(boxOf)
    .filter((box): box is number[] => box !== null)
  const radius = Math.min((maxX - minX) / 8, (maxY - minY) / 8, 0.5)
  const spacing = radius * 2 + 0.4
  const lights: ChangeGroup['ops'] = []
  for (let x = minX + spacing / 2; x <= maxX; x += spacing) {
    for (let y = minY + spacing / 2; y <= maxY; y += spacing) {
      const overlaps = preservedBoxes.some(([pMinX, pMinY, pMaxX, pMaxY]) => {
        const nearestX = Math.max(pMinX, Math.min(x, pMaxX))
        const nearestY = Math.max(pMinY, Math.min(y, pMaxY))
        return (x - nearestX) ** 2 + (y - nearestY) ** 2 <= radius ** 2
      })
      if (overlaps) continue
      lights.push({
        op: 'add',
        type: 'circle',
        data: { center: { x, y }, radius },
        layer: 'LIGHT'
      })
    }
  }
  if (!lights.length) {
    throw new Error('no light position fits the target region')
  }
  return {
    changes: [
      {
        groupId: 'g-lights',
        intent: 'add',
        label: `布灯 ${lights.length} 盏`,
        ops: lights
      }
    ] as ChangeGroup[],
    summary: `布灯 ${lights.length} 盏(LIGHT 图层,避开保留区域)`
  }
}

const GENERATORS: Record<
  string,
  (brief: TaskBrief) => { changes: ChangeGroup[]; summary: string }
> = {
  'cover-replace': buildCoverReplace,
  'light-placement': buildLightPlacement
}

/**
 * 生成并登记结构化候选。
 * @param input.taskId 目标任务。
 * @param input.sessionId 仅来源会话可读取任务简报。
 * @param input.kind cover-replace | light-placement
 * @param input.round 候选所在轮次,缺省为任务当前轮。
 */
export async function generateStructuredCandidate({
  taskId,
  sessionId,
  kind,
  round
}: {
  taskId: string
  sessionId: string
  kind: string
  round?: number
}) {
  const builder = GENERATORS[kind]
  if (!builder) {
    throw new Error(`unknown test generator ${kind}`)
  }
  const brief = await taskBrief(taskId, sessionId)
  const { changes, summary } = builder(brief)
  const candidate = await addCandidate({
    taskId,
    sessionId,
    round: round ?? brief.round,
    baseVersion: brief.target.baselineVersion,
    source: 'structured',
    changes,
    summary,
    extensionId: `test:${kind}`
  })
  return { ...candidate, generatedBy: kind }
}

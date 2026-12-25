import { win32 } from 'node:path'

import { sha256Hex } from '@local/cad-workbench-core/dsh/host/storage'
import type {
  FileAttachmentRef,
  HostSessionEvent
} from '@local/cad-workbench-core/dsh/host/types'

/** Desktop uses @paths, while browser uploads have an attachment ID. */
export function acapDrawingRefs(event: HostSessionEvent): FileAttachmentRef[] {
  const data = event.data
  if (
    event.type !== 'user/message' ||
    data?.source?.kind !== 'user' ||
    !Array.isArray(data.content)
  )
    return []
  const files: FileAttachmentRef[] = []
  for (const b of data.content) {
    const a = b?.type === 'file' ? b.attachment : null
    if (
      typeof a?.attachmentId === 'string' &&
      a.attachmentId.trim() &&
      a.attachmentId.length <= 512 &&
      !/^(path|upload|workspace):/.test(a.attachmentId) &&
      (a.bytes === undefined ||
        (Number.isSafeInteger(a.bytes) && a.bytes > 0)) &&
      typeof a.name === 'string' &&
      a.name.length <= 255 &&
      /^[^\\/:\p{Cc}]+\.(dwg|dxf)$/iu.test(a.name)
    ) {
      files.push({ attachmentId: a.attachmentId, name: a.name, bytes: a.bytes })
    }
    // Only accept explicit owner references. Never treat snippets in model output as paths.
    if (
      b?.type !== 'text' ||
      typeof b.text !== 'string' ||
      (data.source.principal?.kind ?? 'owner') !== 'owner'
    )
      continue
    for (const m of b.text.matchAll(
      /(?:^|\s)@(?:"([A-Z]:[\\/][^":\r\n]+\.(?:dwg|dxf))"|([A-Z]:[\\/][^\s":]+\.(?:dwg|dxf)))(?=$|\s|[,，。;；])/gi
    )) {
      const path = win32.normalize(m[1] ?? m[2])
      files.push({
        name: win32.basename(path),
        path,
        attachmentId: 'path:' + sha256Hex(path)
      })
    }
  }
  return files
}

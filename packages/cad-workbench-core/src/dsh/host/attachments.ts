import { acapMaxDrawingBytes } from './limits.js'
import { VaultError } from './storage.js'
import type { DshHostContext, FileAttachmentRef } from './types.js'

/** Read an indexed upload with the same byte budget for preview, tasks and archiving. */
export async function acapReadAttachment(
  ctx: DshHostContext,
  ref: FileAttachmentRef,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  if (ref.bytes !== undefined && ref.bytes > acapMaxDrawingBytes)
    throw new VaultError('size-limit', 'Drawing too large')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of ctx.attachments.readFileStream(ref, signal)) {
    signal?.throwIfAborted()
    size += Buffer.byteLength(chunk)
    if (size > acapMaxDrawingBytes)
      throw new VaultError('size-limit', 'Drawing too large')
    if (ref.bytes !== undefined && size > ref.bytes)
      throw new VaultError('conflict', 'Attachment size changed')
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  signal?.throwIfAborted()
  if (ref.bytes !== undefined && size !== ref.bytes)
    throw new VaultError('conflict', 'Attachment size changed')
  return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size)
}


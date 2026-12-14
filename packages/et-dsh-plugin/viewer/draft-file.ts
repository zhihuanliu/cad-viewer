/** 在本地读取待发送图纸,并返回与 DSH 原样存储相同的内容标识。 */

/** Worker 全局的最小类型面(此环境里 window 全局同时是 Worker 全局)。 */
interface DraftWorkerGlobals {
  onmessage: ((event: MessageEvent<File>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
  crypto?: { subtle?: SubtleCrypto }
  sha256?: (bytes: Uint8Array) => Uint8Array
}
declare function importScripts(...urls: string[]): void
;(self as DraftWorkerGlobals).onmessage = async ({
  data: file
}: MessageEvent<File>) => {
  try {
    const bytes = await file.arrayBuffer()
    let digest: Uint8Array
    if (self.crypto?.subtle) {
      digest = new Uint8Array(await self.crypto.subtle.digest('SHA-256', bytes))
    } else {
      // 内网 HTTP 页面可能没有 Web Crypto,仍在本地工作线程完成摘要。
      importScripts('./fast-sha256.js')
      digest = (self as DraftWorkerGlobals).sha256!(new Uint8Array(bytes))
    }
    const hex = Array.from(digest, byte =>
      byte.toString(16).padStart(2, '0')
    ).join('')
    ;(self as DraftWorkerGlobals).postMessage(
      { attachmentId: 'sha256:' + hex, bytes },
      [bytes]
    )
  } catch {
    ;(self as DraftWorkerGlobals).postMessage({ error: 'read-failed' })
  }
}

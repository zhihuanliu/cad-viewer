import { pipeline } from 'node:stream/promises'

import type { Peer, ServerRouteRegistration } from './types.js'

/** DSH resources only serve GET/HEAD. Use a handler for API routes with request bodies. */
export function acapHttpHandler(
  dispatch: (request: Request, peer?: Peer) => Promise<Response>
): NonNullable<ServerRouteRegistration['handler']> {
  return async (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    peer?: Peer
  ) => {
    const controller = new AbortController()
    const onClose = () => {
      if (!res.writableFinished) controller.abort()
    }
    res.once('close', onClose)
    try {
      const request = new Request(new URL(req.url ?? '/', 'http://localhost'), {
        method: req.method,
        signal: controller.signal,
        headers: req.headers as unknown as HeadersInit,
        ...(req.method === 'POST' ? { body: req, duplex: 'half' } : {})
      } as RequestInit)
      const result = await dispatch(request, peer)
      if (controller.signal.aborted) {
        await result.body?.cancel()
        return
      }
      res.writeHead(result.status, {
        'cache-control': 'no-store',
        ...Object.fromEntries(result.headers)
      })
      if (result.body)
        await pipeline(result.body, res, { signal: controller.signal })
      else res.end()
    } catch (error) {
      if (controller.signal.aborted || res.destroyed) return
      if (res.headersSent)
        res.destroy(error instanceof Error ? error : undefined)
      else {
        res.writeHead(500, { 'cache-control': 'no-store' })
        res.end()
      }
    } finally {
      res.off('close', onClose)
    }
  }
}

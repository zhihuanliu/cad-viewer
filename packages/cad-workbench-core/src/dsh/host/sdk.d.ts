import type { HostSession } from './types.js'
export interface AcApTool {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: { schema: unknown; render(args: unknown, result: unknown): unknown[] }
  execute(
    args: Record<string, unknown>,
    exec: {
      agent?: { session: HostSession }
      signal: AbortSignal
      callId: string
    }
  ): Promise<unknown>
}
/** Bundled from the native DSH tool schema compiler. */
export function defineTool(definition: AcApTool): AcApTool

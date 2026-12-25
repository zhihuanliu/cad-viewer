import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const launcher = fileURLToPath(new URL('../runtime/launch.py', import.meta.url))
const run = promisify(execFile)

/** Execute a packaged entry with arguments constructed by its Host adapter. */
export async function acapRunPythonSkill(
  name: 'dxf-subdrawing-splitter',
  args: string[],
  temp: string,
  signal: AbortSignal,
  boundsFile?: string
) {
  signal.throwIfAborted()
  const configured = process.env.ET_CAD_PYTHON
  if (configured && !isAbsolute(configured))
    throw Error('ET_CAD_PYTHON must be absolute')
  // Flash forwards PATH but filters custom variables when spawning the DSH process.
  const imagePython = '/usr/local/bin/python3'
  const python =
    configured ||
    (process.platform === 'linux' && existsSync(imagePython)
      ? imagePython
      : process.platform === 'win32'
        ? 'python.exe'
        : 'python3')
  const { PATH, SystemRoot, LANG } = process.env
  const { stdout } = await run(
    python,
    ['-I', '-B', '-X', 'utf8', launcher, name, ...args],
    {
      cwd: temp,
      signal,
      timeout: 180000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      env: {
        PATH,
        SystemRoot,
        LANG,
        HOME: temp,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
        OPENBLAS_NUM_THREADS: '1',
        OMP_NUM_THREADS: '1',
        EZDXF_DISABLE_C_EXT: '1',
        ET_CAD_SNAPSHOT_BOUNDS: boundsFile
      }
    }
  ).catch(
    (error: NodeJS.ErrnoException & { stderr?: string; killed?: boolean }) => {
      signal.throwIfAborted()
      if (
        error.code === 'ENOENT' ||
        error.stderr?.includes('ModuleNotFoundError')
      )
        throw Error(
          'CAD Python runtime unavailable. Check ET_CAD_PYTHON and locked dependencies.'
        )
      if (error.killed)
        throw Error('CAD skill timeout or output limit exceeded')
      throw Error(
        'CAD skill failed: ' +
          (error.stderr ?? '').slice(-300).replaceAll(temp, '<temp>')
      )
    }
  )

  return stdout
}

import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** `read`: Refiner, Reviewer. `write`: Implementierer im Worktree. `qs`: schreibt nur unter `e2e/`. */
export type Mode = 'read' | 'write' | 'qs'
export type PolicyContext = { mode: Mode; cwd: string }
export type Decision = { allow: true } | { allow: false; reason: string }

const ALLOW: Decision = { allow: true }

function forbidden(tool: string): Decision {
  return { allow: false, reason: `Das Tool ${tool} ist für diese Rolle nicht erlaubt.` }
}

/**
 * `path.relative` vergleicht unter Windows ohne Groß- und Kleinschreibung
 * und liefert für ein anderes Laufwerk einen absoluten Pfad.
 */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, resolve(root, path))
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function checkPath(root: string, value: unknown, optional: boolean): Decision {
  if (value === undefined && optional) return ALLOW
  if (typeof value !== 'string') return { allow: false, reason: 'Pfad fehlt oder ist kein Text.' }
  return isInside(root, value) ? ALLOW : { allow: false, reason: `${value} liegt außerhalb des Arbeitsverzeichnisses.` }
}

function checkWrite(root: string, value: unknown): Decision {
  const inside = checkPath(root, value, false)
  if (!inside.allow) return inside
  const first = relative(root, resolve(root, value as string)).split(/[\\/]/)[0]
  return first === '.git' ? { allow: false, reason: 'Im .git-Verzeichnis wird nichts geschrieben.' } : ALLOW
}

function checkE2e(root: string, value: unknown): Decision {
  const inside = checkPath(root, value, false)
  if (!inside.allow) return inside
  return isInside(join(root, 'e2e'), resolve(root, value as string))
    ? ALLOW
    : { allow: false, reason: 'Die QS schreibt nur unter e2e/.' }
}

/**
 * Wörtlich zu vergleichende Kommandos. Die Muster lassen keine Shell-Zeichen zu, also keine
 * Verkettung; git bleibt dem Handler vorbehalten.
 */
const COMMANDS: Record<'write' | 'qs', { patterns: RegExp[]; hint: string }> = {
  write: {
    patterns: [
      /^npm (test|ci|install|run build|run typecheck)$/,
      /^npm test -- [\w./-]+$/,
      /^npm install( (-D|--save-dev))?( (@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~-]+)?)+$/,
    ],
    hint: 'Erlaubt sind nur: npm test [-- <pfad>], npm run typecheck, npm run build, npm ci, npm install [-D] <paket>…',
  },
  qs: {
    patterns: [/^npx playwright test( [\w./:-]+)*$/],
    hint: 'Erlaubt ist nur: npx playwright test [<pfad>…]',
  },
}

const CD = /^cd\s+(?:"([^"]+)"|(\S+))\s*&&\s*/

/** Agenten stellen oft `cd <Arbeitsverzeichnis> &&` voran; das ist harmlos, solange es genau dorthin geht. */
function withoutCd(command: string, cwd: string): string | undefined {
  const match = CD.exec(command)
  if (match === null) return command
  const target = match[1] ?? match[2] ?? ''
  return relative(cwd, resolve(cwd, target)) === '' ? command.slice(match[0].length) : undefined
}

function checkCommand(value: unknown, allowed: { patterns: RegExp[]; hint: string }, cwd: string): Decision {
  const command = withoutCd(typeof value === 'string' ? value.trim() : '', cwd)
  if (command !== undefined && allowed.patterns.some((pattern) => pattern.test(command))) return ALLOW
  return { allow: false, reason: allowed.hint }
}

/** Was hier nicht erlaubt wird, ist verboten. */
export function decide(tool: string, input: Record<string, unknown>, ctx: PolicyContext): Decision {
  switch (tool) {
    case 'Read':
      return checkPath(ctx.cwd, input.file_path, false)
    case 'Grep':
      return checkPath(ctx.cwd, input.path, true)
    case 'Glob': {
      const pattern = input.pattern
      if (typeof pattern !== 'string' || isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) {
        return { allow: false, reason: 'Das Glob-Muster muss relativ sein und darf kein .. enthalten.' }
      }
      return checkPath(ctx.cwd, input.path, true)
    }
    case 'Write':
    case 'Edit':
      if (ctx.mode === 'write') return checkWrite(ctx.cwd, input.file_path)
      if (ctx.mode === 'qs') return checkE2e(ctx.cwd, input.file_path)
      return forbidden(tool)
    case 'Bash':
      return ctx.mode === 'read' ? forbidden(tool) : checkCommand(input.command, COMMANDS[ctx.mode], ctx.cwd)
    case 'StructuredOutput':
      // Über dieses Tool liefert die Sitzung ihr Ergebnis nach `outputFormat`.
      return ALLOW
    default:
      return forbidden(tool)
  }
}

export function describeCall(tool: string, input: Record<string, unknown>): string {
  const detail = [input.command, input.file_path, input.path, input.pattern].find((v) => typeof v === 'string')
  return detail === undefined ? tool : `${tool} (${String(detail)})`
}

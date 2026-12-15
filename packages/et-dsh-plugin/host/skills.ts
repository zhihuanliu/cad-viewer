import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { DshSkillContext, DshSkillRegistration } from './types.js'

const root = fileURLToPath(new URL('../skills/', import.meta.url))

function checkPath(path: string) {
  const entry = lstatSync(path)
  if (entry.isSymbolicLink()) throw new Error('Unsupported skill link: ' + path)
  return entry
}

function readSkill(directory: string, name: string): DshSkillRegistration {
  const path = join(directory, 'SKILL.md')
  if (!checkPath(path).isFile()) throw new Error('Expected SKILL.md')
  const lines = readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
  if (lines.shift() !== '---') throw new Error('Missing frontmatter')
  const end = lines.indexOf('---')
  if (end < 0) throw new Error('Unclosed frontmatter')
  const fields = new Map<string, string>()
  for (const line of lines.slice(0, end)) {
    const match = /^(name|description):[ \t]+(.+)$/.exec(line)
    const value = match?.[2]?.trim()
    if (
      !match ||
      !value ||
      fields.has(match[1]) ||
      /^[|>!&*[{'"#]|\s#|:\s/.test(value)
    )
      throw new Error('Unsupported metadata: ' + line)
    fields.set(match[1], value)
  }
  const description = fields.get('description')
  const content = lines
    .slice(end + 1)
    .join('\n')
    .trim()
  if (
    !/^[a-z0-9-]+$/.test(name) ||
    fields.get('name') !== name ||
    !description ||
    !content
  )
    throw new Error('Invalid skill name, description or body')
  return {
    name,
    description,
    content,
    source: 'bundled',
    path,
    resourceBase: { kind: 'directory', path: directory },
    invocation: { modelInvocable: true, userInvocable: true }
  }
}

/** Build fails on invalid resources. Hosts can report and skip individual failures. */
export function readBundledSkills(
  base = root,
  report: (path: string, error: unknown) => void = (_path, error) => {
    throw error
  }
) {
  const skills: DshSkillRegistration[] = []
  try {
    checkPath(base)
    for (const name of readdirSync(base)) {
      const directory = join(base, name)
      try {
        if (!checkPath(directory).isDirectory()) continue
        skills.push(readSkill(directory, name))
      } catch (error) {
        report(directory, error)
      }
    }
  } catch (error) {
    report(base, error)
  }
  return skills
}

/** Bind each registration disposer to the injected service lifetime. */
export function registerBundledSkills(ctx: DshSkillContext, base = root) {
  const report = (path: string, error: unknown) =>
    console.error('[et-dsh-plugin] skill', path, error)
  for (const skill of readBundledSkills(base, report)) {
    try {
      ctx.effect(
        () => ctx.skills.register(skill),
        'et-dsh-plugin: ' + skill.name
      )
    } catch (error) {
      report(skill.name, error)
    }
  }
}

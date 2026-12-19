/**
 * Ponytail for DeepSeek Harness (DSH).
 *
 * Adapts the original Ponytail prompts and skills to one DSH Host plugin:
 * - a system-prompt section carrying the active level's instructions;
 * - the `/ponytail` command switching level per session (off/lite/full/ultra),
 *   reporting status, and persisting a default through Ponytail's own config file;
 * - the bundled skills registered as runtime skills so `/ponytail-review`,
 *   `/ponytail-audit`, ... and the `skill` tool resolve them.
 *
 * Upstream hooks (`hooks/ponytail-config.js`, `hooks/ponytail-instructions.js`)
 * are reused unchanged so levels, filtering, and config precedence stay in step
 * with the original project. See README.md for attribution.
 *
 * @module @dietrichgebert/ponytail/dsh
 */

import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const {
  DEFAULT_MODE,
  normalizeMode,
  getDefaultMode,
  isDeactivationCommand,
  writeDefaultMode,
} = require('../hooks/ponytail-config.js')
const { getPonytailInstructions } = require('../hooks/ponytail-instructions.js')

/** Cordis plugin name. */
export const name = 'dsh-ponytail'

/** The prompt registry this row contributes to. */
export const inject = ['systemPrompt']

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SKILLS_DIR = join(PLUGIN_ROOT, 'skills')
const COMMAND_HINT = '[lite|full|ultra|off|status|default <mode>]'

/**
 * Validate the row's config. Only `defaultMode` is accepted; omitting it lets
 * the upstream resolver decide (PONYTAIL_DEFAULT_MODE, then the upstream config
 * file, then `full`).
 * @param config raw row config.
 * @returns the pinned default mode, or undefined to delegate to upstream.
 */
function resolveConfig(config) {
  const cfg = config ?? {}
  if (typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new TypeError('dsh-ponytail config must be an object')
  }
  for (const key of Object.keys(cfg)) {
    if (key !== 'defaultMode') {
      throw new TypeError(`dsh-ponytail config has unknown key "${key}" — config is { defaultMode }`)
    }
  }
  if (cfg.defaultMode === undefined) return undefined
  const mode = normalizeMode(cfg.defaultMode)
  if (mode === null) {
    throw new TypeError(`dsh-ponytail config defaultMode must be one of off, lite, full, ultra (got ${JSON.stringify(cfg.defaultMode)})`)
  }
  return mode
}

/**
 * Parse the tiny subset of YAML frontmatter the bundled SKILL.md files use:
 * scalar fields and `>` folded blocks.
 * @param source SKILL.md text.
 * @returns frontmatter fields and the Markdown body.
 */
function parseFrontmatter(source) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source)
  if (match === null) return { fields: {}, body: source.trim() }
  const fields = {}
  let foldedKey = null
  for (const line of match[1].split(/\r?\n/)) {
    if (foldedKey !== null) {
      if (/^\s+\S/.test(line)) {
        fields[foldedKey] = (fields[foldedKey] === '' ? '' : `${fields[foldedKey]} `) + line.trim()
        continue
      }
      foldedKey = null
    }
    const folded = /^([\w-]+):\s*>\s*$/.exec(line)
    if (folded !== null) {
      fields[folded[1]] = ''
      foldedKey = folded[1]
      continue
    }
    const simple = /^([\w-]+):\s*(.*)$/.exec(line)
    if (simple !== null) {
      let value = simple[2].trim()
      if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
      fields[simple[1]] = value
    }
  }
  return { fields, body: match[2].trim() }
}

/**
 * Load every bundled skill. `ponytail-task-to-pr` keeps upstream's
 * `disable-model-invocation` (user-only); the `ponytail` skill is user-only
 * here because `/ponytail` is the mode-switch command.
 * @returns DSH runtime skill registrations.
 */
export function loadSkills() {
  const dirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const skills = []
  for (const dir of dirs) {
    let source
    try {
      source = readFileSync(join(SKILLS_DIR, dir, 'SKILL.md'), 'utf8')
    } catch {
      continue
    }
    const { fields, body } = parseFrontmatter(source)
    const skillName = fields.name || dir
    const description = fields.description || skillName
    const modelInvocable = fields['disable-model-invocation'] !== 'true' && skillName !== 'ponytail'
    const userInvocable = fields['disable-model-invocation'] === 'true' || fields['user-invocable'] !== 'false'
    skills.push({
      name: skillName,
      description,
      content: body,
      invocation: { modelInvocable, userInvocable: skillName === 'ponytail' ? false : userInvocable },
    })
  }
  return skills
}

/**
 * Interpret the `/ponytail` argument grammar, mirroring the original Pi/OpenCode command.
 * @param rawInput command text after `/ponytail`.
 * @param currentMode the session's current mode.
 * @param fallbackMode the configured default mode.
 * @returns a parsed command.
 */
export function parsePonytailCommand(rawInput, currentMode, fallbackMode = DEFAULT_MODE) {
  const fallback = normalizeMode(fallbackMode) ?? DEFAULT_MODE
  const text = String(rawInput || '').trim().toLowerCase()
  if (text === '') {
    if (currentMode && currentMode !== 'off') return { type: 'status' }
    return { type: 'set-mode', mode: fallback === 'off' ? 'full' : fallback }
  }
  const [primary, secondary] = text.split(/\s+/)
  if (primary === 'status') return { type: 'status' }
  if (primary === 'default') {
    const mode = normalizeMode(secondary)
    return mode === null
      ? { type: 'invalid', reason: 'invalid-default-mode' }
      : { type: 'set-default', mode }
  }
  const mode = normalizeMode(primary)
  return mode === null
    ? { type: 'invalid', reason: 'invalid-mode', mode: primary }
    : { type: 'set-mode', mode }
}

/**
 * Register the prompt section, `/ponytail` command, and bundled skills.
 * @param ctx plugin context.
 * @param config row config (`defaultMode`).
 */
export function apply(ctx, config) {
  const pinnedDefault = resolveConfig(config)
  const sessionModes = new WeakMap()
  const defaultMode = () => pinnedDefault ?? normalizeMode(getDefaultMode()) ?? DEFAULT_MODE
  const modeOf = (session) => sessionModes.get(session) ?? defaultMode()

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'ponytail:instructions',
    order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY'),
    interpolate: false,
    replacement: 'Ponytail mode changed; the instructions below replace the earlier Ponytail instructions.',
    retirement: 'Ponytail mode is off. The earlier Ponytail instructions no longer apply.',
    text: (context) => {
      const session = context.agent?.session ?? context.session
      if (session === undefined) return ''
      const mode = modeOf(session)
      return mode === 'off' ? '' : getPonytailInstructions(mode)
    },
  }), 'dsh-ponytail: instructions section')

  // "stop ponytail" / "normal mode" as the whole user message turns the level off,
  // matching the upstream Pi/Claude behavior. The section text changes before
  // the next step assembles.
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'user/message' || event.source?.kind !== 'user') return
    const text = (event.content ?? [])
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .join('\n')
    if (isDeactivationCommand(text) && modeOf(session) !== 'off') sessionModes.set(session, 'off')
  })

  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.effect(() => commandCtx.commands.register({
      name: 'ponytail',
      description: 'Switch ponytail intensity level (lite/full/ultra/off), report status, or set the default',
      input: { hint: COMMAND_HINT },
      handler: ({ agent, rawInput }) => {
        const session = agent.session
        const current = modeOf(session)
        const parsed = parsePonytailCommand(rawInput, current, defaultMode())
        if (parsed.type === 'status') {
          return { kind: 'success', text: `Ponytail: current ${current} • default ${defaultMode()}` }
        }
        if (parsed.type === 'set-default') {
          let written
          try {
            written = writeDefaultMode(parsed.mode)
          } catch (error) {
            return { kind: 'error', text: `Failed to save default mode: ${error?.message ?? String(error)}` }
          }
          if (!written) return { kind: 'error', text: 'Invalid default mode.' }
          const effective = defaultMode()
          return {
            kind: 'success',
            text: effective === written
              ? `Default Ponytail mode set to ${written}.`
              : `Saved default ${written}, but an override keeps the default at ${effective}.`,
          }
        }
        if (parsed.type === 'set-mode') {
          sessionModes.set(session, parsed.mode)
          return { kind: 'success', text: `Ponytail mode set to ${parsed.mode}.` }
        }
        return {
          kind: 'error',
          text: `Unknown ponytail mode "${parsed.mode ?? parsed.reason}". Use lite, full, ultra, off, status, or default <mode>.`,
        }
      },
    }), 'dsh-ponytail: /ponytail command')
  })

  ctx.inject(['skills'], (skillCtx) => {
    for (const skill of loadSkills()) {
      skillCtx.effect(() => skillCtx.skills.register(skill), `dsh-ponytail: skill ${skill.name}`)
    }
  })
}

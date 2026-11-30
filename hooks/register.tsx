import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Decision, Effort, Tier } from '../types'

// Grundregeln: das Modell aus dem Menü ist die Obergrenze, sicherheitsrelevante
// Eingaben werden nie heruntergestuft, ab KEEP Tokens bleibt der Cache warm.
const last = atom({ plugin: 'auto-modell', key: 'last' } as const, null)

const KEEP = 40000
const FAMILIES = ['haiku', 'sonnet', 'opus', 'fable']
const SONNET = 'claude-sonnet-5-5'
const EFFORT: Record<Tier, Effort> = { einfach: 'low', normal: 'medium', schwer: 'high', sicher: 'high' }

const SICHER =
  /türschlo|haustür|schloss|alarm|rauchmelder|heizung|thermostat|klima|lösch|entfern|delete|passw|kennw|token|schlüssel|firewall|portfreigabe|authorized_keys|ssh|volume|speicherpool|backup|sicherheit/i
const SCHWER = /architektur|refactor|konzept|vollcheck|prüfe? alles|ursache|fehleranalyse|migration|migrier|recherchier/i
const FOLGE = /^(ja|nein|ok|okay|gut|mach|weiter|los|genau|passt|fertig|bitte|setz das um)([ ,.!]|$)/i

const SYSTEM = `You route requests (mostly German) sent to a coding agent. Read the latest message and answer with exactly one word:
light - a quick question, translation, wording, formatting, looking up one value.
standard - normal changes with a known cause, building or editing an automation or dashboard.
deep - planning, a fault whose cause is unknown, large rebuilds, research, checking everything.
same - a short follow-up that only continues the previous task.
When unsure between two, choose the higher one.`
const WORDS: Record<string, Tier | 'same'> = { light: 'einfach', standard: 'normal', deep: 'schwer', same: 'same' }

const rank = (model: string): number => FAMILIES.findIndex(family => model.includes(family))
const short = (model: string): string => model.replace(/^claude-/, '')
const label = (d: Decision): string => `auto · ${d.tier} → ${short(d.model)} · ${d.effort}${d.note ? ` (${d.note})` : ''}`

async function classify($: EngineInterface, text: string, previous: Tier | undefined): Promise<Tier | undefined> {
  if (SICHER.test(text)) return 'sicher'
  // Leere Eingaben, Systemmeldungen und kurze Folgeantworten behalten die Stufe.
  if (text === '' || text.startsWith('<') || (text.length <= 30 && FOLGE.test(text))) return previous
  if (text.length > 1500 || SCHWER.test(text)) return 'schwer'
  const reply = await $.model.complete({
    model: 'haiku',
    system: SYSTEM,
    prompt: `Previous: ${previous ?? 'none'}\n\n<message>\n${text}\n</message>`,
    maxTokens: 16,
    timeoutMs: 4000,
  })
  if (!reply.isAnswered) return undefined
  const word = WORDS[reply.text.trim().toLowerCase().match(/^[a-z]+/)?.[0] ?? '']
  return word === 'same' ? previous : word
}

async function isOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get('isOn')) !== false
}

async function decide($: EngineInterface, tier: Tier, model: string, current: string): Promise<Decision> {
  const isCheap = tier === 'einfach' || tier === 'normal'
  const target = isCheap && rank(model) > rank(SONNET) ? SONNET : model
  const effort = EFFORT[tier]
  if (isCheap && target !== current) {
    const tokens = (await $.session.usage()).context.tokens
    // Unbekannte Größe zählt als groß.
    if (tokens === undefined || tokens === null || tokens > KEEP) {
      return { tier, model: current, effort, note: 'Cache behalten' }
    }
  }
  return { tier, model: target, effort }
}

export const register: Register = on => {
  let previous: Tier | undefined
  let warm: string | undefined
  let chosen: string | undefined
  const tiers = new Map<string, Tier>()
  const decisions = new Map<string, Decision>()

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'auto-modell', description: 'Automatische Modellwahl: on | off | status' })
    return next(e)
  })

  on('command.run', { command: 'auto-modell' }, async ($, e) => {
    const verb = e.args.trim()
    if (verb === 'on' || verb === 'off') {
      await $.store.set('isOn', verb === 'on')
      if (verb === 'off') {
        await update($, last, () => null)
        $.ui.status(undefined)
      }
    }
    const shown = await read($, last)
    return { text: `Automatische Modellwahl: ${(await isOn($)) ? 'an' : 'aus'}${shown ? `\nZuletzt: ${label(shown)}` : ''}` }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && (await isOn($))) {
      // Unklar eingestuft: unverändert durchlassen, nie raten.
      const tier = await classify($, e.text.trim(), previous).catch(() => undefined)
      if (tier !== undefined) {
        tiers.set(e.turnId, tier)
        previous = tier
      }
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const tier = e.agentId === undefined ? tiers.get(e.turnId) : undefined
    if (tier === undefined) {
      if (e.agentId === undefined) {
        chosen = e.model
        warm = e.model
      }
      return yield* next(e)
    }
    // Nach einem Modellwechsel (Menü oder Ausweichmodell) wird neu entschieden.
    let decision = decisions.get(e.turnId)
    if (decision === undefined || chosen !== e.model) {
      // Neue Sitzung oder Wechsel im Menü: ab hier gilt das gewählte Modell.
      if (chosen !== e.model) {
        chosen = e.model
        warm = e.model
      }
      decision = await decide($, tier, e.model, warm ?? e.model)
      decisions.set(e.turnId, decision)
      const shown = decision
      await update($, last, () => shown)
      $.ui.status(label(shown))
    }
    // Modelle ohne Effort (z. B. Haiku) bekommen auch keinen.
    const result = yield* next({ ...e, model: decision.model, ...(e.effort === undefined ? {} : { effort: decision.effort }) })
    warm = decision.model
    return result
  })

  on('turn.complete', ($, e, next) => {
    tiers.delete(e.turnId)
    decisions.delete(e.turnId)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const shown = await read($, last)
    if (shown === null || e.props.hasSurvey) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>{label(shown)}</Text>
  })
}

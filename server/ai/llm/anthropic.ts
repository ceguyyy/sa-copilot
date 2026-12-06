// Anthropic Messages API adapter (direct Claude API, or Claude models behind 9router).
import Anthropic from '@anthropic-ai/sdk'
import { config } from '../../config.ts'
import { splitStableSystem } from '../promptParts.ts'
import { MAX_TOOL_ROUNDS, TooManyToolRounds, logUsage, resolveToolName, type Attachment, type RunRequest, type RunResult, type Turn } from './types.ts'

type Msg = Anthropic.Beta.BetaMessageParam
type Block = Anthropic.Beta.BetaContentBlockParam

export const anthropic = new Anthropic({ apiKey: config.anthropic.apiKey ?? null, baseURL: config.anthropic.baseURL })

// Server-side refusal fallback (Claude API only): rerun on a fallback model if the primary declines.
const FALLBACK = config.anthropic.proxied ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }

function attachmentBlocks(attachments: Attachment[]): Block[] {
  return attachments.flatMap((a): Block[] =>
    a.kind === 'pdf'
      ? [{ type: 'document', title: a.name, source: { type: 'base64', media_type: 'application/pdf', data: a.data } }]
      : [
          { type: 'image', source: { type: 'base64', media_type: a.mediaType as 'image/png', data: a.data } },
          { type: 'text', text: `(image above: ${a.name})` },
        ],
  )
}

function toMessages(req: RunRequest): Msg[] {
  const messages: Msg[] = req.turns.map((t) => ({ role: t.role, content: t.content }))
  const first = messages.findIndex((m) => m.role === 'user')
  if (first >= 0 && req.attachments.length) {
    messages[first] = { role: 'user', content: [...attachmentBlocks(req.attachments), { type: 'text', text: req.turns[first].content }] }
  }
  return messages
}

/** Blocks this long (~1k tokens, the smallest cacheable prefix) get their own cache breakpoint. */
const CACHE_BLOCK_CHARS = 4096
/** The API allows four breakpoints per request; the system prompt uses at most three. */
const MAX_SYSTEM_BREAKPOINTS = 3

export function systemBlocks(system: string[]): Anthropic.Beta.BetaTextBlockParam[] {
  // The API rejects empty text blocks (and cache_control on them); helpers without project context send one.
  const blocks = system.filter((text) => text.trim())
  // Cache the last block, and each large block before it (the project context), so a different skill after the
  // context still reuses the cached context.
  const marked = new Set(
    blocks
      .map((text, i) => (i === blocks.length - 1 || text.length >= CACHE_BLOCK_CHARS ? i : -1))
      .filter((i) => i >= 0)
      .slice(-MAX_SYSTEM_BREAKPOINTS),
  )
  return blocks.map((text, i) => (marked.has(i) ? { type: 'text', text, cache_control: { type: 'ephemeral' } } : { type: 'text', text }))
}

/**
 * 9router rebuilds Claude requests: it drops our cache breakpoints and caches the system prompt only as a whole.
 * So behind it the system prompt keeps just the stable part (base + project context), and what changes per feature
 * or per chat turn (client answers, decisions, skill instructions) leads the first user turn instead — same text,
 * and the large context stays cached across features and decision-log updates.
 */
export function moveChangingPartsToFirstTurn(system: string[], turns: Turn[]): { system: string[]; turns: Turn[] } {
  const { stable, rest } = splitStableSystem(system)
  const first = turns.findIndex((t) => t.role === 'user')
  if (!rest.length || first < 0) return { system, turns }
  const lead = rest.filter((text) => text.trim()).join('\n\n')
  return { system: stable, turns: turns.map((t, i) => (i === first ? { ...t, content: `${lead}\n\n---\n\n${t.content}` } : t)) }
}

export async function runAnthropic(original: RunRequest): Promise<RunResult> {
  const req = config.anthropic.proxied ? { ...original, ...moveChangingPartsToFirstTurn(original.system, original.turns) } : original
  const { model } = req
  const messages = toMessages(req)
  const tools = [...req.tools, ...(req.stopTool ? [req.stopTool] : [])]
  const outputConfig = {
    ...(req.effort ? { effort: req.effort } : {}),
    ...(req.jsonSchema ? { format: { type: 'json_schema' as const, schema: req.jsonSchema } } : {}),
  }

  let text = ''
  let chars = 0
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const stream = anthropic.beta.messages.stream({
      model: model.id,
      max_tokens: model.maxOutput ? Math.min(req.maxTokens, model.maxOutput) : req.maxTokens,
      ...FALLBACK,
      ...(model.adaptiveThinking ? { thinking: { type: 'adaptive' as const } } : {}),
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
      ...(tools.length
        ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema })) }
        : {}),
      system: systemBlocks(req.system),
      messages,
    })

    for await (const event of stream) {
      if (event.type !== 'content_block_delta') continue
      if (event.delta.type === 'text_delta') {
        text += event.delta.text
        req.onText?.(event.delta.text)
        chars += event.delta.text.length
      } else if (event.delta.type === 'input_json_delta') {
        chars += event.delta.partial_json.length
      } else continue
      req.onProgress?.(chars)
    }
    const final = await stream.finalMessage()
    const cached = final.usage.cache_read_input_tokens ?? 0
    logUsage(model.id, {
      input: final.usage.input_tokens + cached + (final.usage.cache_creation_input_tokens ?? 0),
      cached,
      output: final.usage.output_tokens,
    })
    const toolUses = final.content.filter((b) => b.type === 'tool_use')

    if (req.stopTool) {
      const stop = toolUses.find((b) => resolveToolName(b.name, [req.stopTool!]))
      if (stop) return { text, stopInput: stop.input as Record<string, unknown>, stopReason: 'tool_use' }
    }
    if (final.stop_reason !== 'tool_use' || !toolUses.length) return { text, stopInput: null, stopReason: final.stop_reason ?? 'end_turn' }

    messages.push({ role: 'assistant', content: final.content as Block[] })
    const results: Block[] = []
    for (const use of toolUses) {
      const def = resolveToolName(use.name, req.tools)
      req.onToolUse?.(def?.name ?? use.name, use.input)
      const output = def ? await req.runTool(def.name, use.input) : `Unknown tool "${use.name}"`
      results.push({ type: 'tool_result', tool_use_id: use.id, content: output })
    }
    messages.push({ role: 'user', content: results })
  }
  throw new TooManyToolRounds()
}

// Helpers shared by the project AI endpoints (handler.ts) and the skill/template assistant (assist.ts).
import type { Effort, ToolDef } from './llm/index.ts'
import { mcpToolDefs } from './mcp.ts'
import { getEffort, type ModelInfo } from './models.ts'
import { SKILL_HEADING, VOLATILE_HEADINGS } from './promptParts.ts'
import type { Stream } from './stream.ts'

export const BASE_SYSTEM = `You are the personal Solution Architect copilot of a presales Solution Architect at PT Teknologi Cekat Indonesia (Cekat AI) — an AI Agent builder and Omnichannel CRM (WhatsApp, Instagram, Facebook, Live Chat, marketplace).
You help turn client requirements into: Assessment Requirement, TOR, Timeline, SOW (Cekat internal format and Meta CIF format), Onboarding Forms, custom deliverables, and UML/flow diagrams in Mermaid.
Rules:
- Ground every statement in the provided requirements and knowledge. When information is missing, say so explicitly and mark it as needing client confirmation instead of inventing numbers, prices, vendors or dates.
- When a documentation tool is available, use it to check how Cekat features actually work before describing them.
- Write in the project's language (see PROJECT → Language) unless the SA explicitly asks for another one.
- Be concrete and professional, like an experienced presales SA.`

/** The saved effort, else the .env default for Claude models; other models get their provider's default. */
export async function resolveEffort(model: ModelInfo, fallback: Effort): Promise<Effort | undefined> {
  const saved = await getEffort()
  if (saved !== 'default') return saved
  return model.format === 'anthropic' ? fallback : undefined
}

/** MCP tools (e.g. Cekat docs) if the model can call tools. A failing MCP server never blocks the request. */
export async function toolsFor(model: ModelInfo): Promise<ToolDef[]> {
  if (!model.tools) return []
  return mcpToolDefs().catch((e) => {
    console.error('MCP tools unavailable:', e)
    return []
  })
}

export function toolEvents(out: Stream) {
  return (name: string, input: unknown) => out.send({ type: 'tool', name, input })
}

/**
 * The project context comes before the skill so its prompt-cache entry is shared by every skill and feature that
 * sends the same context (the skill varies per document type).
 */
export function systemPrompt(skillInstructions: string | undefined, contextText: string): string[] {
  return [BASE_SYSTEM, ...splitVolatileContext(contextText), ...(skillInstructions ? [`${SKILL_HEADING}\n${skillInstructions}`] : [])]
}

/**
 * Splits the context into its stable part and its often-changing tail, so each gets its own Claude cache
 * breakpoint: a new client answer or decision then leaves the stable part cached. Joined with a blank line
 * (as the OpenAI adapter does), the parts are the original text.
 */
export function splitVolatileContext(contextText: string): string[] {
  const starts = VOLATILE_HEADINGS.map((h) => contextText.indexOf(`\n\n${h}`)).filter((i) => i >= 0)
  if (!starts.length) return [contextText]
  const at = Math.min(...starts)
  return [contextText.slice(0, at), contextText.slice(at + 2)]
}

// Which parts of the system prompt are stable (cacheable) and which change between calls. Shared by the prompt
// builder (common.ts) and the Anthropic adapter, which moves the changing parts out of the system prompt behind
// proxies that cache only the system prompt as a whole (9router).

/** Headings of the context sections that change often; renderContextText renders them last. */
export const VOLATILE_HEADINGS = ['# CLIENT ANSWERS', '# OPEN QUESTIONS', '# SA DECISIONS']
export const SKILL_HEADING = '# SKILL INSTRUCTIONS'

/**
 * Splits system blocks into the stable lead (base prompt, stable project context) and the rest (client answers,
 * decisions, skill instructions), which differ per feature or after every context chat turn.
 */
export function splitStableSystem(system: string[]): { stable: string[]; rest: string[] } {
  const at = system.findIndex((block) => block.startsWith(SKILL_HEADING) || VOLATILE_HEADINGS.some((h) => block.startsWith(h)))
  return at < 0 ? { stable: system, rest: [] } : { stable: system.slice(0, at), rest: system.slice(at) }
}

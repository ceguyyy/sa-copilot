// Requirement context chat: the SA asks about the project, or injects a requirement / knowledge item. An injected
// message is saved verbatim as a source (so every AI feature uses it). Decisions the SA states are appended to a
// "Decision log" source that every AI call receives; the whole conversation is kept as a markdown transcript source
// that is NOT sent to the AI (it would grow with every message), so the cost stays flat.
import { z } from 'zod'
import { config } from '../config.ts'
import { query, queryOne } from '../db.ts'
import { HttpError, UUID_RE } from '../http.ts'
import { BASE_SYSTEM, toolEvents } from './common.ts'
import { DECISION_LOG_NAME, FEATURE_NEEDS, loadProjectContext, renderContextText } from './context.ts'

export { DECISION_LOG_NAME }
import type { Stream } from './stream.ts'
import { runStructured } from './structured.ts'

export type ContextMode = 'ask' | 'requirement' | 'knowledge'
export interface ContextMessage {
  id: string
  project_id: string
  role: 'user' | 'assistant'
  mode: ContextMode
  content: string
  source_id: string | null
  created_at: string
}

/** Recent messages the model sees; older ones live in the transcript and the decision log. */
const HISTORY = 20
const MAX_MESSAGE_CHARS = 20_000
export const TRANSCRIPT_NAME = 'Requirement context chat (transcript)'

const input = z.object({
  projectId: z.string().regex(UUID_RE),
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  mode: z.enum(['ask', 'requirement', 'knowledge']).default('ask'),
})

const schema = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'Your answer to the SA, in the project language, concise markdown.' },
    decisions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Decisions or confirmations the SA states in THIS message only, each short and self-contained. Empty when there are none.',
    },
  },
  required: ['reply', 'decisions'],
  additionalProperties: false,
}

const MODE_TASK: Record<ContextMode, string> = {
  ask: 'Answer the SA using the project context. Be concise and concrete. Say which requirement, document or decision your answer rests on; when the context does not say, answer "[TBD: …]" instead of guessing.',
  requirement:
    'The SA just added the message as a CLIENT REQUIREMENT (saved verbatim as a source). Acknowledge it in one line, point out conflicts or overlaps with existing requirements and decisions, and ask at most two clarifying questions only if something important is missing.',
  knowledge:
    'The SA just added the message as PROJECT KNOWLEDGE (saved verbatim as a source). Acknowledge it in one line, say what it changes for the deliverables, and flag conflicts with existing requirements or decisions.',
}

const firstLine = (text: string) =>
  text
    .split('\n')
    .find((l) => l.trim())
    ?.trim()
    .slice(0, 80) ?? 'Note'
const today = () => new Date().toISOString().slice(0, 10)

/** The markdown transcript of a project's context chat. */
export function transcriptMarkdown(projectName: string, messages: Pick<ContextMessage, 'role' | 'mode' | 'content' | 'created_at'>[]): string {
  const label = (m: Pick<ContextMessage, 'role' | 'mode'>) => (m.role === 'assistant' ? 'AI' : m.mode === 'ask' ? 'SA' : `SA — added as ${m.mode}`)
  const turns = messages.map((m) => `## ${new Date(m.created_at).toISOString().slice(0, 16).replace('T', ' ')} · ${label(m)}\n\n${m.content.trim()}`)
  return [`# Requirement context chat — ${projectName}`, ...turns].join('\n\n')
}

/** The decision log with these decisions appended under today's date. */
export function appendDecisions(log: string | null, decisions: string[]): string {
  const head =
    log?.trim() ||
    '# Decision log\n\nDecisions the SA made in the requirement context chat. Treat them as confirmed project decisions; a later entry overrides an earlier one on the same topic.'
  return `${head}\n${decisions.map((d) => `- ${today()}: ${d.trim()}`).join('\n')}`
}

async function upsertTextSource(projectId: string, name: string, text: string, enabled: boolean): Promise<void> {
  const existing = await queryOne<{ id: string }>('select id from sources where project_id = $1 and name = $2 and deleted_at is null', [projectId, name])
  if (existing) {
    await query('update sources set extracted_text = $2, size_bytes = $3 where id = $1', [existing.id, text, Buffer.byteLength(text)])
    return
  }
  await query(
    `insert into sources (project_id, kind, name, extracted_text, mime_type, size_bytes, enabled) values ($1, 'knowledge', $2, $3, 'text/markdown', $4, $5)`,
    [projectId, name, text, Buffer.byteLength(text), enabled],
  )
}

export async function listContextMessages(projectId: string): Promise<ContextMessage[]> {
  return query<ContextMessage>('select * from context_messages where project_id = $1 order by created_at', [projectId])
}

/** Saves the transcript after a turn: kept for the SA, disabled so it never reaches the AI. */
async function saveTranscript(projectId: string, projectName: string): Promise<void> {
  await upsertTextSource(projectId, TRANSCRIPT_NAME, transcriptMarkdown(projectName, await listContextMessages(projectId)), false)
}

export async function runContextChat(body: unknown, out: Stream): Promise<void> {
  const req = input.parse(body)
  const project = await queryOne<{ name: string }>('select name from projects where id = $1 and deleted_at is null', [req.projectId])
  if (!project) throw new HttpError(404, 'Project not found')

  // An injected item is a real source before the model runs, so the reply already sees it in the context.
  let sourceId: string | null = null
  if (req.mode !== 'ask') {
    const row = await queryOne<{ id: string }>(
      `insert into sources (project_id, kind, name, extracted_text, mime_type, size_bytes) values ($1, $2, $3, $4, 'text/markdown', $5) returning id`,
      [req.projectId, req.mode, `Context chat — ${firstLine(req.message)} (${today()})`.slice(0, 300), req.message, Buffer.byteLength(req.message)],
    )
    sourceId = row!.id
  }
  const history = (
    await query<ContextMessage>('select * from context_messages where project_id = $1 order by created_at desc limit $2', [req.projectId, HISTORY])
  ).reverse()
  await query('insert into context_messages (project_id, role, mode, content, source_id) values ($1, $2, $3, $4, $5)', [
    req.projectId,
    'user',
    req.mode,
    req.message,
    sourceId,
  ])

  const ctx = await loadProjectContext(req.projectId)
  const conversation = history.map((m) => `${m.role === 'assistant' ? 'AI' : 'SA'}: ${m.content}`).join('\n\n')
  const task = [
    'You are the SA’s requirement context partner for this project.',
    MODE_TASK[req.mode],
    'Never invent client facts (prices, SLAs, API fields, headcount).',
    conversation && `# CONVERSATION SO FAR (most recent ${history.length} messages)\n${conversation}`,
    `# SA MESSAGE (${req.mode === 'ask' ? 'question' : `added as ${req.mode}`})\n${req.message}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const { data } = await runStructured({
    system: [BASE_SYSTEM, renderContextText(ctx, FEATURE_NEEDS.contextChat)],
    task,
    schema,
    resultName: 'reply',
    effortFallback: config.anthropic.chatEffort,
    maxTokens: 8000,
    onProgress: (chars) => out.send({ type: 'progress', chars }),
    onToolUse: toolEvents(out),
  })
  const reply = String(data.reply ?? '').trim() || '(no reply)'
  const decisions = (Array.isArray(data.decisions) ? data.decisions : []).map(String).filter((d) => d.trim())

  await query('insert into context_messages (project_id, role, mode, content) values ($1, $2, $3, $4)', [req.projectId, 'assistant', req.mode, reply])
  if (decisions.length) {
    const log = await queryOne<{ extracted_text: string | null }>(
      'select extracted_text from sources where project_id = $1 and name = $2 and deleted_at is null',
      [req.projectId, DECISION_LOG_NAME],
    )
    await upsertTextSource(req.projectId, DECISION_LOG_NAME, appendDecisions(log?.extracted_text ?? null, decisions), true)
  }
  await saveTranscript(req.projectId, project.name)
  out.send({ type: 'result', data: { messages: await listContextMessages(req.projectId), decisions, sourceId } })
}

/** Clears the conversation; the decision log and the injected sources stay. */
export async function clearContextChat(projectId: string): Promise<void> {
  await query('delete from context_messages where project_id = $1', [projectId])
  await query('update sources set deleted_at = now() where project_id = $1 and name = $2 and deleted_at is null', [projectId, TRANSCRIPT_NAME])
}

import { DOC_LABELS, type DocType, type TimelineContent } from '../../shared/schemas.ts'
import { renderN8nCatalog, type N8nNodeSkillInput } from '../../shared/n8nNodes.ts'
import { CEKAT_CRM_SELECT_RULE } from '../../shared/pocCrm.ts'
import { N8N_WORKFLOW_RULES } from '../../shared/pocN8n.ts'
import { computeSchedule } from '../../shared/timeline.ts'
import { query, queryOne } from '../db.ts'
import { HttpError } from '../http.ts'
import { readUpload } from '../storage.ts'
import type { Attachment } from './llm/types.ts'

const MAX_ATTACHMENTS = 10
const SCANNED_PDF_TEXT_THRESHOLD = 200

interface SourceRow {
  id: string
  project_id: string | null
  kind: 'requirement' | 'knowledge'
  name: string
  mime_type: string | null
  storage_path: string | null
  extracted_text: string | null
}

interface DocSnapshot {
  project_id?: string
  id: string
  type: DocType
  title: string
  version: number
  content: unknown
}

export interface ProjectContext {
  project: Record<string, unknown>
  sources: SourceRow[]
  docs: DocSnapshot[]
  /** Documents from other projects that were flagged "use as knowledge". */
  knowledgeDocs: (DocSnapshot & { project_name: string })[]
  /** Open and answered client questions (dropped ones are left out). */
  questions: { question: string; status: 'open' | 'answered'; answer: string }[]
  /** Global Cekat n8n node catalog (Knowledge → Cekat n8n nodes). */
  n8nNodes: N8nNodeSkillInput[]
}

// Latest version of each document, joined laterally so one query covers all documents.
const LATEST_DOCS = `
  select d.id, d.project_id, d.type, d.title, v.version_no as version, v.content, p.name as project_name
  from documents d
  join projects p on p.id = d.project_id
  join lateral (
    select version_no, content from document_versions
    where document_id = d.id order by version_no desc limit 1
  ) v on true`

export async function loadProjectContext(projectId: string): Promise<ProjectContext> {
  const project = await queryOne('select * from projects where id = $1 and deleted_at is null', [projectId])
  if (!project) throw new HttpError(404, 'Project not found')

  const [sources, docs, knowledgeDocs, questions, n8nNodes] = await Promise.all([
    query<SourceRow>(
      `select id, project_id, kind, name, mime_type, storage_path, extracted_text
       from sources where (project_id = $1 or project_id is null) and enabled and deleted_at is null order by created_at`,
      [projectId],
    ),
    query<DocSnapshot>(`${LATEST_DOCS} where d.project_id = $1 order by d.created_at`, [projectId]),
    query<ProjectContext['knowledgeDocs'][number]>(
      `${LATEST_DOCS} where p.deleted_at is null and p.archived_at is null and d.is_knowledge and d.project_id <> $1 order by d.updated_at desc`,
      [projectId],
    ),
    query<ProjectContext['questions'][number]>(
      `select question, status, answer from open_questions where project_id = $1 and status <> 'dropped' order by created_at`,
      [projectId],
    ),
    query<N8nNodeSkillInput>('select name, node_type, kind, description, example from n8n_node_skills order by kind desc, node_type, name'),
  ])
  return { project, sources, docs, knowledgeDocs, questions, n8nNodes }
}

/** Global knowledge only (no project): used by the skill assistant. */
export async function loadGlobalKnowledgeText(): Promise<string> {
  const [sources, docs] = await Promise.all([
    query<SourceRow>(`select * from sources where project_id is null and enabled and deleted_at is null order by created_at`),
    query<ProjectContext['knowledgeDocs'][number]>(
      `${LATEST_DOCS} where p.deleted_at is null and p.archived_at is null and d.is_knowledge order by d.updated_at desc`,
    ),
  ])
  const parts = ['# GLOBAL KNOWLEDGE (Cekat products, pricing, standard practice)']
  for (const s of sources) if (s.extracted_text?.trim()) parts.push(sourceBlock(s))
  for (const d of docs) parts.push(knowledgeDocBlock(d))
  return parts.join('\n\n')
}

const sourceBlock = (s: SourceRow) => `<source id="${s.id}" name="${s.name}">\n${compactText(s.extracted_text ?? '')}\n</source>`

const knowledgeDocBlock = (d: ProjectContext['knowledgeDocs'][number]) =>
  `<reference_document id="${d.id}" version="${d.version}" from_project="${d.project_name}" type="${d.type}" title="${d.title}">\n${JSON.stringify(d.content)}\n</reference_document>`

/**
 * What a feature needs from the project context. Sending everything to every call cost ~150k tokens on a large
 * project; each feature now gets the parts it uses. Documents left out are still listed by title and version, so
 * the model knows they exist.
 */
export interface ContextNeeds {
  /** Project documents sent in full: every one, or these types plus these ids. */
  docs: 'all' | { types: readonly DocType[]; ids?: readonly string[] }
  /** Documents from other projects flagged "use as knowledge": all, only one type (style references), a title list, or none. */
  knowledgeDocs: 'all' | 'index' | 'none' | { type: DocType }
  /** The Cekat n8n node catalog and the CRM / n8n workflow rules (POC and workflow features). */
  n8n: boolean
}

export const FULL_CONTEXT: ContextNeeds = { docs: 'all', knowledgeDocs: 'all', n8n: true }

/** Same-type reference documents from other projects sent with a draft: the most recent few are enough for style. */
const MAX_STYLE_REFERENCES = 3

const ALL_DOCS: readonly DocType[] = ['assessment', 'tor', 'timeline', 'sow_cekat', 'sow_cif', 'onboarding', 'user_journey', 'deck', 'custom']

/** The documents each deliverable is drafted from (its own current version is added when revising). */
export const DOC_UPSTREAM: Record<DocType, readonly DocType[]> = {
  assessment: [],
  tor: ['assessment'],
  timeline: ['assessment', 'tor'],
  sow_cekat: ['assessment', 'tor', 'timeline', 'user_journey'],
  sow_cif: ['assessment', 'tor', 'timeline', 'sow_cekat', 'user_journey'],
  onboarding: ['assessment', 'tor', 'sow_cekat'],
  user_journey: ['assessment', 'tor'],
  deck: ['assessment', 'tor', 'timeline', 'sow_cekat', 'user_journey'],
  diagram: ['assessment', 'tor', 'user_journey'],
  custom: ALL_DOCS,
}

/** Drafting or revising one deliverable: its upstream documents, itself, and same-type references for style. */
export function needsForDocument(type: DocType, existingId?: string): ContextNeeds {
  return { docs: { types: DOC_UPSTREAM[type], ids: existingId ? [existingId] : [] }, knowledgeDocs: { type }, n8n: false }
}

/** The other features' needs. Diagrams are left out of document lists unless a feature checks them. */
export const FEATURE_NEEDS = {
  /** Free chat with the SA assistant: everything about this project; other projects' references by title. */
  chat: { docs: 'all', knowledgeDocs: 'index', n8n: true },
  /** Requirement context chat: like chat, without the n8n catalog. */
  contextChat: { docs: 'all', knowledgeDocs: 'index', n8n: false },
  /** Cross-checks every document against the others. */
  consistency: { docs: 'all', knowledgeDocs: 'none', n8n: false },
  /** Finds what still needs client confirmation in the deliverables. */
  questions: { docs: { types: ALL_DOCS }, knowledgeDocs: 'none', n8n: false },
  /** Meeting notes → requirements: compared with the requirement-level documents. */
  meeting: { docs: { types: ['assessment', 'tor'] }, knowledgeDocs: 'none', n8n: false },
  demoScenarios: { docs: { types: ['assessment', 'tor', 'user_journey'] }, knowledgeDocs: 'none', n8n: false },
  /** POC drafting and revision: the scope documents plus the n8n catalog and CRM rules. */
  poc: { docs: { types: ['assessment', 'tor', 'user_journey', 'deck'] }, knowledgeDocs: 'none', n8n: true },
  pocQa: { docs: { types: ['tor', 'user_journey'] }, knowledgeDocs: 'none', n8n: false },
} satisfies Record<string, ContextNeeds>

/**
 * Fewer tokens without losing content: JSON (API collections, exports) is minified, other text loses trailing
 * spaces, runs of blank lines and long space runs inside lines.
 */
export function compactText(text: string): string {
  const trimmed = text.trim()
  if (/^[[{]/.test(trimmed)) {
    try {
      return JSON.stringify(JSON.parse(trimmed))
    } catch {
      // Not JSON after all: compact it as text.
    }
  }
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/(\S)[ \t]{2,}/g, '$1 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The Timeline's computed totals, so every document quotes the same mandays. */
function timelineTotals(content: unknown): string {
  const c = content as Partial<TimelineContent>
  const s = computeSchedule(Array.isArray(c.rows) ? c.rows : [], c.start_date || undefined)
  return `Timeline totals: ${s.totalMandays} total mandays (every row, parallel ones included), ${s.itDeliveryMandays} IT delivery mandays (AI Setting + Integration & APIs), duration ${s.durationDays} working days (${s.totalWeeks} weeks)${s.endDate ? `, go-live ${s.endDate}` : ''}.`
}

/** The context chat's decision log source; rendered last because it changes after every chat turn. */
export const DECISION_LOG_NAME = 'Decision log (requirement context chat)'

/**
 * Sections run from the most stable to the most volatile, so providers with prefix caching (Claude cache_control,
 * DeepSeek automatic context cache) reuse the longest possible prefix: shared global knowledge first, then this
 * project's sources and documents, then client answers and the decision log, which change most often.
 */
export function renderContextText(ctx: ProjectContext, needs: ContextNeeds = FULL_CONTEXT): string {
  const p = ctx.project
  const parts: string[] = []
  const section = (title: string, rows: SourceRow[]) => {
    const withText = rows.filter((s) => s.extracted_text?.trim())
    if (!withText.length) return
    parts.push(`# ${title}`)
    for (const s of withText) parts.push(sourceBlock(s))
  }
  const isDecisionLog = (s: SourceRow) => s.project_id && s.name === DECISION_LOG_NAME

  section(
    'GLOBAL KNOWLEDGE (Cekat products, pricing, standard practice)',
    ctx.sources.filter((s) => !s.project_id),
  )
  if (needs.n8n) {
    const n8nCatalog = renderN8nCatalog(ctx.n8nNodes)
    if (n8nCatalog) parts.push(n8nCatalog)
    parts.push(CEKAT_CRM_SELECT_RULE, N8N_WORKFLOW_RULES)
  }

  parts.push(
    '# PROJECT',
    `Name: ${p.name}\nClient: ${p.client_name}\nLanguage: ${p.language ?? 'Bahasa Indonesia'} — write every document and reply in this language\nIndustry: ${p.industry ?? '-'}\nPackage: ${p.package ?? '-'}\nStatus: ${p.status}\nDescription: ${p.description ?? '-'}`,
  )
  section(
    'CLIENT REQUIREMENTS',
    ctx.sources.filter((s) => s.kind === 'requirement' && s.project_id),
  )
  section(
    'PROJECT KNOWLEDGE',
    ctx.sources.filter((s) => s.kind === 'knowledge' && s.project_id && !isDecisionLog(s)),
  )

  renderKnowledgeDocs(parts, ctx.knowledgeDocs, needs.knowledgeDocs)
  renderProjectDocs(parts, ctx.docs, needs.docs)

  const answered = ctx.questions.filter((q) => q.status === 'answered')
  if (answered.length) {
    parts.push('# CLIENT ANSWERS (confirmed by the client — these override assumptions)')
    parts.push(answered.map((q) => `Q: ${q.question}\nA: ${q.answer || '(answered, no text)'}`).join('\n\n'))
  }
  const open = ctx.questions.filter((q) => q.status === 'open')
  if (open.length) {
    parts.push('# OPEN QUESTIONS (not confirmed yet — mark anything depending on them as needing confirmation)')
    parts.push(open.map((q) => `- ${q.question}`).join('\n'))
  }
  section("SA DECISIONS (from the requirement context chat — follow these unless the client's answers say otherwise)", ctx.sources.filter(isDecisionLog))
  return parts.join('\n\n')
}

function renderKnowledgeDocs(parts: string[], docs: ProjectContext['knowledgeDocs'], need: ContextNeeds['knowledgeDocs']) {
  if (need === 'none' || !docs.length) return
  if (need === 'index') {
    parts.push('# REFERENCE DOCUMENTS FROM OTHER PROJECTS (titles only; ask the SA if one is needed)')
    parts.push(docs.map((d) => `- ${DOC_LABELS[d.type]} "${d.title}" (${d.project_name})`).join('\n'))
    return
  }
  const chosen = need === 'all' ? docs : docs.filter((d) => d.type === need.type).slice(0, MAX_STYLE_REFERENCES)
  if (!chosen.length) return
  parts.push('# REFERENCE DOCUMENTS FROM OTHER PROJECTS (flagged as knowledge — reuse their structure and standard wording, never their client-specific facts)')
  for (const d of chosen) parts.push(knowledgeDocBlock(d))
}

function renderProjectDocs(parts: string[], docs: DocSnapshot[], need: ContextNeeds['docs']) {
  if (!docs.length) return
  const full = need === 'all' ? docs : docs.filter((d) => need.types.includes(d.type) || need.ids?.includes(d.id))
  const listed = docs.filter((d) => !full.includes(d))
  if (full.length) {
    parts.push('# CURRENT PROJECT DOCUMENTS (latest versions, JSON)')
    for (const d of full) {
      parts.push(
        `<document id="${d.id}" type="${d.type}" label="${DOC_LABELS[d.type]}" title="${d.title}" version="${d.version}">\n${JSON.stringify(d.content)}${d.type === 'timeline' ? `\n${timelineTotals(d.content)}` : ''}\n</document>`,
      )
    }
  }
  if (listed.length) {
    parts.push('# OTHER PROJECT DOCUMENTS (exist, not included in this request)')
    parts.push(listed.map((d) => `- ${DOC_LABELS[d.type]} "${d.title}" v${d.version}`).join('\n'))
  }
}

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

/** Images and scanned PDFs are sent natively so the model can read them — only if it supports that input. */
export async function loadAttachments(ctx: ProjectContext, caps: { vision: boolean; pdf: boolean }): Promise<Attachment[]> {
  const candidates = ctx.sources
    .filter((s) => s.storage_path && s.mime_type)
    .filter(
      (s) =>
        (caps.vision && IMAGE_TYPES.includes(s.mime_type!)) ||
        (caps.pdf && s.mime_type === 'application/pdf' && (s.extracted_text?.length ?? 0) < SCANNED_PDF_TEXT_THRESHOLD),
    )
    .slice(0, MAX_ATTACHMENTS)

  const attachments: Attachment[] = []
  for (const s of candidates) {
    try {
      const data = (await readUpload(s.storage_path!)).toString('base64')
      attachments.push({ kind: s.mime_type === 'application/pdf' ? 'pdf' : 'image', mediaType: s.mime_type!, data, name: s.name })
    } catch (e) {
      console.error(`attachment read failed for ${s.name}:`, e instanceof Error ? e.message : e)
    }
  }
  return attachments
}

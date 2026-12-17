// Outline a new SOW, then draft only the sections selected by the SA. Each section
// sees the full dependency context and the latest working SOW so facts stay aligned.
import { z } from 'zod'
import { DOC_LABELS, type DocType, type SowContent } from '../../shared/schemas.ts'
import { attachmentIds, requestFiles } from '../attachments.ts'
import { config } from '../config.ts'
import { queryOne } from '../db.ts'
import { contextEvidence } from '../evidence.ts'
import { HttpError, UUID_RE } from '../http.ts'
import { exportDocumentFiles } from '../exports.ts'
import { callMcpTool } from './mcp.ts'
import { resolveEffort, systemPrompt, toolEvents, toolsFor } from './common.ts'
import { loadAttachments, loadProjectContext, needsForDocument, renderContextText } from './context.ts'
import { SUBMIT_TOOL, parseJsonObject } from './extract.ts'
import { cutOffMessage, runModel, type ToolDef } from './llm/index.ts'
import { activeModel } from './models.ts'
import type { Stream } from './stream.ts'

const inputBase = z.object({
  projectId: z.string().regex(UUID_RE),
  docType: z.enum(['sow_cekat', 'sow_cif']),
  skillId: z.string().regex(UUID_RE).optional(),
  instruction: z.string().max(8000).optional(),
  attachmentIds: z.array(z.string().regex(UUID_RE)).max(30).optional(),
})

const outlineSchema = {
  type: 'object',
  properties: {
    meta: {
      type: 'array',
      items: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string' } }, required: ['key', 'value'], additionalProperties: false },
    },
    sections: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false } },
  },
  required: ['meta', 'sections'],
  additionalProperties: false,
}
const sectionSchema = {
  type: 'object',
  properties: { markdown: { type: 'string', description: 'Complete Markdown body for this section only.' } },
  required: ['markdown'],
  additionalProperties: false,
}

const SOW_RULES = `SOW rules:
- Use the latest Timeline for every duration, milestone, date, and manday. If no Timeline exists, mark these as TBD.
- Ground scope in the Assessment, TOR, requirements, answered client questions, and current SOW. Do not invent commitments, prices, package entitlements, or facts.
- Keep terminology and confirmed assumptions aligned with the rest of the SOW. Clearly mark unresolved facts as assumptions or needing confirmation.
- For SOW Cekat, the customer chooses the service package: omit package metadata and package-selection sections. Do not infer package tiers, quotas, pricing, entitlements, or package-based SLAs. Support terms must follow confirmed agreements/PKS.
- Preserve the project's language and the selected skill's guidance.`

async function loadSowSkill(skillId: string | undefined, docType: DocType) {
  if (skillId) {
    const row = await queryOne<{ instructions: string }>('select instructions from skills where output_type=$1 and id=$2', [docType, skillId])
    if (!row) throw new HttpError(400, 'The selected SOW skill was not found.')
    return { id: skillId, instructions: row.instructions }
  }
  return (
    (await queryOne<{ id: string; instructions: string }>(
      'select id, instructions from skills where output_type=$1 order by is_default desc, updated_at desc limit 1',
      [docType],
    )) ?? { id: null, instructions: '' }
  )
}

function cleanMeta(raw: unknown): SowContent['meta'] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 40).flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    return typeof row.key === 'string' && typeof row.value === 'string' ? [{ key: row.key.slice(0, 200), value: row.value.slice(0, 4000) }] : []
  })
}

function cleanSections(raw: unknown): SowContent['sections'] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 50).flatMap((item) => {
    const title = typeof item === 'string' ? item : item && typeof item === 'object' ? (item as { title?: unknown }).title : undefined
    if (typeof title !== 'string' || !title.trim()) return []
    const markdown =
      item && typeof item === 'object' && typeof (item as { markdown?: unknown }).markdown === 'string' ? (item as { markdown: string }).markdown : ''
    return [{ title: title.trim().slice(0, 300), markdown }]
  })
}

async function modelContext(projectId: string, docType: DocType, documentId?: string) {
  const ctx = await loadProjectContext(projectId)
  const existing = documentId ? ctx.docs.find((doc) => doc.id === documentId) : undefined
  if (documentId && (!existing || existing.type !== docType)) throw new HttpError(404, 'SOW not found in this project')
  const context = renderContextText(ctx, needsForDocument(docType, documentId))
  return { ctx, context, existing }
}

function sowInstructions(skill: string, instruction: string) {
  return [SOW_RULES, skill && `# SOW SKILL\n${skill}`, instruction && `# INSTRUCTION FROM THE SA\n${instruction}`].filter(Boolean).join('\n\n')
}

async function outlineCall(input: z.infer<typeof inputBase>, out: Stream) {
  const model = await activeModel()
  if (config.anthropic.proxied && !model.tools)
    throw new HttpError(400, `${model.id} cannot return structured SOW outlines — pick a model that supports tools.`)
  const [skill, projectContext, tools, effort, files] = await Promise.all([
    loadSowSkill(input.skillId, input.docType),
    modelContext(input.projectId, input.docType),
    toolsFor(model),
    resolveEffort(model, config.anthropic.generateEffort),
    requestFiles(attachmentIds.parse(input.attachmentIds), model.vision),
  ])
  const structured = !config.anthropic.proxied
  const stopTool: ToolDef = { name: SUBMIT_TOOL, description: `Submit the ${DOC_LABELS[input.docType]} outline.`, inputSchema: outlineSchema }
  const prompt = `Create a complete SOW outline for this project. Return useful metadata and an ordered list of section headings only; do not draft section bodies. Follow the SOW skill and template conventions. ${input.docType === 'sow_cekat' ? 'Do not include package selection or package entitlement sections.' : ''}${input.instruction?.trim() ? `\n\nSA instruction: ${input.instruction.trim()}` : ''}`
  const result = await runModel({
    model,
    system: systemPrompt(sowInstructions(skill.instructions, input.instruction ?? ''), projectContext.context),
    turns: [{ role: 'user', content: structured ? prompt : `${prompt}\nReturn the outline ONLY by calling ${SUBMIT_TOOL} once.` }],
    attachments: [...(await loadAttachments(projectContext.ctx, model)), ...files.images],
    tools,
    runTool: callMcpTool,
    ...(structured ? { jsonSchema: outlineSchema } : { stopTool }),
    effort,
    maxTokens: 12000,
    onProgress: (chars) => out.send({ type: 'progress', chars }),
    onToolUse: toolEvents(out),
  })
  if (result.stopReason === 'max_tokens') throw new HttpError(502, cutOffMessage('The SOW outline', 12000, model.maxOutput))
  const data = result.stopInput ?? parseJsonObject(result.text)
  const sections = cleanSections(data?.sections)
  if (!sections.length) throw new HttpError(502, 'The model returned an empty SOW outline. Try again or pick another model.')
  out.send({ type: 'sow-outline', meta: cleanMeta(data?.meta), sections })
  out.send({ type: 'done' })
}

export async function createSowOutline(body: unknown, out: Stream) {
  const input = inputBase.parse(body)
  await outlineCall(input, out)
}

const generateInput = inputBase.extend({
  documentId: z.string().regex(UUID_RE).optional(),
  selected: z.array(z.number().int().min(0).max(49)).min(1).max(50),
  outline: z.object({ meta: z.unknown().optional(), sections: z.array(z.unknown()).max(50) }).optional(),
})

export async function generateSowSections(body: unknown, out: Stream) {
  const input = generateInput.parse(body)
  const model = await activeModel()
  if (config.anthropic.proxied && !model.tools)
    throw new HttpError(400, `${model.id} cannot return structured SOW sections — pick a model that supports tools.`)
  const skill = await loadSowSkill(input.skillId, input.docType)
  const { ctx, context, existing } = await modelContext(input.projectId, input.docType, input.documentId)
  let working: SowContent = input.documentId
    ? structuredClone((existing!.content ?? { meta: [], sections: [] }) as SowContent)
    : { meta: cleanMeta(input.outline?.meta), sections: cleanSections(input.outline?.sections) }
  if (!working.sections.length) throw new HttpError(400, 'The SOW has no sections to generate.')
  if (input.selected.some((index) => index >= working.sections.length))
    throw new HttpError(400, 'A selected SOW section no longer exists. Reload the document and try again.')
  const unique = [...new Set(input.selected)].sort((a, b) => a - b)
  const files = await requestFiles(attachmentIds.parse(input.attachmentIds), model.vision)
  const attachments = [...(await loadAttachments(ctx, model)), ...files.images]
  const [tools, effort] = await Promise.all([toolsFor(model), resolveEffort(model, config.anthropic.generateEffort)])
  const structured = !config.anthropic.proxied
  const stopTool: ToolDef = { name: SUBMIT_TOOL, description: 'Submit the complete Markdown content for the selected SOW section.', inputSchema: sectionSchema }
  const system = systemPrompt(sowInstructions(skill.instructions, input.instruction ?? ''), context)

  for (let position = 0; position < unique.length; position++) {
    const index = unique[position]
    const target = working.sections[index]
    out.send({ type: 'status', text: `Menulis section ${position + 1}/${unique.length}: ${target.title}` })
    const prompt = `Write the complete body of the selected SOW section only.\n\nSECTION ${index + 1}: ${target.title}\nCurrent body (replace it completely):\n${target.markdown || '(empty)'}\n\nCURRENT WORKING SOW — including confirmed metadata and all sections; preserve consistency with it:\n${JSON.stringify(working)}\n\nUse full project context for requirements, Assessment, TOR, Timeline and client answers. Do not repeat other sections except for concise cross-references. Cite material claims using the source/document identifiers available in project context where the document format permits. Keep all section content in the project's language. ${input.instruction?.trim() ? `\n\nSA instruction: ${input.instruction.trim()}` : ''}\n\n${structured ? '' : `Return the Markdown string ONLY by calling ${SUBMIT_TOOL} once.`}`
    const result = await runModel({
      model,
      system,
      turns: [{ role: 'user', content: prompt }],
      attachments,
      tools,
      runTool: callMcpTool,
      ...(structured ? { jsonSchema: sectionSchema } : { stopTool }),
      effort,
      maxTokens: 24000,
      onProgress: (chars) => out.send({ type: 'progress', chars, done: position, total: unique.length }),
      onToolUse: toolEvents(out),
    })
    if (result.stopReason === 'max_tokens') throw new HttpError(502, cutOffMessage(`SOW section “${target.title}”`, 24000, model.maxOutput))
    const data = result.stopInput ?? parseJsonObject(result.text)
    if (typeof data?.markdown !== 'string') throw new HttpError(502, `The model did not return section “${target.title}”. No partial SOW version was saved.`)
    working.sections[index] = { ...target, markdown: data.markdown }
    out.send({ type: 'progress', chars: data.markdown.length, done: position + 1, total: unique.length })
  }

  const evidenceRefs = await contextEvidence(ctx)
  const documentId =
    input.documentId ??
    (await queryOne<{ id: string }>('insert into documents (project_id, type, title) values ($1,$2,$3) returning id', [
      input.projectId,
      input.docType,
      DOC_LABELS[input.docType],
    ]))!.id
  const note = `AI SOW sections (${unique
    .map((i) => working.sections[i].title)
    .join(', ')
    .slice(0, 160)}) · ${model.id}`
  const version = await queryOne<{ id: string; version_no: number }>(
    `insert into document_versions (document_id, content, origin, skill_id, note, context_refs) values ($1,$2,'ai',$3,$4,$5) returning id,version_no`,
    [documentId, working, skill.id, note, JSON.stringify(evidenceRefs)],
  )
  exportDocumentFiles(documentId).catch((e) => console.error('Auto-export failed:', e))
  out.send({ type: 'done', documentId, versionId: version!.id, versionNo: version!.version_no })
}

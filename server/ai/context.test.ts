import { describe, expect, it, vi } from 'vitest'
import type { ProjectContext } from './context.ts'

const emptyContext = (): ProjectContext => ({
  project: { name: 'Procurement', client_name: 'Acme', status: 'active' },
  sources: [],
  docs: [],
  knowledgeDocs: [],
  questions: [],
  n8nNodes: [],
})

describe('renderContextText', () => {
  it('always tells the AI that Cekat CRM select/dropdown values are option numbers in n8n', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
    const { renderContextText } = await import('./context.ts')
    const text = renderContextText(emptyContext())
    expect(text).toContain('CEKAT CRM VIA N8N — SELECT/DROPDOWN VALUES')
    expect(text).toContain('0 for Invoice, 1 for PO, 2 for Delivery')
    expect(text).toContain('N8N WORKFLOW RULES')
    vi.unstubAllEnvs()
  })

  it('orders sections from stable to volatile so prompt caching reuses the longest prefix', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
    const { renderContextText, DECISION_LOG_NAME } = await import('./context.ts')
    const src = (id: string, project_id: string | null, kind: string, name: string) => ({
      id,
      project_id,
      kind,
      name,
      mime_type: 'text/markdown',
      storage_path: null,
      extracted_text: `${name} text`,
    })
    const ctx = {
      ...emptyContext(),
      sources: [src('s1', 'p1', 'knowledge', DECISION_LOG_NAME), src('s2', 'p1', 'requirement', 'brief.md'), src('s3', null, 'knowledge', 'pricing.md')],
      questions: [{ question: 'Pakai SIMRS?', status: 'answered', answer: 'Ya' }],
    } as ProjectContext
    const text = renderContextText(ctx)
    const at = (needle: string) => text.indexOf(needle)
    expect(at('# GLOBAL KNOWLEDGE')).toBeLessThan(at('# PROJECT'))
    expect(at('# PROJECT')).toBeLessThan(at('# CLIENT REQUIREMENTS'))
    expect(at('# CLIENT REQUIREMENTS')).toBeLessThan(at('# CLIENT ANSWERS'))
    expect(at('# CLIENT ANSWERS')).toBeLessThan(at('# SA DECISIONS'))
    // The decision log is the last section and only appears there.
    expect(text.lastIndexOf('\n# ')).toBe(at('# SA DECISIONS') - 1)
    expect(text.indexOf(`${DECISION_LOG_NAME} text`)).toBeGreaterThan(at('# SA DECISIONS'))
    expect(text).not.toContain('# PROJECT KNOWLEDGE')
    vi.unstubAllEnvs()
  })

  it('states the computed timeline mandays so every document uses the same numbers', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
    const { renderContextText } = await import('./context.ts')
    const rows = [
      { no: '1', activity: 'Kickoff', module: '', function: '', pic: '', days: 1, parallel: false },
      { no: '2', activity: 'AI Setting', module: '', function: '', pic: '', days: 3, parallel: false },
      { no: '', activity: '', module: '', function: '', pic: '', days: 2, parallel: true },
    ]
    const ctx = {
      ...emptyContext(),
      docs: [{ id: 'd1', type: 'timeline' as const, title: 'Timeline', version: 1, content: { title: 'Timeline', start_date: '', rows, notes: [] } }],
    }
    expect(renderContextText(ctx)).toContain(
      'Timeline totals: 6 total mandays (every row, parallel ones included), 5 IT delivery mandays (AI Setting + Integration & APIs), duration 4 working days (1 weeks)',
    )
    vi.unstubAllEnvs()
  })
})

describe('context needs', () => {
  const doc = (id: string, type: string, title: string) =>
    ({ id, type, title, version: 1, content: { body: `${title} content` } }) as ProjectContext['docs'][number]
  const ctxWithDocs = (): ProjectContext => ({
    ...emptyContext(),
    sources: [
      {
        id: 's1',
        project_id: 'p1',
        kind: 'requirement',
        name: 'api.json',
        mime_type: 'application/json',
        storage_path: null,
        extracted_text: '{\n  "a": 1,\n  "b": [1, 2]\n}',
      },
    ],
    docs: [doc('d-tor', 'tor', 'TOR'), doc('d-sow', 'sow_cekat', 'SOW'), doc('d-dia', 'diagram', 'Flow')],
    knowledgeDocs: [
      { ...doc('k1', 'sow_cekat', 'Old SOW'), project_name: 'Other' },
      { ...doc('k2', 'diagram', 'Old flow'), project_name: 'Other' },
    ],
  })

  it('sends a revision its upstream documents and itself, and lists the rest by title', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
    const { renderContextText, needsForDocument } = await import('./context.ts')
    const text = renderContextText(ctxWithDocs(), needsForDocument('sow_cekat', 'd-sow'))
    expect(text).toContain('TOR content')
    expect(text).toContain('<document id="d-sow"')
    expect(text).not.toContain('Flow content')
    expect(text).toContain('OTHER PROJECT DOCUMENTS (exist, not included in this request)')
    expect(text).toContain('"Flow" v1')
    // Same-type references from other projects only, and no n8n catalog for documents.
    expect(text).toContain('Old SOW content')
    expect(text).not.toContain('Old flow content')
    expect(text).not.toContain('N8N WORKFLOW RULES')
    vi.unstubAllEnvs()
  })

  it('lists other projects references by title for chat', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
    const { renderContextText, FEATURE_NEEDS } = await import('./context.ts')
    const text = renderContextText(ctxWithDocs(), FEATURE_NEEDS.chat)
    expect(text).toContain('"Old SOW" (Other)')
    expect(text).not.toContain('Old SOW content')
    expect(text).toContain('Flow content')
    vi.unstubAllEnvs()
  })

  it('minifies JSON sources and compacts text without dropping content', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
    const { compactText, renderContextText } = await import('./context.ts')
    expect(compactText('{\n  "a": 1,\n  "b": [1, 2]\n}')).toBe('{"a":1,"b":[1,2]}')
    expect(compactText('line   one   \n\n\n\n  indented    two\r\n')).toBe('line one\n\n  indented two')
    expect(compactText('{ not json')).toBe('{ not json')
    expect(renderContextText(ctxWithDocs())).toContain('{"a":1,"b":[1,2]}')
    vi.unstubAllEnvs()
  })
})

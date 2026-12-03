import { describe, expect, it } from 'vitest'
import { coerceDocument, describeKeys, validateContent } from './schemas.ts'

const sow = { meta: [{ key: 'Client', value: 'Klinik Sehat' }], sections: [{ title: 'Scope', markdown: '- AI agent' }] }

describe('coerceDocument', () => {
  it('leaves a correct document as it is', () => {
    expect(coerceDocument('sow_cekat', sow)).toEqual(sow)
  })

  it('unwraps a document sent inside one extra key', () => {
    for (const wrapped of [{ document: sow }, { content: sow }, { sow }, { document: JSON.stringify(sow) }]) {
      const fixed = coerceDocument('sow_cekat', wrapped)
      expect(fixed).toEqual(sow)
      expect(validateContent('sow_cekat', fixed)).toBeNull()
    }
  })

  it('parses array fields sent as JSON text, and a whole document sent as text', () => {
    const fixed = coerceDocument('sow_cif', { meta: JSON.stringify(sow.meta), sections: JSON.stringify(sow.sections) })
    expect(fixed).toEqual(sow)
    expect(coerceDocument('sow_cif', JSON.stringify(sow))).toEqual(sow)
  })

  it('turns a SOW meta object into key/value rows', () => {
    const fixed = coerceDocument('sow_cekat', { meta: { Client: 'Klinik Sehat', Version: 2 }, sections: sow.sections }) as typeof sow
    expect(fixed.meta).toEqual([
      { key: 'Client', value: 'Klinik Sehat' },
      { key: 'Version', value: '2' },
    ])
  })

  it('repairs other document types the same way', () => {
    const rows = [{ no: 1 }]
    expect(validateContent('assessment', coerceDocument('assessment', { result: { rows } }))).toBeNull()
    expect(validateContent('timeline', coerceDocument('timeline', { rows: JSON.stringify(rows), notes: '[]' }))).toBeNull()
  })

  it('still fails a document that has no sections, and says what came back', () => {
    const bad = { title: 'SOW', body: 'text' }
    expect(validateContent('sow_cekat', coerceDocument('sow_cekat', bad))).toBe('Missing meta[] or sections[]')
    expect(describeKeys(bad)).toBe('title, body')
  })

  it('does not touch the input object', () => {
    const input = { meta: JSON.stringify(sow.meta), sections: sow.sections }
    coerceDocument('sow_cekat', input)
    expect(typeof input.meta).toBe('string')
  })
})

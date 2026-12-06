import { describe, expect, it, vi } from 'vitest'

vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
const { splitVolatileContext, systemPrompt } = await import('./common.ts')

describe('splitVolatileContext', () => {
  const stable = '# PROJECT\nName: X\n\n# CLIENT REQUIREMENTS\nbrief'
  const volatile = '# CLIENT ANSWERS (confirmed)\nQ: a\nA: b\n\n# SA DECISIONS (chat)\n- keep'

  it('puts client answers and decisions in their own block, and the parts join back to the original text', () => {
    const text = `${stable}\n\n${volatile}`
    const parts = splitVolatileContext(text)
    expect(parts).toEqual([stable, volatile])
    expect(parts.join('\n\n')).toBe(text)
  })

  it('splits at the first volatile section present', () => {
    expect(splitVolatileContext(`${stable}\n\n# SA DECISIONS (chat)\n- keep`)).toEqual([stable, '# SA DECISIONS (chat)\n- keep'])
  })

  it('leaves a context without volatile sections whole', () => {
    expect(splitVolatileContext(stable)).toEqual([stable])
  })

  it('orders the system prompt base, stable context, volatile context, skill', () => {
    const parts = systemPrompt('Write a TOR.', `${stable}\n\n${volatile}`)
    expect(parts.slice(1)).toEqual([stable, volatile, '# SKILL INSTRUCTIONS\nWrite a TOR.'])
  })
})

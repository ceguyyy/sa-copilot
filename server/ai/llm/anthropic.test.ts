import { describe, expect, it, vi } from 'vitest'

vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
const { moveChangingPartsToFirstTurn, systemBlocks } = await import('./anthropic.ts')

describe('systemBlocks', () => {
  it('caches the last block', () => {
    expect(systemBlocks(['base', 'context'])).toEqual([
      { type: 'text', text: 'base' },
      { type: 'text', text: 'context', cache_control: { type: 'ephemeral' } },
    ])
  })

  it('also caches a large context block before a short skill block', () => {
    const context = 'c'.repeat(5000)
    expect(systemBlocks(['base', context, 'skill'])).toEqual([
      { type: 'text', text: 'base' },
      { type: 'text', text: context, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'skill', cache_control: { type: 'ephemeral' } },
    ])
  })

  it('drops empty blocks so cache_control never lands on an empty one (theme / tools helper have no project context)', () => {
    expect(systemBlocks(['base', 'role', '', '  '])).toEqual([
      { type: 'text', text: 'base' },
      { type: 'text', text: 'role', cache_control: { type: 'ephemeral' } },
    ])
  })
})

describe('moveChangingPartsToFirstTurn (9router caches only the whole system prompt)', () => {
  const user = (content: string) => ({ role: 'user' as const, content })

  it('keeps base and stable context as the system prompt and leads the first user turn with answers, decisions and skill', () => {
    const system = ['base', 'stable context', '# SA DECISIONS\n- keep', '# SKILL INSTRUCTIONS\nWrite a TOR.']
    const turns = [user('Generate'), { role: 'assistant' as const, content: 'ok' }, user('Again')]
    expect(moveChangingPartsToFirstTurn(system, turns)).toEqual({
      system: ['base', 'stable context'],
      turns: [user('# SA DECISIONS\n- keep\n\n# SKILL INSTRUCTIONS\nWrite a TOR.\n\n---\n\nGenerate'), turns[1], turns[2]],
    })
  })

  it('changes nothing when every block is stable', () => {
    const req = { system: ['base', 'context'], turns: [user('Hi')] }
    expect(moveChangingPartsToFirstTurn(req.system, req.turns)).toEqual(req)
  })
})

import { describe, expect, it, vi } from 'vitest'

vi.stubEnv('DATABASE_URL', 'postgres://test@localhost/test')
const { appendDecisions, transcriptMarkdown } = await import('./contextChat.ts')

describe('transcriptMarkdown', () => {
  it('writes every turn with its time and whether the SA asked or added something', () => {
    const md = transcriptMarkdown('Klinik Sehat', [
      { role: 'user', mode: 'ask', content: 'Booking lewat WA atau web?', created_at: '2026-12-04T09:15:00Z' },
      { role: 'assistant', mode: 'ask', content: 'Requirement menyebut WhatsApp. ', created_at: '2026-12-04T09:15:20Z' },
      { role: 'user', mode: 'requirement', content: 'Reminder H-1 via WA', created_at: '2026-12-04T09:20:00Z' },
    ])
    expect(md).toBe(
      [
        '# Requirement context chat — Klinik Sehat',
        '## 2026-12-04 09:15 · SA\n\nBooking lewat WA atau web?',
        '## 2026-12-04 09:15 · AI\n\nRequirement menyebut WhatsApp.',
        '## 2026-12-04 09:20 · SA — added as requirement\n\nReminder H-1 via WA',
      ].join('\n\n'),
    )
  })
})

describe('appendDecisions', () => {
  it('starts a log with an explanation, then appends dated decisions', () => {
    vi.useFakeTimers({ now: new Date('2026-12-04T10:00:00Z') })
    const first = appendDecisions(null, ['Booking hanya via WhatsApp'])
    expect(first).toContain('# Decision log')
    expect(first).toContain('a later entry overrides an earlier one')
    expect(first.endsWith('- 2026-12-04: Booking hanya via WhatsApp')).toBe(true)
    const second = appendDecisions(first, [' Reminder H-1 jam 09.00 '])
    expect(second.startsWith(first)).toBe(true)
    expect(second.endsWith('- 2026-12-04: Reminder H-1 jam 09.00')).toBe(true)
    vi.useRealTimers()
  })
})

// Requirement context chat: ask about the project, or add the message as a requirement / knowledge source. The AI
// keeps a decision log (sent to every AI feature); the whole conversation is saved as a markdown transcript source.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Eraser, FileText, HelpCircle, Loader2, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { contextChat } from '../../lib/ai'
import { contextChatApi, type ContextMessage } from '../../lib/api'
import { Markdown } from '../Markdown'
import { Badge } from '@/components/shadcn/badge'
import { Button } from '@/components/shadcn/button'
import { ErrorNote, Textarea } from '../ui'
import { cn } from '@/lib/utils'

type Mode = ContextMessage['mode']

const MODES: { mode: Mode; label: string; icon: typeof HelpCircle; hint: string }[] = [
  { mode: 'ask', label: 'Ask', icon: HelpCircle, hint: 'Ask about the requirements, documents or a decision.' },
  { mode: 'requirement', label: 'Add as requirement', icon: FileText, hint: 'Saved word for word as a client requirement; every AI feature uses it.' },
  { mode: 'knowledge', label: 'Add as knowledge', icon: BookOpen, hint: 'Saved word for word as project knowledge; every AI feature uses it.' },
]

const ADDED: Record<Exclude<Mode, 'ask'>, string> = { requirement: 'Saved as requirement', knowledge: 'Saved as knowledge' }

export function ContextChatPanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient()
  const history = useQuery({ queryKey: ['context-chat', projectId], queryFn: () => contextChatApi.list(projectId) })
  const [message, setMessage] = useState('')
  const [mode, setMode] = useState<Mode>('ask')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [decided, setDecided] = useState<string[]>([])
  const bottom = useRef<HTMLDivElement>(null)
  const messages = history.data ?? []

  useEffect(() => {
    void bottom.current?.scrollIntoView?.({ block: 'nearest' })
  }, [messages.length, busy])

  async function send() {
    const text = message.trim()
    if (!text || busy) return
    setBusy(true)
    setError(null)
    setDecided([])
    setProgress('Thinking…')
    try {
      const result = await contextChat({ projectId, message: text, mode }, { onTool: (label) => setProgress(label) })
      qc.setQueryData(['context-chat', projectId], result.messages)
      setDecided(result.decisions)
      setMessage('')
      setMode('ask')
      // Injected items, the decision log and the transcript are sources.
      await qc.invalidateQueries({ queryKey: ['sources', projectId] })
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  async function clear() {
    if (!confirm('Clear this conversation? The decision log and the requirements / knowledge you added stay.')) return
    await contextChatApi.clear(projectId)
    await Promise.all([qc.invalidateQueries({ queryKey: ['context-chat', projectId] }), qc.invalidateQueries({ queryKey: ['sources', projectId] })])
  }

  const active = MODES.find((m) => m.mode === mode)!
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Decisions you state are added to the <strong>Decision log</strong> source that every AI feature reads. The whole conversation is saved as a markdown transcript in
        Requirements &amp; knowledge (not sent to the AI, to keep token use low).
      </p>
      <div className="max-h-[480px] min-h-24 space-y-3 overflow-y-auto rounded-lg border border-border bg-background/60 p-3" aria-live="polite">
        {history.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !messages.length ? (
          <p className="text-sm text-muted-foreground">No messages yet. Ask something, or paste a requirement and add it.</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={cn('rounded-lg p-3 text-sm', m.role === 'user' ? 'ml-8 bg-accent/60' : 'mr-8 border border-border bg-card')}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold">{m.role === 'user' ? 'You' : 'AI'}</span>
                {m.role === 'user' && m.mode !== 'ask' && (
                  <Badge variant="outline" className="border-transparent bg-ember-soft text-ember">
                    {ADDED[m.mode]}
                  </Badge>
                )}
                <span>{new Date(m.created_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</span>
              </div>
              <Markdown>{m.content}</Markdown>
            </div>
          ))
        )}
        {busy && (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> {progress}
          </p>
        )}
        <div ref={bottom} />
      </div>
      {decided.length > 0 && <p className="text-xs text-ok">Added to the decision log: {decided.join(' · ')}</p>}
      <ErrorNote error={error ?? history.error} />
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Message type">
        {MODES.map(({ mode: m, label, icon: Icon }) => (
          <Button key={m} type="button" role="radio" aria-checked={mode === m} size="sm" variant={mode === m ? 'default' : 'outline'} disabled={busy} onClick={() => setMode(m)}>
            <Icon /> {label}
          </Button>
        ))}
      </div>
      <Textarea
        aria-label="Requirement context message"
        rows={3}
        maxLength={20_000}
        placeholder={mode === 'ask' ? 'e.g. Apakah booking boleh tanpa nomor rekam medis?' : 'Paste or write the requirement / knowledge exactly as it should be saved'}
        value={message}
        disabled={busy}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send()
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{active.hint} Ctrl+Enter to send.</span>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" disabled={busy || !messages.length} onClick={() => void clear()}>
            <Eraser /> Clear chat
          </Button>
          <Button size="sm" disabled={busy || !message.trim()} onClick={() => void send()}>
            {busy ? <Loader2 className="animate-spin" /> : <Send />} {mode === 'ask' ? 'Send' : 'Add'}
          </Button>
        </div>
      </div>
    </div>
  )
}

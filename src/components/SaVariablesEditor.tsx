import { Button, Input } from './ui'
import type { SaVariable } from '../../shared/saWorkspace'
export function SaVariablesEditor({
  rows,
  onChange,
  disabled = false,
  showEnabled = true,
  valueLabel = 'Variable value',
}: {
  rows: SaVariable[]
  onChange: (rows: SaVariable[]) => void
  disabled?: boolean
  showEnabled?: boolean
  valueLabel?: string
}) {
  const change = (i: number, p: Partial<SaVariable>) => onChange(rows.map((r, j) => (i === j ? { ...r, ...p } : r)))
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div className="grid gap-2 sm:grid-cols-[auto_1fr_1fr_auto_auto]" key={i}>
          {showEnabled && (
            <input
              aria-label={`Enable variable ${i + 1}`}
              type="checkbox"
              disabled={disabled}
              checked={row.enabled !== false}
              onChange={(e) => change(i, { enabled: e.target.checked })}
            />
          )}
          <Input
            aria-label={`Variable name ${i + 1}`}
            disabled={disabled}
            placeholder="name"
            value={row.name}
            onChange={(e) => change(i, { name: e.target.value })}
          />
          <Input
            aria-label={`${valueLabel} ${i + 1}`}
            disabled={disabled}
            placeholder={valueLabel}
            type={row.secret ? 'password' : 'text'}
            value={row.value}
            onChange={(e) => change(i, { value: e.target.value })}
          />
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={row.secret ?? false} disabled={disabled} onChange={(e) => change(i, { secret: e.target.checked })} />
            Secret
          </label>
          <Button variant="ghost" disabled={disabled} onClick={() => onChange(rows.filter((_, j) => i !== j))}>
            Delete
          </Button>
        </div>
      ))}
      <Button variant="outline" disabled={disabled} onClick={() => onChange([...rows, { name: '', value: '', enabled: true }])}>
        Add variable
      </Button>
    </div>
  )
}

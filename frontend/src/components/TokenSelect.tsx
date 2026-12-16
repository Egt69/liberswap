import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import TokenAvatar from './TokenAvatar'

export interface TokenOptionLite {
  address: string
  symbol: string
  name?: string
  source?: string
  /** When false, the token only appears after the user types a search. */
  defaultVisible?: boolean
}

export default function TokenSelect({
  options,
  value,
  onChange,
  label,
}: {
  options: TokenOptionLite[]
  value: string
  onChange: (address: string) => void
  label: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const panelId = useId()

  const selected = options.find((o) => o.address.toLowerCase() === value.toLowerCase())
  const selectedAddress = value.toLowerCase()

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      return options.filter(
        (o) => o.defaultVisible !== false || o.address.toLowerCase() === selectedAddress,
      )
    }
    return options.filter(
      (o) =>
        o.symbol.toLowerCase().includes(q) ||
        (o.name ?? '').toLowerCase().includes(q) ||
        o.address.toLowerCase().includes(q) ||
        o.source?.toLowerCase().includes(q),
    )
  }, [options, query, selectedAddress])

  const safeActive = filtered.length === 0 ? 0 : Math.min(active, filtered.length - 1)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => searchRef.current?.focus(), 0)
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${safeActive}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, safeActive])

  function openPanel() {
    setQuery('')
    setActive(0)
    setOpen(true)
  }

  function select(address: string) {
    onChange(address)
    setOpen(false)
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openPanel()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive(filtered.length === 0 ? 0 : (safeActive + 1) % filtered.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(filtered.length === 0 ? 0 : (safeActive - 1 + filtered.length) % filtered.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const option = filtered[safeActive]
      if (option) select(option.address)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div ref={ref} style={{ position: 'relative', flexShrink: 0 }} onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className="btn btn-ghost"
        style={{ gap: 8, padding: '6px 10px', borderRadius: 999 }}
        onClick={() => (open ? setOpen(false) : openPanel())}
      >
        <TokenAvatar address={selected?.address ?? value} symbol={selected?.symbol} size={24} />
        <span>{selected?.symbol ?? 'Select'}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          className="token-select-panel"
          style={{
            position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 60,
            minWidth: 240, maxHeight: 320, overflowY: 'auto',
            background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 14,
            boxShadow: 'var(--shadow)', padding: 6,
          }}
        >
          <div style={{ position: 'relative', marginBottom: 6 }}>
            <Search
              size={14}
              aria-hidden="true"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }}
            />
            <input
              ref={searchRef}
              className="input"
              role="combobox"
              aria-label={`Search ${label.toLowerCase()}`}
              aria-expanded={open}
              aria-controls={panelId}
              aria-autocomplete="list"
              aria-activedescendant={filtered[safeActive] ? `${panelId}-${safeActive}` : undefined}
              placeholder="Search token or address"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActive(0)
              }}
              style={{ paddingLeft: 30, height: 34 }}
            />
          </div>
          <div ref={listRef} id={panelId} role="listbox" aria-label={`${label} options`}>
            {!query.trim() && (
              <div className="muted small" style={{ padding: '2px 10px 7px' }}>
                Main tokens. Search a name or contract address for any other token.
              </div>
            )}
            {filtered.length === 0 && (
              <div className="muted small" style={{ padding: '8px 10px' }}>No tokens found.</div>
            )}
            {filtered.map((o, i) => {
              const isSelected = o.address.toLowerCase() === value.toLowerCase()
              return (
                <button
                  key={o.address}
                  type="button"
                  id={`${panelId}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={isSelected}
                  className="btn btn-ghost"
                  style={{
                    display: 'flex', width: '100%', justifyContent: 'flex-start', gap: 8,
                    padding: '7px 9px', borderRadius: 10, border: 'none',
                    background:
                      i === safeActive
                        ? 'color-mix(in srgb, var(--accent) 24%, transparent)'
                        : isSelected
                          ? 'color-mix(in srgb, var(--accent) 18%, transparent)'
                          : 'transparent',
                  }}
                  title={o.address}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => select(o.address)}
                >
                  <TokenAvatar address={o.address} symbol={o.symbol} size={24} />
                  <span>{o.symbol}</span>
                  {o.source === 'launched' && <span className="muted small">(launched)</span>}
                  {o.source === 'qwap' && <span className="muted small">(QWAP)</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

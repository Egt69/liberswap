import type { PointerEvent } from 'react'

/**
 * Cursor spotlight: updates --mx/--my on the nearest `.spotlight` card.
 * Direct CSS-variable writes only — no React state, no re-renders.
 * Attach to a page wrapper's onPointerMove; events bubble up from cards.
 */
export function handleSpotlightMove(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
  const card = (event.target as HTMLElement).closest<HTMLElement>('.spotlight')
  if (!card) return
  const rect = card.getBoundingClientRect()
  card.style.setProperty('--mx', `${event.clientX - rect.left}px`)
  card.style.setProperty('--my', `${event.clientY - rect.top}px`)
}

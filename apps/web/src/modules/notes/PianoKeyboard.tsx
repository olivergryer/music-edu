// ─── Clavier de piano de saisie ────────────────────────────────────────────────
//
// 1 ou 2 octaves de Do à Do (bascule « loupe » en un clic). La réponse est un NOM
// de note, indépendant de l'octave. Les touches noires sont décoratives (repère
// visuel du motif 2-3) : elles laissent passer le toucher vers la blanche dessous,
// donc aucune zone morte. Validation au relâcher sur la touche pressée, comme la roue.
// Noms visibles selon l'étayage de la phase ; couleurs de la portée si « couleur ».

import { useState, type ReactNode } from 'react'
import type { Etayage, NoteName } from './types.ts'
import { NOTE_COLORS, textOnNote } from './noteColors.ts'
import { pianoWhiteKeys, pianoBlackAfter, type PianoOctaves } from './piano.ts'
import { NOTE_LABELS } from './RadialWheel.tsx'

const CAN_VIBRATE = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

interface Props {
  octaves: PianoOctaves
  onOctaves: (o: PianoOctaves) => void
  etayage: Etayage
  coloriser: boolean
  onSelect: (name: NoteName | null) => void
  onGestureStart?: () => void
  height?: number
  /** Contrôles additionnels (ex. toggle couleur), à gauche de la loupe. */
  extra?: ReactNode
}

export default function PianoKeyboard({ octaves, onOctaves, etayage, coloriser, onSelect, onGestureStart, height = 170, extra }: Props) {
  const [pressed, setPressed] = useState<number | null>(null)
  const keys = pianoWhiteKeys(octaves)
  const blacks = pianoBlackAfter(octaves)
  const w = 100 / keys.length
  const labelOpacity = etayage === 'visible' ? 1 : etayage === 'estompe' ? 0.4 : 0
  const fontSize = octaves === 1 ? 16 : 11

  return (
    <div style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        {extra}
        <button
          onPointerDown={e => e.stopPropagation()}
          onClick={() => onOctaves(octaves === 1 ? 2 : 1)}
          aria-label={octaves === 1 ? 'Afficher 2 octaves' : 'Afficher 1 octave (zoom)'}
          style={{
            minHeight: 44, minWidth: 44, padding: '0 12px', borderRadius: 10, cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700,
            background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--border-c)',
          }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="M15.5 15.5 L21 21" />
            <path d={octaves === 1 ? 'M7.5 10.5 H13.5' : 'M7.5 10.5 H13.5 M10.5 7.5 V13.5'} />
          </svg>
          {octaves === 1 ? '1 octave' : '2 octaves'}
        </button>
      </div>

      <div style={{ position: 'relative', width: '100%', height, touchAction: 'none', userSelect: 'none' }}>
        {keys.map((name, i) => {
          const isDown = pressed === i
          const col = NOTE_COLORS[name]
          return (
            <div key={i}
              onPointerDown={e => {
                e.stopPropagation()
                onGestureStart?.()
                setPressed(i)
                ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
              }}
              onPointerMove={e => {
                // Doigt glissé sur une autre touche : suit la touche sous le doigt.
                if (pressed == null) return
                const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
                const idx = el?.dataset.key
                if (idx != null && Number(idx) !== pressed) setPressed(Number(idx))
              }}
              onPointerUp={e => {
                const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
                const idx = el?.dataset.key != null ? Number(el.dataset.key) : null
                setPressed(null)
                if (idx != null) {
                  if (CAN_VIBRATE) navigator.vibrate(5)
                  onSelect(keys[idx])
                }
              }}
              onPointerCancel={() => setPressed(null)}
              data-key={i}
              style={{
                position: 'absolute', top: 0, bottom: 0, left: `${i * w}%`, width: `${w}%`,
                boxSizing: 'border-box', cursor: 'pointer',
                background: coloriser ? col : '#f8fafc',
                border: '1px solid rgba(0,0,0,0.35)', borderRadius: '0 0 8px 8px',
                filter: isDown ? 'brightness(0.78)' : 'none',
                boxShadow: isDown ? 'inset 0 0 0 3px #c084fc' : 'none',
                display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 8,
              }}>
              <span style={{
                pointerEvents: 'none', fontSize, fontWeight: 700, fontFamily: "'Poppins', sans-serif",
                color: coloriser ? textOnNote(name) : '#0a0f1a', opacity: isDown ? 1 : labelOpacity,
              }}>
                {NOTE_LABELS[name]}
              </span>
            </div>
          )
        })}
        {blacks.map(i => (
          <div key={`b-${i}`} aria-hidden="true" style={{
            position: 'absolute', top: 0, height: '60%', width: `${w * 0.6}%`,
            left: `${(i + 1) * w - w * 0.3}%`, background: '#111827', borderRadius: '0 0 6px 6px',
            border: '1px solid #000', pointerEvents: 'none', zIndex: 1,
          }} />
        ))}
      </div>
    </div>
  )
}

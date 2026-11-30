import { test } from 'node:test'
import assert from 'node:assert/strict'
import { partielsDe, rendrePlayback } from './dsp/synthese.ts'
import type { EvenementAccord, Planning, Voix } from './dsp/types.ts'
import {
  ANCRAGES, GLISSE_PIVOT_S, LIAISONS, RACCORD_HISTORIQUE, ancreTonalite, appliquerPivots, decalageCentsAu, raccordDepuisAncienMode, voixCommunes,
  type Ancrage, type Liaison, type Raccord,
} from './pivots.ts'
import {
  PHRASES_FOURNIES, migrerPhrase, modifierSlot, phraseDepuisURL, phraseValide, phraseVersURL, tonalite, type EntreeSlot, type Phrase,
} from './phrase.ts'
import { construirePlanningPhrase, derivesParEntree } from './planningPhrase.ts'

const FS = 16000
const R = (ancrage: Ancrage, liaison: Liaison): Raccord => ({ ancrage, liaison })
const voix = (midi: number, cents: number): Voix => {
  const freqHz = 440 * Math.pow(2, (midi - 69) / 12) * Math.pow(2, cents / 1200)
  return { midi, cents, freqHz, partiels: partielsDe(freqHz) }
}
const ev = (entree: number, tDebut: number, tFin: number, voixs: Voix[]): EvenementAccord =>
  ({ tDebut, tFin, accordId: `e${entree}`, accordage: 'juste', voix: voixs, formule: 'tenu', attaques: [tDebut], entree })

// accord A : [60 à 0 ¢, 64 à −14 ¢] ; accord B : [60 à +2 ¢ (autre rôle), 67 à 0 ¢] ; seule la voix 0 est commune
const A = () => ev(0, 0, 1, [voix(60, 0), voix(64, -14)])
const B = () => ev(1, 1, 2, [voix(60, 2), voix(67, 0)])
const C = () => ev(0, 2, 3, [voix(60, 0), voix(64, -14)])   // retour au début de la phrase

test('raccord historique (tempérées, ré-attaquées) : planning inchangé', () => {
  const evs = [A(), B()]
  assert.deepEqual(appliquerPivots(evs, RACCORD_HISTORIQUE), evs)
})

test('voix communes : même voix, même note MIDI', () => {
  assert.deepEqual(voixCommunes(A(), B()), [0])
})

test('liaison : la note commune est liée, glisse de sa hauteur d\'arrivée, les autres voix sont ré-attaquées', () => {
  const [a, b] = appliquerPivots([A(), B()], R('tempere', 'liee'))
  assert.ok(a.voix[0].lieApres && !a.voix[1].lieApres)
  assert.ok(b.voix[0].lieAvant && !b.voix[1].lieAvant)
  assert.equal(b.glissS, GLISSE_PIVOT_S)
  assert.ok(Math.abs(b.voix[0].partiels[0].freqDe! - A().voix[0].freqHz) < 1e-9)       // part de la fréquence de l'accord précédent
  assert.ok(Math.abs(b.voix[0].freqHz - B().voix[0].freqHz) < 1e-9)                     // arrive à celle du nouveau rôle (pas de dérive)
  assert.equal(b.voix[1].partiels[0].freqDe, undefined)
  assert.equal(b.decalageCents, undefined)
})

test('liaison : signal continu et sans creux à la jonction (contre un creux avec ré-attaque)', () => {
  const rendu = (l: Liaison) => {
    const evs = appliquerPivots([ev(0, 0, 0.5, [voix(60, 0)]), ev(1, 0.5, 1, [voix(60, 2)])], R('tempere', l))
    const p: Planning = { sampleRate: FS, latenceBoucleMs: 0, evenements: evs, gain: 0.1 }
    return rendrePlayback(p, FS)
  }
  const rmsAutour = (x: Float32Array, t: number) => { let s = 0; const i0 = Math.round((t - 0.01) * FS), i1 = Math.round((t + 0.01) * FS); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return Math.sqrt(s / (i1 - i0)) }
  const lie = rendu('liee'), attaque = rendu('attaquee')
  assert.ok(rmsAutour(lie, 0.5) > 0.9 * rmsAutour(lie, 0.4), 'pas de creux lié')
  assert.ok(rmsAutour(attaque, 0.5) < 0.8 * rmsAutour(attaque, 0.4), 'creux avec ré-attaque')
  let pente = 0, maxLie = 0
  for (let i = 1; i < lie.length; i++) maxLie = Math.max(maxLie, Math.abs(lie[i] - lie[i - 1]))
  for (let i = 1; i < 0.4 * FS; i++) pente = Math.max(pente, Math.abs(lie[i] - lie[i - 1]))
  assert.ok(maxLie < 1.15 * pente, `${maxLie} ${pente}`)       // pas de saut de phase
})

test('pivot : la note commune garde sa hauteur, le nouvel accord se décale en bloc, décalage noté', () => {
  const [a, b] = appliquerPivots([A(), B()], R('pivot', 'liee'))
  assert.ok(Math.abs(b.voix[0].freqHz - a.voix[0].freqHz) < 1e-9)
  const base = B()
  const decal = 1200 * Math.log2(a.voix[0].freqHz / base.voix[0].freqHz)
  assert.ok(Math.abs(decal - -2) < 0.05)
  assert.ok(Math.abs(b.decalageCents! - decal) < 1e-9)
  assert.ok(Math.abs(1200 * Math.log2(b.voix[1].freqHz / base.voix[1].freqHz) - decal) < 1e-9)   // même décalage pour toutes les voix
  assert.ok(Math.abs(b.voix[1].cents - (base.voix[1].cents + decal)) < 1e-9)
})

test('pivot + ré-attaquées : même hauteurs que pivot + liées, mais aucune liaison', () => {
  const lie = appliquerPivots([A(), B()], R('pivot', 'liee')), att = appliquerPivots([A(), B()], R('pivot', 'attaquee'))
  assert.ok(Math.abs(att[1].voix[0].freqHz - lie[1].voix[0].freqHz) < 1e-9)
  assert.ok(Math.abs(att[1].voix[1].freqHz - lie[1].voix[1].freqHz) < 1e-9)
  assert.ok(att.every(e => e.voix.every(v => !v.lieAvant && !v.lieApres)))
  assert.equal(att[1].glissS, undefined)
})

test('pivot : le décalage se cumule d\'accord en accord, repart de zéro au retour au début, et suit les ré-attaques', () => {
  const B2 = { ...B(), tDebut: 1.5, tFin: 2 }, B1 = { ...B(), tFin: 1.5 }
  const evs = appliquerPivots([A(), B1, B2, { ...C(), tDebut: 2, tFin: 3 }], R('pivot', 'liee'))
  assert.ok(Math.abs(evs[2].decalageCents! - evs[1].decalageCents!) < 1e-12)           // ré-attaque du même accord : même décalage
  assert.ok(Math.abs(evs[2].voix[1].freqHz - evs[1].voix[1].freqHz) < 1e-9)
  assert.ok(!evs[2].voix[0].lieAvant)                                                  // ré-attaque : pas de liaison
  assert.equal(evs[3].decalageCents, undefined)                                        // boucle : décalage remis à zéro
  assert.ok(Math.abs(evs[3].voix[1].freqHz - C().voix[1].freqHz) < 1e-9)
  assert.equal(decalageCentsAu(evs, 1.2), evs[1].decalageCents)
  assert.equal(decalageCentsAu(evs, 0.5), 0)
})

test('ancrage « tonalité » : la fondamentale prend sa place juste par rapport à la tonique, sans dérive', () => {
  assert.equal(ancreTonalite(0), 0)
  assert.ok(Math.abs(ancreTonalite(9) - -15.6) < 0.05)     // sixte majeure 5:3
  assert.ok(Math.abs(ancreTonalite(2) - 3.9) < 0.05)       // seconde majeure 9:8
  assert.ok(Math.abs(ancreTonalite(7) - 2.0) < 0.05)       // quinte 3:2
  const x = { ...B(), ancreTonalite: -15.6 }, y = { ...C(), tDebut: 2, tFin: 3, ancreTonalite: 3.9 }
  const evs = appliquerPivots([A(), x, y], R('tonalite', 'attaquee'))
  assert.ok(Math.abs(evs[1].decalageCents! - -15.6) < 1e-9)
  assert.ok(Math.abs(evs[2].decalageCents! - 3.9) < 1e-9)                                // ne dépend pas de l'accord précédent
  assert.ok(Math.abs(1200 * Math.log2(evs[1].voix[1].freqHz / B().voix[1].freqHz) - -15.6) < 1e-9)
})

test('raccord par entrée : une fonction donne le raccord ENTRANT de chaque entrée', () => {
  const evs = appliquerPivots([A(), B(), C()], i => (i === 1 ? R('tempere', 'attaquee') : R('tempere', 'liee')))
  assert.ok(!evs[1].voix[0].lieAvant && !evs[0].voix[0].lieApres)           // 0→1 : ré-attaquées
  assert.equal(evs[1].decalageCents, undefined)
  assert.ok(evs[2].voix[0].lieAvant)                                        // retour à l'entrée 0 : son propre raccord (liées), note commune Do
})

// ── phrase : réglage par accord, décalage affiché, migration ─────────────────────
const base = PHRASES_FOURNIES[0].entrees[0]                      // Do majeur, I, tenu, juste
const cdo = (e: Partial<EntreeSlot>): EntreeSlot => ({ ...structuredClone(base), ...e })
const phraseDo = (entrees: Record<number, EntreeSlot>): Phrase => ({ ...PHRASES_FOURNIES[0], id: 't', nom: 't', boucle: true, entrees })
const VI = cdo({ degre: 6, qualite: 'min' })                     // la mineur : La Do Mi
const derive = (p: Phrase, a: Ancrage, l: Liaison = 'liee') => derivesParEntree(p, R(a, l), 442)

test('l\'entrée peut imposer son raccord ; sinon réglage global', () => {
  const sans = phraseDo({ 0: cdo({}), 4: VI })
  const avec = phraseDo({ 0: cdo({}), 4: { ...VI, liaison: 'attaquee' } })
  // un seul tour (sans boucle) : le raccord du retour au début dépend de l'entrée 0
  const lie = (p: Phrase, l: Liaison) => construirePlanningPhrase({ ...p, boucle: false }, { sampleRate: 8000, liaison: l, sansGain: true }).planning.evenements.some(e => e.voix.some(v => v.lieAvant))
  assert.ok(lie(sans, 'liee'))
  assert.ok(!lie(sans, 'attaquee'))
  assert.ok(!lie(avec, 'liee'))          // réglé à la main : le global ne le change pas
  const ancre = (p: Phrase, a: Ancrage) => derivesParEntree({ ...p, boucle: false }, R(a, 'liee'), 442).get(4)!
  assert.ok(Math.abs(ancre({ ...sans, entrees: { 0: cdo({}), 4: { ...VI, ancrage: 'tempere' } } }, 'pivot')) < 1e-9)   // l'ancrage manuel prime
})

test('décalage affiché (TET-12) : I → vi garde Do et Mi, La tombe sur le 5:3 (−15,6 ¢) en pivot comme en tonalité', () => {
  const p = phraseDo({ 0: cdo({}), 4: VI })
  assert.equal(derive(p, 'pivot').get(0), 0)
  assert.ok(Math.abs(derive(p, 'pivot').get(4)! - -15.65) < 0.2, String(derive(p, 'pivot').get(4)))
  assert.ok(Math.abs(derive(p, 'tonalite').get(4)! - -15.6) < 0.1, String(derive(p, 'tonalite').get(4)))
  assert.equal(derive(p, 'tempere').get(4), 0)
})

test('décalage : I → V de vi (la mineur) → vi retombe sur le même La que I → vi', () => {
  const dominanteDeVI = cdo({ tonalite: tonalite('La', 'mineur'), degre: 5, qualite: 'maj' })
  const d = derive(phraseDo({ 0: cdo({}), 4: dominanteDeVI, 8: VI }), 'pivot')
  assert.ok(Math.abs(d.get(4)! - -13.69) < 0.2, String(d.get(4)))          // Mi : tierce de Do (−13,7) → fondamentale de Mi
  assert.ok(Math.abs(d.get(8)! - -15.65) < 0.2, String(d.get(8)))          // Mi : fondamentale de Mi → quinte de la mineur
  const t = derive(phraseDo({ 0: cdo({}), 4: dominanteDeVI, 8: VI }), 'tonalite')
  assert.ok(Math.abs(t.get(4)! - 1.96) < 0.1, String(t.get(4)))            // Mi, quinte de la tonique La
  assert.ok(Math.abs(t.get(8)! - -15.6) < 0.1)                             // VI de do : 5:3 de Do
})

test('tonalité : ne dépend pas du chemin ; accord tempéré non décalé', () => {
  const IV = cdo({ degre: 4, qualite: 'maj' })
  const viaI = derive(phraseDo({ 0: cdo({}), 4: VI }), 'tonalite').get(4)
  const viaIV = derive(phraseDo({ 0: IV, 4: VI }), 'tonalite').get(4)
  assert.equal(viaI, viaIV)
  assert.equal(derive(phraseDo({ 0: cdo({}), 4: { ...VI, accordage: 'tempere' } }), 'tonalite').get(4), 0)
})

test('une entrée créée par copie n\'hérite pas du raccord ; une entrée existante le garde ; validation', () => {
  const p = phraseDo({ 0: cdo({}), 4: { ...VI, ancrage: 'tonalite', liaison: 'liee' } })
  const cree = modifierSlot(p, 6, e => ({ ...e, formule: 'noire' }))
  assert.equal(cree.phrase.entrees[6].ancrage, undefined)
  assert.equal(cree.phrase.entrees[6].liaison, undefined)
  const existante = modifierSlot(p, 4, e => ({ ...e, formule: 'noire' }))
  assert.equal(existante.phrase.entrees[4].ancrage, 'tonalite')
  assert.ok(phraseValide(p))
  assert.ok(!phraseValide(phraseDo({ 0: cdo({}), 4: { ...VI, ancrage: 'x' as never } })))
  assert.ok(!phraseValide(phraseDo({ 0: cdo({}), 4: { ...VI, liaison: 'x' as never } })))
})

test('migration : l\'ancien réglage unique (role / glisse / pivot) devient ancrage + liaison, aussi par lien', () => {
  assert.deepEqual(raccordDepuisAncienMode('role'), R('tempere', 'attaquee'))
  assert.deepEqual(raccordDepuisAncienMode('glisse'), R('tempere', 'liee'))
  assert.deepEqual(raccordDepuisAncienMode('pivot'), R('pivot', 'liee'))
  assert.equal(raccordDepuisAncienMode('x'), null)
  const ancienne = { ...phraseDo({ 0: cdo({}), 4: VI }), entrees: { 0: cdo({}), 4: { ...VI, pivot: 'glisse' } } }
  const m = migrerPhrase(ancienne) as Phrase
  assert.equal(m.entrees[4].ancrage, 'tempere'); assert.equal(m.entrees[4].liaison, 'liee')
  assert.ok(!('pivot' in m.entrees[4]))
  assert.ok(phraseValide(m))
  const lue = phraseDepuisURL(phraseVersURL(ancienne as never))
  assert.equal(lue?.entrees[4].liaison, 'liee')
})

test('Mozart : toutes les combinaisons donnent un planning cohérent (voix finies, liaisons seulement entre accords contigus)', () => {
  for (const ancrage of ANCRAGES) for (const liaison of LIAISONS) {
    for (const p of PHRASES_FOURNIES.slice(3)) {
      const { planning } = construirePlanningPhrase({ ...p, boucle: true }, { sampleRate: 48000, avecDecompte: true, dureeS: 20, ancrage, liaison })
      planning.evenements.forEach((e, i) => {
        e.voix.forEach(v => { assert.ok(Number.isFinite(v.freqHz) && v.freqHz > 30 && v.freqHz < 3000) })
        const suivant = planning.evenements[i + 1]
        if (e.voix.some(v => v.lieApres)) {
          assert.ok(suivant && Math.abs(suivant.tDebut - e.tFin) < 1e-6 && suivant.entree !== e.entree, `${p.nom} ${ancrage} ${liaison} ${i}`)
          e.voix.forEach((v, j) => { if (v.lieApres) assert.ok(suivant.voix[j].lieAvant && suivant.voix[j].midi === v.midi) })
        }
      })
      const lies = planning.evenements.some(e => e.voix.some(v => v.lieAvant))
      assert.equal(lies, liaison === 'liee', `${p.nom} ${ancrage} ${liaison}`)
      if (ancrage === 'tempere') assert.ok(planning.evenements.every(e => !e.decalageCents))
      else assert.ok(planning.evenements.some(e => e.decalageCents), `${p.nom} ${ancrage}`)
    }
  }
})

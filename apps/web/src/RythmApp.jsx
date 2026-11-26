import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "./auth/AuthProvider";
import { useTheme, ThemeToggleInline } from "./ThemeContext";
import useSwipe from "./hooks/useSwipe";
import RythmStaff from "./RythmStaff";
import SettingsPage from "./SettingsPage";
import ConsigneOverlay, { consigneSeen } from "./ConsigneOverlay";
import MicCalibration from "./MicCalibration";
import { scoreRhythm } from "./rythmScoringScore.ts";
import { DEFAULT_PARAMS as RYTHM_SCORING_PARAMS } from "./rythmScoringParams.ts";
import { deadzone as scoringDeadzone } from "./rythmScoringAnalyze.ts";
import useSheetData from "./useSheetData";
import useProgressFirebase, { todayStr } from "./hooks/useProgressFirebase";
import { ecrireSessionEnAttente, effacerSessionEnAttente, prendreSessionEnAttente, parametresRattrapes } from "./hooks/progressLogic.ts";
import { generateDistractorSet, deriveNiveau } from "./rythmDistractors";
import { buildPalette, scoreActivity5, measureStatus, groupOf } from "./rythmActivity5";
import { RYTHME } from "./content/rythme.ts";
import DemoDecompte from "./components/DemoDecompte.tsx";
import JaugeJournee from "./components/JaugeJournee.tsx";
import { COMMUN } from "./content/commun.ts";
import { busMaitre } from "./lib/busMaitre";

// ─── Figures de base ──────────────────────────────────────────────────────────
const q  = { dur:"q"  };
const h  = { dur:"h"  };
const qd = { dur:"qd" };
const hd = { dur:"hd" };
const e  = { dur:"8"  };
const s  = { dur:"16" };
const qr = { dur:"qr", rest:true };
const hr = { dur:"hr", rest:true };
const er = { dur:"8r", rest:true };
const sr = { dur:"16r",rest:true };
const et = { dur:"8",  triplet:true };
const qt = { dur:"q",  triplet:true };

// ─── Catalogue de formules rythmiques ────────────────────────────────────────
// Chaque formule remplit exactement 1 ou 2 temps.
// "beats" = nombre de temps occupés (1 noire en binaire, 1 noire pointée en ternaire)
export const FORMULA_CATALOG = [
  // ── Binaire – 1 temps ────────────────────────────────────────────────────
  { id:"bin_q",    name:"Noire",               group:"binary",  beats:1, figs:[q]           },
  { id:"bin_qr",   name:"Soupir",              group:"binary",  beats:1, figs:[qr]          },
  { id:"bin_ee",   name:"2 croches",           group:"binary",  beats:1, figs:[e,e]         },
  { id:"bin_ere",  name:"½s + croche",         group:"binary",  beats:1, figs:[er,e]        },
  { id:"bin_eer",  name:"Croche + ½s",         group:"binary",  beats:1, figs:[e,er]        },
  { id:"bin_ttt",  name:"Triolet",             group:"binary",  beats:1, figs:[et,et,et]    },
  { id:"bin_ssss", name:"4 doubles",           group:"binary",  beats:1, figs:[s,s,s,s]     },
  { id:"bin_ess",  name:"Croche + 2 doubles",  group:"binary",  beats:1, figs:[e,s,s]       },
  { id:"bin_sse",  name:"2 doubles + croche",  group:"binary",  beats:1, figs:[s,s,e]       },
  { id:"bin_sser", name:"2 doubles + ½s",      group:"binary",  beats:1, figs:[s,s,er]      },
  // ── Binaire – 2 temps ────────────────────────────────────────────────────
  { id:"bin_h",    name:"Blanche",             group:"binary",  beats:2, figs:[h]           },
  { id:"bin_hr",   name:"½-soupir (2 t.)",     group:"binary",  beats:2, figs:[hr]          },
  { id:"bin_qde",  name:"♩. + croche",         group:"binary",  beats:2, figs:[qd,e]        },
  { id:"bin_eqd",  name:"Croche + ♩.",         group:"binary",  beats:2, figs:[e,qd]        },
  { id:"bin_eqe",  name:"Syncope c-n-c",       group:"binary",  beats:2, figs:[e,q,e]       },
  // ── Ternaire – 1 temps ───────────────────────────────────────────────────
  { id:"ter_qd",   name:"Noire pointée",       group:"ternary", beats:1, figs:[qd]          },
  { id:"ter_eee",  name:"3 croches",           group:"ternary", beats:1, figs:[e,e,e]       },
  { id:"ter_qe",   name:"Noire + croche",      group:"ternary", beats:1, figs:[q,e]         },
  { id:"ter_eq",   name:"Croche + noire",      group:"ternary", beats:1, figs:[e,q]         },
  { id:"ter_ree",  name:"½s + 2 croches",      group:"ternary", beats:1, figs:[er,e,e]      },
  { id:"ter_eer",  name:"2 croches + ½s",      group:"ternary", beats:1, figs:[e,e,er]      },
  { id:"ter_ere",  name:"Croche-½s-croche",    group:"ternary", beats:1, figs:[e,er,e]      },
  // ── Ternaire – 2 temps ───────────────────────────────────────────────────
  { id:"ter_hd",   name:"Blanche pointée",     group:"ternary", beats:2, figs:[hd]          },
  { id:"ter_qde_qde", name:"♩. + ♩.",         group:"ternary", beats:2, figs:[qd,qd]       },
];

// ─── Formules introduites à chaque NIVEAU (cycle C1/1…C3) ─────────────────────
// Fallback hardcodé si le CSV ne charge pas. Clé-é par cycle (≠ Rang XP) pour rester
// cohérent avec la colonne `niveau` du CSV. (Source de vérité = le CSV.)
export const NIVEAUX = [
  "C1/1", "C1/2", "C1/3", "C1/4", "C2/2", "C2/3", "C3",
];

export const NIVEAU_FORMULA_IDS = {
  "C1/1": ["bin_q","bin_qr","bin_h","bin_ee",
           "ter_qd","ter_eee"],
  "C1/2": ["bin_hr","bin_qde","bin_eqd","ter_qe","ter_eq","ter_ree","ter_eer","ter_qde_qde"],
  "C1/3": ["bin_ttt"],
  "C1/4": ["bin_ssss","bin_ess","bin_sse","bin_sser"],
  "C2/2": ["ter_hd"],
  "C2/3": ["bin_ere","bin_eer","bin_eqe","ter_ere"],
  "C3":   [],
};

// Formules actives par défaut : C1/1 sans les 4 doubles croches (binaire seul, cf. DEFAULT_GROUPES)
const DEFAULT_SELECTED = new Set(NIVEAU_FORMULA_IDS["C1/1"].filter(id => id !== "bin_ssss"));
const DEFAULT_GROUPES  = ["binary"];

// ─── Générateur aléatoire temps par temps ────────────────────────────────────
function generateMeasure(timeSig, formulaPool, noRestOnFirstBeat = false) {
  const isCompound = timeSig === "12/8";
  const group      = isCompound ? "ternary" : "binary";
  const numBeats   = 4;
  const figs       = [];
  const formulaSlots = [];
  let beat = 0;

  while (beat < numBeats) {
    const remaining = numBeats - beat;
    const pool1 = formulaPool.filter(f => f.group === group && f.beats === 1);
    const pool2 = remaining >= 2
      ? formulaPool.filter(f => f.group === group && f.beats === 2)
      : [];
    let candidates = [...pool1, ...pool2];
    // C1/1 : le premier temps est toujours joué (pas de silence en tête de mesure)
    if (noRestOnFirstBeat && beat === 0) {
      const joues = candidates.filter(f => !f.figs[0]?.rest);
      if (joues.length > 0) candidates = joues;
    }

    if (candidates.length === 0) {
      const fallback = isCompound ? { ...qd } : { ...q };
      figs.push(fallback);
      formulaSlots.push({ formula: null, startBeat: beat, beats: 1 });
      beat++;
      continue;
    }

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    chosen.figs.forEach(f => figs.push({ ...f }));
    formulaSlots.push({ formula: chosen, startBeat: beat, beats: chosen.beats });
    beat += chosen.beats;
  }

  // Jamais de mesure sans note jouée
  if (!figs.some(f => !f.rest)) {
    const fb = isCompound ? { ...qd } : { ...q };
    figs.splice(0, figs.length, fb);
    formulaSlots.splice(0, formulaSlots.length, { formula: null, startBeat: 0, beats: 1 });
    // complète les 3 temps restants avec le fallback
    for (let b = 1; b < numBeats; b++) {
      figs.push({ ...fb });
      formulaSlots.push({ formula: null, startBeat: b, beats: 1 });
    }
  }

  return { timeSig, name: "Aléatoire", figs, formulaSlots };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Distracteurs act 3/4 : moteur de mutations typées piloté par DISTRACTOR_CONFIG.
// Voir ./rythmDistractors.ts (generateDistractorSet / deriveNiveau / audibleFingerprint).

// ─── Tempi musicaux standards ─────────────────────────────────────────────────
const TEMPI = [50,54,56,58,60,63,66,69,72,76,80,84,88,92,96,
               100,104,108,112,116,120,126,132,138,144,150];
const closestTempoIdx = bpm => {
  let best = 0;
  TEMPI.forEach((t,i) => { if (Math.abs(t-bpm) < Math.abs(TEMPI[best]-bpm)) best=i; });
  return best;
};

// ─── Durée en noires ──────────────────────────────────────────────────────────
const DUR_Q = {
  w:4, h:2, hd:3, q:1, qd:1.5,
  "8":0.5, "8d":0.75, "16":0.25,
  wr:4, hr:2, qr:1, "8r":0.5, "16r":0.25,
};
function figDur(fig) {
  const raw  = fig.dur.replace(/r$/, "");
  const base = raw.endsWith("d") ? raw.slice(0,-1) : raw;
  const dur  = DUR_Q[raw] ?? DUR_Q[base] ?? 1;
  if (fig.triplet) return dur * (2/3);
  if (fig.duplet)  return dur * (3/2); // duolet ternaire : 2 croches dans l'espace de 3 → 0,75 noire
  return dur;
}

function toTimestamps(figs, bpm, timeSig) {
  const isCompound = ["12/8", "6/8", "9/8"].includes(timeSig);
  const quarterMs = isCompound ? (60000 / bpm) / 1.5 : 60000 / bpm;
  const ts = []; let t = 0;
  figs.forEach(fig => { ts.push(t); t += figDur(fig) * quarterMs; });
  return { timestamps: ts, totalMs: t };
}

// ─── Scoring ──────────────────────────────────────────────────────────────────
// TOL.ok conservé uniquement pour la fenêtre d'anticipation dans handleTap
const TOL = { ok:280 };
// Tolérances en % du beat — plus strict à tempo élevé
function scoreTap(actual, expected, beatMs) {
  const dev = actual - expected; // + = tard, - = tôt
  const d   = Math.abs(dev);
  const pf  = beatMs * 0.02;  // modification manuelle --> ne pas altérer !
  const gd  = beatMs * 0.18;
  const ok  = beatMs * 0.30;
  if (d <= pf) return { label:RYTHME.grades.perfect, pts:100, grade:"perfect", dev };
  if (d <= gd) return { label:RYTHME.grades.good,    pts:70,  grade:"good",    dev };
  if (d <= ok) return { label:RYTHME.grades.ok,      pts:40,  grade:"ok",      dev };
  return             { label:RYTHME.grades.miss,    pts:0,   grade:"miss",    dev };
}
const GRADE_COLOR = { perfect:"#a78bfa", good:"#34d399", ok:"#fbbf24", miss:"#f87171" };

// ─── Accentuation des temps d'une mesure classique ────────────────────────────
// Boost de volume appliqué UNIQUEMENT aux notes qui tombent SUR un temps (pas aux
// subdivisions internes). Reflète la hiérarchie métrique : temps fort > 3e temps >
// temps faibles.
// Activités 1-4 : accentuation plus marquée.
const BEAT_WEIGHTS = {
  4: [2.5, 1.6, 2.1, 1.6], // 4/4, 12/8 (4 temps musicaux)
  //3: [2.5, 1.6, 1.6],      // 3/4, 9/8
  //2: [2.5, 1.6],           // 2/4, 6/8
};
// Activités 3, 4, 5 : accentuation plus douce (rythme tenu / écoute longue / choix).
const BEAT_WEIGHTS_SOFT = {
  4: [1.8, 1.4, 1.6, 1.4],
  //3: [2.0, 1.4, 1.4],
  //2: [2.0, 1.4],
};
function beatsPerMeasure(timeSig) {
  if (timeSig === "3/4" || timeSig === "9/8") return 3;
  if (timeSig === "2/4" || timeSig === "6/8") return 2;
  return 4;
}
// Renvoie le multiplicateur de volume pour une note d'onset `ts` (ms) avec un
// `beatMs` (durée d'un temps musical). Off-beat → 1.0.
function beatVolMult(timeSig, ts, beatMs, softBeats = false) {
  const bpm = beatsPerMeasure(timeSig);
  const table = softBeats ? BEAT_WEIGHTS_SOFT : BEAT_WEIGHTS;
  const weights = table[bpm] ?? [1, 1, 1, 1];
  const pos = ts / beatMs;
  const idx = Math.round(pos);
  if (Math.abs(pos - idx) * beatMs >= 5) return 1.0; // tolérance 5 ms : note hors temps
  return weights[idx % bpm] ?? 1.0;
}

// ─── Icône HP scintillante (coin haut-gauche d'une carte) ─────────────────────
// Invite à réécouter la mesure : clic n'importe où sur la carte parente déclenche
// la lecture (la carte porte le onClick ; cette icône est purement visuelle).
function SpeakerHint({ color = "#4A6CF7" }) {
  return (
    <div style={{
      position:'absolute', top:6, left:6, zIndex:5, color,
      pointerEvents:'none', animation:'speaker-blink 1.4s ease-in-out infinite',
    }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/>
        <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>
      </svg>
    </div>
  );
}

// ─── Bilan visuel act 1 & 2 : dispersion des frappes + diagnostics ──────────────
function DiagRow({ label, value, color }) {
  return (
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:10, fontSize:12, padding:'2px 0' }}>
      <span style={{ color:'var(--text-muted)', fontWeight:600 }}>{label}</span>
      <span style={{ color, fontWeight:800, textAlign:'right' }}>{value}</span>
    </div>
  );
}

function TapDiagnostics({ beatMs, analysis }) {
  const a = analysis ?? {};
  const flags = a.flags ?? [];
  const has = (f) => flags.includes(f);

  // Tempo : piloté par flags TEMPO_FAST / TEMPO_SLOW (engine = enveloppe tolérance/max)
  const tempoPct = a.hasTempo ? Math.round(Math.abs(a.tempoErr ?? 0) * 100) : 0;
  let tempoText, tempoColor;
  if (!a.hasTempo) {
    tempoText = RYTHME.diagnostic.vide; tempoColor = 'var(--text-muted)';
  } else if (has('TEMPO_FAST')) {
    tempoText = RYTHME.diagnostic.tempoRapide(tempoPct);
    tempoColor = Math.abs(a.tempoErr ?? 0) < 0.05 ? '#fbbf24' : '#f87171';
  } else if (has('TEMPO_SLOW')) {
    tempoText = RYTHME.diagnostic.tempoLent(tempoPct);
    tempoColor = Math.abs(a.tempoErr ?? 0) < 0.05 ? '#fbbf24' : '#f87171';
  } else {
    tempoText = RYTHME.diagnostic.tempoJuste; tempoColor = '#34d399';
  }

  // Décalage : piloté par flags OFFSET_LATE / OFFSET_EARLY
  const off = a.offsetMs ?? 0;
  let offText, offColor;
  if (has('OFFSET_LATE'))       { offText = RYTHME.diagnostic.offsetRetard(Math.round(off));            offColor = '#fbbf24'; }
  else if (has('OFFSET_EARLY')) { offText = RYTHME.diagnostic.offsetAvance(Math.abs(Math.round(off)));  offColor = '#fbbf24'; }
  else                          { offText = RYTHME.diagnostic.offsetBienCale;                           offColor = '#34d399'; }

  // Régularité : ratio regularityStd / beatMs
  const r = a.regularityStd != null && beatMs ? a.regularityStd / beatMs : null;
  let regText, regColor;
  if (r == null)         { regText = RYTHME.diagnostic.vide;             regColor = 'var(--text-muted)'; }
  else if (has('IRREGULAR')) { regText = RYTHME.diagnostic.regIrregulier;    regColor = '#f87171'; }
  else if (r < 0.05)     { regText = RYTHME.diagnostic.regTresRegulier;  regColor = '#34d399'; }
  else if (r < 0.12)     { regText = RYTHME.diagnostic.regRegulier;      regColor = '#34d399'; }
  else                   { regText = RYTHME.diagnostic.regAssezRegulier; regColor = '#fbbf24'; }

  // Dérive (nouveau) : DRIFT_ACCEL / DRIFT_DECEL
  let driftText = null, driftColor = '#fbbf24';
  if (has('DRIFT_ACCEL')) driftText = RYTHME.diagnostic.driftAccel;
  if (has('DRIFT_DECEL')) driftText = RYTHME.diagnostic.driftDecel;

  const extras  = a.extras  ?? [];
  const missing = a.missing ?? [];

  return (
    <div style={{ marginTop:12, textAlign:'left', borderTop:'1px solid var(--border-c)', paddingTop:10 }}>
      <DiagRow label={RYTHME.diagnostic.tempo}      value={tempoText} color={tempoColor} />
      <DiagRow label={RYTHME.diagnostic.decalage}   value={offText}   color={offColor} />
      <DiagRow label={RYTHME.diagnostic.regularite} value={regText}   color={regColor} />
      {driftText && <DiagRow label={RYTHME.diagnostic.derive} value={driftText} color={driftColor} />}
      {extras.length  > 0 && <DiagRow label={RYTHME.diagnostic.frappesEnTrop}   value={`${extras.length}`}  color="#f87171" />}
      {missing.length > 0 && <DiagRow label={RYTHME.diagnostic.frappesManquees} value={`${missing.length}`} color="#f87171" />}
    </div>
  );
}

// ─── Constantes ───────────────────────────────────────────────────────────────
// Probabilité de tirer une mesure binaire quand les deux groupes sont disponibles.
// 0.7 = 70% binaire / 30% ternaire. Modifier pour ajuster l'équilibre.
const BINARY_PROBABILITY = 0.7;
// Garde-fou : jamais de NaN/Infinity dans les scores (mesure sans note, division par zéro…)
const safeInt = n => (Number.isFinite(n) ? n : 0);

const REVEAL_BONUS = { 1:0, 2:10, 3:20, 4:50 };
const ACTIVITIES   = [
  { id:1, label: RYTHME.activites[1].label },
  { id:2, label: RYTHME.activites[2].label },
  { id:3, label: RYTHME.activites[3].label },
  { id:4, label: RYTHME.activites[4].label },
  { id:5, label: RYTHME.activites[5].label },
];

// ─── Métronome visuel ────────────────────────────────────────────────────────
function MetronomeViz({ flash }) {
  /*
  // ── Ancien pendule SVG (commenté) ────────────────────────────────────────
  // Pivot à la base, barre s'élève vers le haut — ±22°, longueur 185px
  // <svg width="60" height="215" viewBox="0 0 60 215"
  //   style={{overflow:"visible", flexShrink:0}}>
  //   <line x1="30" y1="202" x2="-38" y2="32" stroke="#1e293b" strokeWidth="1" strokeDasharray="3,5" opacity="0.6"/>
  //   <line x1="30" y1="202" x2="98" y2="32" stroke="#1e293b" strokeWidth="1" strokeDasharray="3,5" opacity="0.6"/>
  //   <line x1="30" y1="202" x2="30" y2="16" stroke="#1e293b" strokeWidth="1" strokeDasharray="2,4" opacity="0.4"/>
  //   <rect x="6" y="203" width="48" height="10" rx="3" fill="#111827" stroke="#1e293b" strokeWidth="1.5"/>
  //   <circle cx="30" cy="202" r="4.5" fill="#374151" stroke="#4b5563" strokeWidth="1.5"/>
  //   <g style={{
  //     transformOrigin:"30px 202px",
  //     transform:`rotate(${angle}deg)`,
  //     transition:`transform ${beatDurationMs * 0.88}ms linear`,
  //   }}>
  //     <line x1="30" y1="202" x2="30" y2="24" stroke="#6b7280" strokeWidth="3.5" strokeLinecap="round"/>
  //     <circle cx="30" cy="16" r="10" fill="#374151" stroke="#6b7280" strokeWidth="2"/>
  //   </g>
  // </svg>
  */
  return null; // dot déplacé dans l'en-tête central
}

// Médaille la plus fréquente d'une série (fin de série et série interrompue).
function medailleDominante(medals) {
  const counts = medals.reduce((acc, m) => { acc[m] = (acc[m] ?? 0) + 1; return acc; }, {});
  return ["🥇","🥈","🥉","🎯"].find(m => counts[m] === Math.max(...Object.values(counts))) ?? "🎯";
}

// ─── Écran fin de série ───────────────────────────────────────────────────────
// Trophées et montée de rang ne sont plus affichés ici : CelebrationLayer s'en
// charge globalement, pour TOUS les modules. Les afficher aussi sur cet écran
// ferait doublon.
function SeriesEndScreen({ xpLog, medals, totalXp, dominantMedal, perfectSeries, niveau, activity, isGuest, addSession, onReplay, onBack }) {
  useEffect(() => {
    addSession({
      module: "rythme", xpEarned: totalXp, medal: dominantMedal, meta: { perfectSeries },
      details: { level: niveau, items: medals.length, mode: `Série · activité ${activity}` },
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="bg-app text-app min-h-dvh flex flex-col items-center px-3.5 py-5 pb-8">
      <div className="w-full max-w-xl">
        <div className="text-center mb-6">
          <div className="text-5xl mb-2">{dominantMedal}</div>
          <div className="text-2xl font-black" style={{ color: '#4A6CF7' }}>{RYTHME.serie.titre}</div>
          <div className="text-sm text-app-muted mt-1">
            {perfectSeries ? RYTHME.serie.parfaite : RYTHME.serie.scoreTotal(totalXp)}
          </div>
        </div>

        {/* Grille des 10 exercices */}
        <div className="bg-surface rounded-2xl p-3.5 mb-4">
          <div className="text-[10px] font-bold text-app-muted uppercase tracking-wider mb-2.5">
            {RYTHME.serie.detail}
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {medals.map((m, i) => (
              <div key={i} className="bg-surface-2 rounded-xl p-2 text-center">
                <div className="text-lg">{m}</div>
                <div className="text-[9px] text-app-muted mt-0.5">+{xpLog[i] ?? 0}</div>
              </div>
            ))}
          </div>
        </div>

        {/* XP total */}
        <div className="bg-surface rounded-2xl p-3.5 mb-4 flex justify-between items-center">
          <span className="text-sm text-app-muted">{RYTHME.serie.xpGagne}</span>
          <span className="text-xl font-black" style={{ color: '#4A6CF7' }}>+{totalXp} ⭐</span>
        </div>

        {/* Trophées et montée de rang : voir CelebrationLayer (affichage global). */}

        {isGuest && <GuestSignupBanner style={{ marginBottom: 14 }} />}

        <div className="flex gap-2.5 mt-2">
          <button onClick={onBack} className="flex-1 py-3.5 rounded-2xl cursor-pointer bg-surface-2 border border-app text-app-muted text-sm font-bold">
            {RYTHME.serie.retour}
          </button>
          <button onClick={onReplay} className="flex-[2] py-3.5 rounded-2xl cursor-pointer text-white text-sm font-bold border-none" style={{ background: 'linear-gradient(135deg,#4A6CF7,#8B5CF6)', boxShadow: '0 8px 32px rgba(74,108,247,0.4)' }}>
            {RYTHME.serie.rejouer}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Persistance réglages ─────────────────────────────────────────────────────
const SETTINGS_KEY = "rythm-settings-v1";
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

// ─── Tutorial ────────────────────────────────────────────────────────────────
export const ENABLE_TUTORIAL = true;   // true = activé (respecte la case « ne plus afficher ») | false = jamais
export const TUTORIAL_VERSION = "1";   // incrémenter force réaffichage (nouvelle clé de masquage)
// Clé localStorage : l'utilisateur a coché « ne plus afficher » → auto-lancement désactivé.
export const TUTO_HIDE_KEY = `rythm-tuto-hide-${TUTORIAL_VERSION}`;

const ACT_ICONS = {
  1: (
    /* Portée : 5 lignes + clé de sol + 2 notes centrées */
    <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
      {[16,21,26,31,36].map(y => (
        <line key={y} x1="6" y1={y} x2="50" y2={y} stroke="currentColor" strokeWidth="1" opacity="0.5"/>
      ))}
      <text x="6" y="33" fontSize="22" fill="currentColor" opacity="0.6" fontFamily="serif">𝄞</text>
      {/* Note 1 */}
      <ellipse cx="32" cy="31" rx="5" ry="3.5" fill="currentColor" transform="rotate(-15 32 31)"/>
      <line x1="36.5" y1="30" x2="36.5" y2="13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
      {/* Note 2 */}
      <ellipse cx="44" cy="26" rx="5" ry="3.5" fill="currentColor" transform="rotate(-15 44 26)"/>
      <line x1="48.5" y1="25" x2="48.5" y2="8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
    </svg>
  ),
  2: (
    <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
      <path d="M28 10C19.16 10 12 17.16 12 26s7.16 16 16 16 16-7.16 16-16-7.16-16-16-16z" stroke="currentColor" strokeWidth="2" fill="none"/>
      <path d="M21 23c0-3.87 3.13-7 7-7s7 3.13 7 7v7c0 3.87-3.13 7-7 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" fill="none"/>
      <line x1="28" y1="42" x2="28" y2="48" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
      <line x1="22" y1="48" x2="34" y2="48" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
    </svg>
  ),
  3: (
    <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
      <rect x="5" y="9" width="46" height="38" rx="5" stroke="currentColor" strokeWidth="2" fill="none"/>
      {/* 3 lignes internes de portée */}
      <line x1="5" y1="20" x2="51" y2="20" stroke="currentColor" strokeWidth="1" opacity="0.5"/>
      <line x1="5" y1="28" x2="51" y2="28" stroke="currentColor" strokeWidth="1" opacity="0.5"/>
      <line x1="5" y1="36" x2="51" y2="36" stroke="currentColor" strokeWidth="1" opacity="0.5"/>
      <ellipse cx="18" cy="36" rx="5" ry="3.5" fill="currentColor" transform="rotate(-15 18 36)"/>
      <line x1="22.5" y1="35" x2="22.5" y2="19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
      <ellipse cx="35" cy="32" rx="5" ry="3.5" fill="currentColor" transform="rotate(-15 35 32)"/>
      <line x1="39.5" y1="31" x2="39.5" y2="15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
    </svg>
  ),
  4: (
    <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
      <circle cx="28" cy="28" r="20" stroke="currentColor" strokeWidth="2.5" fill="none"/>
      <path d="M22 20l16 8-16 8V20z" fill="currentColor"/>
    </svg>
  ),
  5: (
    /* Cellules posées sur une portée + une cellule en cours de pose (flèche bas) */
    <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
      {[20,26,32,38,44].map(y => (
        <line key={y} x1="6" y1={y} x2="50" y2={y} stroke="currentColor" strokeWidth="1" opacity="0.4"/>
      ))}
      <rect x="9"  y="27" width="11" height="11" rx="3" fill="currentColor" opacity="0.85"/>
      <rect x="22" y="27" width="11" height="11" rx="3" fill="currentColor" opacity="0.85"/>
      <rect x="35" y="9"  width="11" height="11" rx="3" stroke="currentColor" strokeWidth="2" fill="none"/>
      <path d="M40.5 22 v5 m-3 -2.5 l3 3 l3 -3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
    </svg>
  ),
};

const ACT_SHORT = {
  1: RYTHME.activites[1].court,
  2: RYTHME.activites[2].court,
  3: RYTHME.activites[3].court,
  4: RYTHME.activites[4].court,
  5: RYTHME.activites[5].court,
};

// Consignes synthétiques affichées à l'arrivée sur chaque activité (overlay).
const CONSIGNES_RYTHME = {
  1: RYTHME.activites[1].consigne,
  2: RYTHME.activites[2].consigne,
  3: RYTHME.activites[3].consigne,
  4: RYTHME.activites[4].consigne,
  5: RYTHME.activites[5].consigne,
};
// L'avertissement sonore ne vit plus dans la consigne : il est porté par
// AvertissementSon, partagé par tous les modules à son (voir App.jsx).

// Icônes des sections de la popup d'explications des réglages — appariées aux
// textes de `RYTHME.reglagesExpl.sections` par la clé `cle`.
const REGLAGES_ICONS = {
  saisie: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none"/>
      <circle cx="12" cy="12" r="6.5"/>
      <circle cx="12" cy="12" r="10.5" strokeOpacity="0.4"/>
    </svg>
  ),
  tempo: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 21h10l-2-17h-6z"/>
      <line x1="12" y1="6" x2="16.5" y2="14"/>
      <line x1="6" y1="21" x2="18" y2="21"/>
    </svg>
  ),
  niveau: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <rect x="3"  y="14" width="4" height="7"  rx="1"/>
      <rect x="10" y="10" width="4" height="11" rx="1"/>
      <rect x="17" y="5"  width="4" height="16" rx="1"/>
    </svg>
  ),
  extreme: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z"/>
    </svg>
  ),
  revelation: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/>
      <circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none"/>
    </svg>
  ),
  boutons: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="3" y1="6"  x2="21" y2="6"/>
      <circle cx="9"  cy="6"  r="2.5" fill="currentColor" stroke="none"/>
      <line x1="3" y1="12" x2="21" y2="12"/>
      <circle cx="16" cy="12" r="2.5" fill="currentColor" stroke="none"/>
      <line x1="3" y1="18" x2="21" y2="18"/>
      <circle cx="11" cy="18" r="2.5" fill="currentColor" stroke="none"/>
    </svg>
  ),
};

// Sections de la popup d'explications avancées des réglages (depuis le bouton "?").
const REGLAGES_SECTIONS = RYTHME.reglagesExpl.sections.map(s => ({
  title: s.titre,
  body:  s.corps,
  icon:  REGLAGES_ICONS[s.cle],
}));

// Boutons de l'exercice détaillés dans la consigne d'arrivée (icônes identiques à l'UI).
const CONSIGNE_CONTROLS = {
  rhythmSound: { icon: "🔊", name: RYTHME.controles.rhythmSound.nom, desc: RYTHME.controles.rhythmSound.desc },
  flash: {
    icon: (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
        <path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z" fill="#4A6CF7" />
      </svg>
    ),
    name: RYTHME.controles.flash.nom,
    desc: RYTHME.controles.flash.desc,
  },
  tapSound: { icon: "🥁", name: RYTHME.controles.tapSound.nom, desc: RYTHME.controles.tapSound.desc },
};

const TUTO_TOTAL = RYTHME.tutoriel.slides.length;

function TutorialOverlay({ onDone, niveauOrder, activity: initActivity, inputMode: initInputMode }) {
  const [slide, setSlide] = useState(0);
  const { dark } = useTheme();
  const swipe = useSwipe({
    onSwipeLeft:  () => setSlide(s => Math.min(s + 1, TUTO_TOTAL - 1)),
    onSwipeRight: () => setSlide(s => Math.max(s - 1, 0)),
  });

  const [tutoActivity,  setTutoActivity]  = useState(initActivity || 1);
  const [tutoInputMode, setTutoInputMode] = useState(initInputMode || "tap");
  const [dontShow,      setDontShow]      = useState(false);
  const niveaux = niveauOrder.length > 0 ? niveauOrder : NIVEAUX;
  const [tutoNiveau, setTutoNiveau] = useState(niveaux[0] ?? null);

  const SLIDES = RYTHME.tutoriel.slides.map(s => ({ title: s.titre, body: s.corps }));

  const { title, body } = SLIDES[slide];

  /* ── Visuals inline ────────────────────────── */
  function renderVisual() {
    if (slide === 0) {
      return (
        <div style={{ display:'flex', flexDirection:'column', gap:8, width:280 }}>
          {[1,2,3,4,5].map(i => {
            const sel = tutoActivity === i;
            return (
              <div key={i} role="button" onClick={() => setTutoActivity(i)} style={{
                display:'flex', alignItems:'center', gap:12,
                background: sel ? 'rgba(74,108,247,0.18)' : (dark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)'),
                border: `2px solid ${sel ? '#4A6CF7' : (dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)')}`,
                borderRadius:14, padding:'10px 14px', cursor:'pointer',
                color: sel ? (dark ? '#fff' : '#111827') : (dark ? '#6b7280' : '#9ca3af'),
                transition:'all 0.15s',
              }}>
                <div style={{ color: sel ? '#4A6CF7' : (dark ? '#6b7280' : '#9ca3af'), flexShrink:0, width:36, height:36, display:'flex', alignItems:'center', justifyContent:'center', transform:'scale(0.64)', transformOrigin:'center' }}>{ACT_ICONS[i]}</div>
                <div>
                  <div style={{ fontSize:12, fontWeight:700 }}>{ACTIVITIES[i-1].label}</div>
                  <div style={{ fontSize:11, marginTop:2, fontWeight:500, color: sel ? (dark ? '#c4b5fd' : '#4A6CF7') : (dark ? '#9ca3af' : '#6b7280') }}>{ACT_SHORT[i]}</div>
                </div>
                {sel && <div style={{ marginLeft:'auto', width:10, height:10, borderRadius:5, background:'#4A6CF7', flexShrink:0 }}/>}
              </div>
            );
          })}
        </div>
      );
    }

    if (slide === 1) {
      const micColor = dark ? '#9ca3af' : '#6b7280';
      const tapSel = tutoInputMode === "tap";
      const micSel = tutoInputMode === "mic";
      return (
        <div style={{ display:'flex', gap:12, width:280 }}>
          <div role="button" onClick={() => setTutoInputMode("tap")} style={{
            flex:1, borderRadius:18, padding:'28px 12px', textAlign:'center', cursor:'pointer',
            background: tapSel ? 'rgba(74,108,247,0.18)' : (dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'),
            border: `2px solid ${tapSel ? '#4A6CF7' : (dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)')}`,
            transition:'all 0.15s',
          }}>
            <div style={{ fontSize:30, fontWeight:900, color: tapSel ? '#4A6CF7' : micColor, letterSpacing:2 }}>TAP</div>
            <div style={{ fontSize:12, fontWeight:500, color: tapSel ? (dark ? '#c4b5fd' : '#4A6CF7') : micColor, marginTop:8, lineHeight:1.4 }}>Touche l'écran au rythme</div>
          </div>
          <div role="button" onClick={() => setTutoInputMode("mic")} style={{
            flex:1, borderRadius:18, padding:'28px 12px', textAlign:'center', cursor:'pointer',
            background: micSel ? 'rgba(74,108,247,0.18)' : (dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'),
            border: `2px solid ${micSel ? '#4A6CF7' : (dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)')}`,
            transition:'all 0.15s',
          }}>
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" style={{ margin:'0 auto', display:'block' }}>
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" stroke={micSel ? '#4A6CF7' : micColor} strokeWidth="2" fill="none"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" stroke={micSel ? '#4A6CF7' : micColor} strokeWidth="2" strokeLinecap="round"/>
              <line x1="12" y1="19" x2="12" y2="23" stroke={micSel ? '#4A6CF7' : micColor} strokeWidth="2" strokeLinecap="round"/>
            </svg>
            <div style={{ fontSize:12, fontWeight:500, color: micSel ? (dark ? '#c4b5fd' : '#4A6CF7') : micColor, marginTop:8, lineHeight:1.4 }}>Chante, frappe dans tes mains ou joue à l'instrument</div>
          </div>
        </div>
      );
    }

    if (slide === 2) {
      return (
        <div style={{ display:'flex', flexWrap:'wrap', gap:8, justifyContent:'center', width:280 }}>
          {niveaux.map(lv => {
            const sel = tutoNiveau === lv;
            return (
              <div key={lv} role="button" onClick={() => setTutoNiveau(lv)} style={{
                padding:'10px 18px', borderRadius:24, fontSize:13, fontWeight:700, cursor:'pointer',
                background: sel ? '#4A6CF7' : (dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'),
                color: sel ? '#fff' : (dark ? '#9ca3af' : '#6b7280'),
                border: `2px solid ${sel ? '#4A6CF7' : 'transparent'}`,
                transition:'all 0.15s',
              }}>{lv}</div>
            );
          })}
        </div>
      );
    }

    return null;
  }

  return (
    <div {...swipe} style={{
      position:'fixed', inset:0, zIndex:100,
      background: dark ? '#030712' : '#f9fafb',
      color: dark ? '#f9fafb' : '#111827',
      display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'space-between',
      padding:'24px 20px 80px',
      overflowY:'auto',
    }}>
      {/* Top bar */}
      <div style={{ width:'100%', maxWidth:480, display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
        <div style={{ display:'flex', gap:6 }}>
          {Array.from({ length: TUTO_TOTAL }).map((_, i) => (
            <div key={i} style={{
              width: i===slide ? 20 : 7, height:7, borderRadius:4,
              background: i <= slide ? '#4A6CF7' : (dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.12)'),
              transition:'width 0.25s,background 0.25s',
            }}/>
          ))}
        </div>
        <button
          onClick={() => onDone(null, dontShow)}
          style={{ background:'none', border:'none', color: dark ? '#6b7280' : '#9ca3af', fontSize:13, fontWeight:700, cursor:'pointer', padding:'4px 8px' }}
        >{RYTHME.tutoriel.ignorer}</button>
      </div>

      {/* Visual */}
      <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', padding:'20px 0' }}>
        {renderVisual()}
      </div>

      {/* Text */}
      <div style={{ width:'100%', maxWidth:400, textAlign:'center', marginBottom:32 }}>
        <div style={{ fontSize:22, fontWeight:900, color: dark ? '#f9fafb' : '#111827', marginBottom:10 }}>{title}</div>
        <div style={{ fontSize:14, fontWeight:500, color: dark ? '#d1d5db' : '#374151', lineHeight:1.6 }}>{body}</div>
      </div>

      {/* Case « ne plus afficher » — désactive le lancement automatique du tutoriel */}
      <label
        onClick={() => setDontShow(v => !v)}
        style={{ width:'100%', maxWidth:400, display:'flex', alignItems:'center', justifyContent:'center', gap:8, marginBottom:14, cursor:'pointer', userSelect:'none' }}
      >
        <span style={{
          width:18, height:18, borderRadius:5, flexShrink:0,
          border:`2px solid ${dontShow ? '#4A6CF7' : (dark ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)')}`,
          background: dontShow ? '#4A6CF7' : 'transparent',
          display:'flex', alignItems:'center', justifyContent:'center', transition:'all 0.15s',
        }}>
          {dontShow && (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          )}
        </span>
        <span style={{ fontSize:13, fontWeight:600, color: dark ? '#9ca3af' : '#6b7280' }}>{RYTHME.tutoriel.nePlusAfficher}</span>
      </label>

      {/* Navigation */}
      <div style={{ width:'100%', maxWidth:400, display:'flex', gap:10 }}>
        {slide > 0 && (
          <button
            onClick={() => setSlide(s => s - 1)}
            style={{ flex:1, padding:'14px 0', borderRadius:16, border:'2px solid rgba(74,108,247,0.3)', background:'none', color:'#4A6CF7', fontSize:14, fontWeight:700, cursor:'pointer' }}
          >{RYTHME.tutoriel.precedent}</button>
        )}
        <button
          onClick={() => slide < TUTO_TOTAL - 1 ? setSlide(s => s + 1) : onDone({ activity: tutoActivity, inputMode: tutoInputMode, niveau: tutoNiveau }, dontShow)}
          style={{ flex:2, padding:'14px 0', borderRadius:16, border:'none', background:'linear-gradient(135deg,#4A6CF7,#8B5CF6)', color:'#fff', fontSize:15, fontWeight:900, cursor:'pointer', boxShadow:'0 8px 24px rgba(74,108,247,0.35)' }}
        >{slide < TUTO_TOTAL - 1 ? RYTHME.tutoriel.suivant : RYTHME.tutoriel.commencer}</button>
      </div>
    </div>
  );
}

// ─── Bandeau invité : incite à créer un compte pour sauvegarder la progression ──
// Affiché uniquement pour un invité (non connecté), aux moments de fin (résultats,
// fin de série). La progression est bien conservée en local, mais un compte la
// sécurise et la synchronise → argument d'incitation.
function GuestSignupBanner({ style }) {
  return (
    <Link to="/register" className="block w-full no-underline" style={style}>
      <div className="w-full rounded-2xl flex items-center gap-3" style={{
        background: 'linear-gradient(135deg, rgba(124,58,237,0.16), rgba(74,108,247,0.16))',
        border: '1px solid rgba(192,132,252,0.35)', padding: '12px 14px',
      }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#c084fc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
          <circle cx="9" cy="7" r="4"/>
          <line x1="19" y1="8" x2="19" y2="14"/>
          <line x1="22" y1="11" x2="16" y2="11"/>
        </svg>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text)' }}>{RYTHME.invite.texte}</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 1, lineHeight: 1.3 }}>{RYTHME.invite.sousTexte}</div>
        </div>
        <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 800, color: '#fff', background: '#7c3aed', borderRadius: 10, padding: '8px 12px', whiteSpace: 'nowrap' }}>
          {RYTHME.invite.cta}
        </span>
      </div>
    </Link>
  );
}

// ─── Composant principal ──────────────────────────────────────────────────────
export default function RythmApp() {
  const {
    formulaCatalog, niveauOrder, niveauFormulaIds,
    sheetId, sheetStatus, sheetError, setSheetId: _setSheetId, resetToDefault: _resetToDefault,
  } = useSheetData(
    { formulaCatalog: FORMULA_CATALOG, niveauOrder: NIVEAUX, niveauFormulaIds: NIVEAU_FORMULA_IDS },
    "/formules-rythme-template.csv"
  );

  const [currentPage,     setCurrentPage]     = useState("home");
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [openAccordion,   setOpenAccordion]   = useState("saisie");
  const [showTutorial,    setShowTutorial]    = useState(() => {
    if (!ENABLE_TUTORIAL) return false;
    return !localStorage.getItem(TUTO_HIDE_KEY); // masqué si l'utilisateur a coché « ne plus afficher »
  });
  const [showHelp,         setShowHelp]         = useState(false);
  const [showConsigne,     setShowConsigne]     = useState(false); // overlay consigne d'arrivée (home + revue depuis "?")
  const [consigneReviewing,setConsigneReviewing]= useState(false); // true = consigne ouverte pour relecture (depuis "?")
  const [showReglagesExpl, setShowReglagesExpl] = useState(false); // popup d'explications des réglages
  const [showMicCalib,     setShowMicCalib]     = useState(false); // modale calibration micro
  const [selectedFormulas,setSelectedFormulas] = useState(() => {
    const s = loadSettings();
    return s.selectedFormulas ? new Set(s.selectedFormulas) : DEFAULT_SELECTED;
  });
  // Groupes rythmiques actifs : binaire et/ou ternaire (jamais aucun). Défaut : binaire seul ;
  // réglages déjà sauvegardés sans ce champ → les deux (comportement antérieur).
  const [groupes, setGroupes] = useState(() => {
    const st = loadSettings();
    if (Array.isArray(st.groupes) && st.groupes.length > 0) return st.groupes;
    return st.selectedFormulas ? ["binary","ternary"] : DEFAULT_GROUPES;
  });
  const toggleGroupe = useCallback(g => {
    setGroupes(prev => {
      if (!prev.includes(g)) return [...prev, g];
      return prev.length > 1 ? prev.filter(x => x !== g) : prev; // au moins un groupe
    });
  }, []);
  const [activity,        setActivity]        = useState(1);

  // Tempo
  const [tempoMode,    setTempoMode]    = useState(() => loadSettings().tempoMode    ?? "fixed");
  const [bpmFixed,     setBpmFixed]     = useState(() => loadSettings().bpmFixed     ?? 60);
  const [readUnit,     setReadUnit]     = useState(() => loadSettings().readUnit     ?? "noire"); // unité de lecture : noire | blanche | croche
  const [bpmMin,       setBpmMin]       = useState(() => loadSettings().bpmMin       ?? 50);
  const [bpmMax,       setBpmMax]       = useState(() => loadSettings().bpmMax       ?? 90);
  const [sessionBpm,   setSessionBpm]   = useState(80);

  // Bonus révélation
  const [revealBeat,   setRevealBeat]   = useState(() => loadSettings().revealBeat ?? 1);

  // Phase de jeu
  const [phase,        setPhase]        = useState("idle");
  const [pattern,      setPattern]      = useState(null);
  const [tieRandomRoll, setTieRandomRoll] = useState(0); // tirage lié/pointé par exercice (Phase C, N+1+)
  const [countdownN,   setCountdownN]   = useState(1);
  const [revealed,     setRevealed]     = useState(false);
  const [activeIdx,    setActiveIdx]    = useState(-1);
  const [tapTimes,     setTapTimes]     = useState([]);
  const [scores,       setScores]       = useState([]);
  const [totalPts,     setTotalPts]     = useState(0);
  const [earnedPts,    setEarnedPts]    = useState(0);
  const [tapFlash,     setTapFlash]     = useState(false);
  const [beatFlash,    setBeatFlash]    = useState(false);
  // flashMetroState : 0=OFF, 1=FLASH only, 2=SOUND only, 3=BOTH
  const [flashMetroState, setFlashMetroState] = useState(3); // défaut : les deux
  const flashBorderOn = flashMetroState === 1 || flashMetroState === 3;
  const metroSoundOn  = flashMetroState === 2 || flashMetroState === 3;
  const [retryMode, setRetryMode] = useState(false);
  const retryModeRef = useRef(false); // Lecture synchrone (évite closure stale dans startGame)
  const replayPatternRef = useRef(null); // Pattern à rejouer (Rejouer) — source de vérité immunisée timing/closure
  const [beatStrong,   setBeatStrong]   = useState(false);
  const [metroDotFlash,setMetroDotFlash]= useState(false);
  const [flashOffsetMs,   setFlashOffsetMs]   = useState(() => loadSettings().flashOffsetMs ?? -20);
  const [tapAnalysis,     setTapAnalysis]     = useState(null);
  // Défaut OFF : en activité 1 le rythme est écrit sur la portée, l'entendre en
  // plus revient à donner la réponse. L'élève peut le rallumer en un tap.
  const [rhythmSoundOn, setRhythmSoundOn] = useState(false);
  const [tapSoundOn,    setTapSoundOn]    = useState(true);
  // Presets sons : 0=standard, 1=doux, 2=grave/aigu selon type
  const [metroSoundPreset, setMetroSoundPreset] = useState(0);
  const [subdivisionSoundPreset, setSubdivisionSoundPreset] = useState(0);
  const [tapSoundPreset, setTapSoundPreset] = useState(0);
  const rhythmSoundRef = useRef(true);
  const tapSoundRef    = useRef(true);
  const flashBorderRef = useRef(true);
  const metroSoundRef  = useRef(true);
  const inputModeRef   = useRef("tap");
  rhythmSoundRef.current = rhythmSoundOn;
  tapSoundRef.current    = tapSoundOn;
  flashBorderRef.current = flashBorderOn;
  metroSoundRef.current  = metroSoundOn;

  // Mode Extrême act 1 : rythme + flash off → score x2
  const [extremeAnimOn, setExtremeAnimOn] = useState(false);
  const [scoreWasExtreme, setScoreWasExtreme] = useState(false);  // mode Extrême figé au calcul du score
  const extremeMode = activity === 1 && !rhythmSoundOn && !flashBorderOn;
  useEffect(() => {
    if (!extremeMode) return;
    setExtremeAnimOn(true);
    const t = setTimeout(() => setExtremeAnimOn(false), 1600);
    return () => clearTimeout(t);
  }, [extremeMode]);

  // Act 3/4 : nombre de propositions par ligne selon orientation (portrait=1, paysage=2)
  // matchMedia = fiable au changement d'orientation (innerWidth peut être périmé sur orientationchange)
  const [choiceCols, setChoiceCols] = useState(
    typeof window !== "undefined" && window.matchMedia("(orientation: landscape)").matches ? 2 : 1
  );
  useEffect(() => {
    const mq = window.matchMedia("(orientation: landscape)");
    const update = () => setChoiceCols(mq.matches ? 2 : 1);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Act 3 & 4
  const [choices,     setChoices]     = useState([]);
  const [correctIdx,  setCorrectIdx]  = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(null);
  const [pendingIdx,  setPendingIdx]  = useState(null);
  const [act4CountN,  setAct4CountN]  = useState(null);
  const [replayIdx,   setReplayIdx]   = useState(-1); // act 3/4 results : portée en cours de réécoute (flash localisé)
  const [targetFlash, setTargetFlash] = useState(false); // act 4 : flash overlay sur la portée principale (déterministe)
  const [act34Error,  setAct34Error]  = useState(null); // act 3/4 : génération distracteurs impossible
  const [act5Palette, setAct5Palette] = useState([]);   // act 5 : cellules (formules) proposées
  const [act5Placed,  setAct5Placed]  = useState([]);   // act 5 : cellules posées par l'élève (séquence)
  const [act5Invalid, setAct5Invalid] = useState(false);// act 5 : mesure non conforme à la validation
  const [act5CountN,  setAct5CountN]  = useState(null); // act 5 : décompte avant lecture (3, 4)

  // Série de 10
  const [seriesMode,   setSeriesMode]   = useState(false);
  const [seriesIdx,    setSeriesIdx]    = useState(0);
  const [seriesXpLog,  setSeriesXpLog]  = useState([]);
  const [seriesMedals, setSeriesMedals] = useState([]);
  const seriesBaseBpmRef               = useRef(null);
  const seriesIdxRef                   = useRef(0);
  // Résultat addSession (trophées + montée de rang XP) — affiché dans series-end
  const [seriesResult, setSeriesResult] = useState(null);

  // Microphone
  const [inputMode,    setInputMode]    = useState(() => loadSettings().inputMode ?? "tap"); // "tap" | "mic"
  inputModeRef.current = inputMode; // sync (gate du beep métronome en mode micro)
  const [micActive,    setMicActive]    = useState(false);
  const [micLevel,     setMicLevel]     = useState(0);
  const [micThreshold, setMicThreshold] = useState(0.05);
  const [micError,     setMicError]     = useState("");
  const [expandedBadge, setExpandedBadge] = useState(null);

  const pointerDownPosRef = useRef(null);
  const startRef       = useRef(null);
  const playStartRef   = useRef(null); // heure absolue estimée du début du jeu
  const tidsRef        = useRef([]);
  const audioTidsRef   = useRef([]);
  const rafRef         = useRef(null);
  const audioCtxRef    = useRef(null);
  const tapTimesRef    = useRef([]);
  tapTimesRef.current  = tapTimes;

  const micStreamRef   = useRef(null);
  const micAnalyserRef = useRef(null);
  const micRafRef      = useRef(null);
  const pendingTutoStartRef = useRef(false);
  const lastOnsetRef   = useRef(0);
  const micArmedRef    = useRef(true); // hystérésis : prêt à détecter un onset (revenu au silence)

  const userSheetLoadRef = useRef(false);
  const setSheetId = useCallback((raw) => {
    userSheetLoadRef.current = true;
    _setSheetId(raw);
  }, [_setSheetId]);
  const resetToDefault = useCallback(() => {
    userSheetLoadRef.current = true;
    _resetToDefault();
  }, [_resetToDefault]);

  const { addSession, pointsDuJour, pointsJournee, rattrapage } = useProgressFirebase();
  const { user } = useAuth();
  const isGuest = !user; // non connecté → progression locale + incitation à créer un compte

  const handleTutorialDone = (selections, dontShow) => {
    if (dontShow) {
      try { localStorage.setItem(TUTO_HIDE_KEY, "1"); } catch {}
    }
    setShowTutorial(false);
    if (!selections) return; // "Ignorer"
    const { activity: a, inputMode: im, niveau: lv } = selections;
    setActivity(a);
    if (im === "mic") { setInputMode("mic"); startMic(); }
    else { setInputMode("tap"); stopMic(); }
    if (lv) selectNiveau(lv);
    pendingTutoStartRef.current = true; // startSession fires after next render (fresh closures)
  };

  // Son rythme toujours actif pour act 2/3/4 (essentiel à l'écoute)
  useEffect(() => {
    if (activity >= 2) setRhythmSoundOn(true);
  }, [activity]);

  // ── Persistance réglages ──────────────────────────────────────────────────
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        selectedFormulas: [...selectedFormulas],
        groupes,
        tempoMode, bpmFixed, bpmMin, bpmMax,
        revealBeat, inputMode, flashOffsetMs, readUnit,
      }));
    } catch {}
  }, [selectedFormulas, groupes, tempoMode, bpmFixed, bpmMin, bpmMax, revealBeat, inputMode, flashOffsetMs, readUnit]);

  // ── Gestion formules / niveaux ─────────────────────────────────────────────
  const toggleFormula = useCallback(id => {
    setSelectedFormulas(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  // Reset formules seulement si l'utilisateur a chargé un sheet manuellement
  useEffect(() => {
    if (!userSheetLoadRef.current) return;
    userSheetLoadRef.current = false;
    if (niveauOrder.length > 0) {
      setSelectedFormulas(new Set(niveauFormulaIds[niveauOrder[0]] ?? []));
    }
  }, [formulaCatalog]); // eslint-disable-line react-hooks/exhaustive-deps

  // Efface l'erreur de génération act 3/4 dès que la sélection ou l'activité change.
  useEffect(() => { setAct34Error(null); }, [selectedFormulas, activity]);

  // Sélectionne toutes les formules de C1/1 jusqu'au niveau cliqué (cumulatif)
  const selectNiveau = useCallback(niveau => {
    const ids = new Set();
    for (const lv of niveauOrder) {
      (niveauFormulaIds[lv] ?? []).forEach(id => ids.add(id));
      if (lv === niveau) break;
    }
    setSelectedFormulas(ids);
  }, [niveauOrder, niveauFormulaIds]);

  // ── Audio ──────────────────────────────────────────────────────────────────
  const getCtx = useCallback(() => {
    if (!audioCtxRef.current)
      audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtxRef.current;
  }, []);

  // Métronome — clic sec, sine. Presets : 0=standard (1000/700), 1=doux (800/500), 2=grave (600/400).
  const beep = useCallback((strong = false, forced = false) => {
    // Métronome : indépendant du son de l'exemple (rhythmSoundRef) — gate sur le toggle métronome.
    if (!forced && !metroSoundRef.current) return;
    // En mode micro : couper le son du métronome (le HP polluerait la détection) — flash conservé.
    if (!forced && inputModeRef.current === "mic") return;
    try {
      const ac = getCtx();
      const [freqStrong, freqWeak] = [
        [1000, 700],   // standard
        [800, 500],    // doux
        [600, 400],    // grave
      ][metroSoundPreset];
      const o  = ac.createOscillator(), g = ac.createGain();
      o.connect(g); g.connect(busMaitre(ac));
      o.frequency.value = strong ? freqStrong : freqWeak;
      g.gain.setValueAtTime(0.25, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.07);
      o.start(ac.currentTime); o.stop(ac.currentTime + 0.08);
    } catch(_) {}
  }, [getCtx, metroSoundPreset]);

  // Son du décompte décomposé. Presets : 0=standard (600/950), 1=doux (700/800), 2=aigu (800/1100).
  // Paramètre forced = ignore rhythmSoundRef (pour count-in en mode extrême).
  const countBeep = useCallback((onBeat, forced = false) => {
    if (!forced && !rhythmSoundRef.current) return;
    try {
      const ac = getCtx();
      const [freqOn, freqOff] = [
        [600, 950],    // standard : grave/aigu
        [700, 800],    // doux : moins de contraste
        [800, 1100],   // aigu : plus de contraste
      ][subdivisionSoundPreset];
      const o  = ac.createOscillator(), g = ac.createGain();
      o.connect(g); g.connect(busMaitre(ac));
      o.frequency.value = onBeat ? freqOn : freqOff;
      g.gain.setValueAtTime(onBeat ? 0.28 : 0.16, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.06);
      o.start(ac.currentTime); o.stop(ac.currentTime + 0.07);
    } catch(_) {}
  }, [getCtx, subdivisionSoundPreset]);

  // Note du rythme — triangle chaud, plus long
  const rhythmBeep = useCallback((strong = false, forced = false, volMult = 1) => {
    if (!forced && !rhythmSoundRef.current) return;
    try {
      const ac = getCtx();
      const o  = ac.createOscillator(), g = ac.createGain();
      o.type = 'triangle';
      o.connect(g); g.connect(busMaitre(ac));
      o.frequency.value = strong ? 440 : 330;
      g.gain.setValueAtTime(0.3 * volMult, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.14);
      o.start(ac.currentTime); o.stop(ac.currentTime + 0.15);
    } catch(_) {}
  }, [getCtx]);

  // Note du rythme TENUE — résonne ~durée de la note (act 3/4) : distingue
  // une note tenue d'une attaque+silence à l'oreille (essentiel pour holdRestSwap).
  const rhythmSustain = useCallback((durMs, forced = false, volMult = 1) => {
    if (!forced && !rhythmSoundRef.current) return;
    try {
      const ac = getCtx();
      const o  = ac.createOscillator(), g = ac.createGain();
      o.type = 'triangle';
      o.connect(g); g.connect(busMaitre(ac));
      o.frequency.value = 330;
      const t   = ac.currentTime;
      const dur = Math.max(0.1, durMs / 1000);
      const peak = 0.3 * volMult;
      // Decay DOUX sur toute la note : le son reste présent (~65% de la crête) jusqu'à la
      // fin → la LONGUEUR est perceptible (distingue blanche de noire). Puis extinction
      // rapide sur les 70 derniers ms → silence net pendant un éventuel soupir suivant
      // (distingue noire+demi-soupir de noire pointée). Le gap est porté par le *0.85
      // appliqué à la durée dans playPatternAudio.
      // Decay MARQUÉ progressif : crête → descente continue et audible jusqu'à ~22% en fin
      // de note (on ENTEND la note décroître), puis extinction rapide sur les derniers ms
      // → silence net pour un éventuel soupir. La longueur reste perceptible (blanche > noire)
      // car la descente est étalée sur toute la durée.
      const rel = Math.min(0.06, dur * 0.3);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.008);              // attaque
      g.gain.exponentialRampToValueAtTime(peak * 0.22, t + dur - rel);   // decay marqué
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);             // extinction rapide
      o.start(t); o.stop(t + dur + 0.02);
    } catch(_) {}
  }, [getCtx]);

  // Confirmation tap — bruit court et sec. Presets : 0=standard (criard), 1=doux (grave), 2=très grave.
  const tapBeep = useCallback((forced = false) => {
    if (!forced && !tapSoundRef.current) return;
    try {
      const ac = getCtx();
      const preset = tapSoundPreset;
      const [durMs, freq, gain] = [
        [40, 1200, 0.3],   // standard — criard, 40ms
        [60, 900, 0.25],   // doux — 900Hz + decay lent (60ms)
        [50, 600, 0.28],   // grave — 600Hz profond
      ][preset];

      if (preset === 0) {
        // Standard : bruit blanc criard
        const frames = Math.floor(ac.sampleRate * durMs / 1000);
        const buf = ac.createBuffer(1, frames, ac.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < frames; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / frames, 2);
        const src = ac.createBufferSource();
        src.buffer = buf;
        const g = ac.createGain();
        g.gain.setValueAtTime(gain, ac.currentTime);
        src.connect(g); g.connect(busMaitre(ac));
        src.start(ac.currentTime);
      } else {
        // Presets 1 & 2 : sinusoïde avec decay
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine';
        o.connect(g); g.connect(busMaitre(ac));
        o.frequency.value = freq;
        g.gain.setValueAtTime(gain, ac.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + durMs / 1000);
        o.start(ac.currentTime);
        o.stop(ac.currentTime + durMs / 1000);
      }
    } catch(_) {}
  }, [getCtx, tapSoundPreset]);

  const replayTaps = useCallback(() => {
    audioTidsRef.current.forEach(clearTimeout);
    audioTidsRef.current = [];
    // Correction tempo/décalage : si fit dispo, remappe chaque tap u_i → (u_i - b)·beatMs/a
    // pour rejouer la version débarrassée du décalage et du biais de tempo.
    let corrected = tapTimes;
    const fit = tapAnalysis?.fit;
    const tgt = tapAnalysis?.targetBeatMs;
    if (fit && tgt && fit.a > 0) {
      corrected = tapTimes.map(t => (t - fit.b) * (tgt / fit.a));
    }
    const minT = Math.min(0, ...corrected);
    corrected.forEach(t => {
      const delay = Math.max(0, t - minT);
      const id = setTimeout(() => tapBeep(true), delay);
      audioTidsRef.current.push(id);
    });
    if (pattern && sessionBpm) {
      const beatMs = 60000 / sessionBpm;
      const { totalMs } = toTimestamps(pattern.figs, sessionBpm, pattern.timeSig);
      const nBeats = Math.round(totalMs / beatMs);
      for (let k = 0; k < nBeats; k++) {
        const id = setTimeout(() => {
          setBeatStrong(k === 0);
          setBeatFlash(true);
          setTimeout(() => setBeatFlash(false), k === 0 ? 160 : 110);
        }, k * beatMs);
        audioTidsRef.current.push(id);
      }
    }
  }, [tapTimes, tapBeep, pattern, sessionBpm, tapAnalysis]);

  // Métro count-in : son couplé au toggle "Flash" (les deux portent le repère tempo).
  // Désactiver Flash → métro silencieux + bordure non clignotante (cohérence audio/visuel).
  const pulse = useCallback((strong = false) => {
    if (metroSoundRef.current) beep(strong);
    setBeatStrong(strong);
    setBeatFlash(true);
    setTimeout(() => setBeatFlash(false), strong ? 160 : 110);
  }, [beep]);

  const rhythmPulse = useCallback((strong = false, volMult = 1) => {
    rhythmBeep(strong, false, volMult);
    setBeatStrong(strong);
    setBeatFlash(true);
    setTimeout(() => setBeatFlash(false), strong ? 160 : 110);
  }, [rhythmBeep]);

  // ── Microphone ─────────────────────────────────────────────────────────────
  // Reprend l'AudioContext suspendu (verrouillage device / passage en arrière-plan).
  // Si contexte fermé (closed), recréer — sinon resume sur suspended.
  const resumeAudio = useCallback(async () => {
    try {
      const ac = audioCtxRef.current;
      if (!ac) return;
      if (ac.state === "closed") {
        audioCtxRef.current = null; // Force recréation au prochain getCtx()
      } else if (ac.state === "suspended") {
        await ac.resume();
      }
    } catch (_) { /* ignore */ }
  }, []);

  const startMic = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micStreamRef.current = stream;
      const ac = getCtx();
      const source = ac.createMediaStreamSource(stream);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      micAnalyserRef.current = analyser;
      setMicActive(true);
      setMicError("");
    } catch (e) {
      setMicError(e.message ?? RYTHME.erreurs.microRefuse);
      setInputMode("tap");
    }
  }, [getCtx]);

  const stopMic = useCallback(() => {
    cancelAnimationFrame(micRafRef.current);
    micStreamRef.current?.getTracks().forEach(t => t.stop());
    micStreamRef.current = null;
    micAnalyserRef.current = null;
    setMicActive(false);
    setMicLevel(0);
  }, []);

  // Garantit un micro vivant : résume l'audio context puis re-acquiert le flux si
  // les pistes sont mortes (cas typique après verrouillage device / sortie d'appli).
  const ensureMicAlive = useCallback(async () => {
    await resumeAudio();
    const tracks = micStreamRef.current?.getTracks?.() ?? [];
    const alive  = tracks.length > 0 && tracks.every(t => t.readyState === "live");
    if (alive) return;
    try { micStreamRef.current?.getTracks?.().forEach(t => t.stop()); } catch (_) {}
    micStreamRef.current   = null;
    micAnalyserRef.current = null;
    await startMic();
  }, [resumeAudio, startMic]);

  // Retour au premier plan (déverrouillage device / retour sur l'onglet) :
  // ré-active l'AudioContext et ré-acquiert le micro si nécessaire.
  useEffect(() => {
    const onVisible = async () => {
      if (document.visibilityState !== "visible") return;
      await resumeAudio();
      if (inputMode === "mic") await ensureMicAlive();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [inputMode, resumeAudio, ensureMicAlive]);

  // ── Entraînement en boucle (act 1/2, phase "practice") ─────────────────────
  const loopingRef = useRef(false);   // pilote le tick audio en boucle
  const loopTidRef = useRef(null);    // timer de relance de la boucle
  const resultsScoredRef = useRef(false); // garde-fou : ne scorer/compter qu'une fois par exercice
  // Act 2 : le rythme écrit est FLOUTÉ par défaut à la correction (et en boucle) pour permettre
  // de rejouer sans l'avoir lu. « Afficher » le révèle définitivement pour l'exercice courant.
  const [scoreRevealed, setScoreRevealed] = useState(false);

  // ── Helpers ────────────────────────────────────────────────────────────────
  const clearTids = () => { tidsRef.current.forEach(clearTimeout); tidsRef.current = []; };
  const tid       = (fn, ms) => { const id = setTimeout(fn, ms); tidsRef.current.push(id); return id; };


  // Niveau (cycle) actif dérivé de la sélection — partagé par le décompte (A2) et les liaisons (C).
  const activeNiveau = useMemo(
    () => deriveNiveau(selectedFormulas, niveauOrder, niveauFormulaIds),
    [selectedFormulas, niveauOrder, niveauFormulaIds]
  );
  // Décomposition du décompte autorisée uniquement pour le TERNAIRE en cycle C1.
  // Binaire : jamais décomposé. Ternaire C2/C3 : jamais décomposé.
  const ternaryDecompAllowed = activeNiveau.startsWith("C1");

  // Map inverse id → niveau d'introduction (pour la règle liaison/pointé — Phase C).
  const idToNiveau = useMemo(() => {
    const m = {};
    for (const lv of niveauOrder) for (const id of (niveauFormulaIds[lv] ?? [])) m[id] = lv;
    return m;
  }, [niveauOrder, niveauFormulaIds]);

  // Notation LIÉE (vs pointée) pour le pattern courant : une note pointée-à-cheval (binaire
  // qd/hd). Règle : niveau d'intro N → toujours LIÉ ; niveau > N → tirage aléatoire lié/pointé
  // par exercice (`tieRandomRoll`, stable sur les 4 choix act 3/4). NOTATION seule —
  // audio/scoring inchangés. Passé identiquement à toutes les portées de l'exercice.
  const tieAcrossBeat = useMemo(() => {
    if (!pattern?.formulaSlots) return false;
    const activeIdx = niveauOrder.indexOf(activeNiveau);
    return pattern.formulaSlots.some(({ formula }) => {
      if (!formula || formula.group !== "binary") return false;
      if (!formula.figs?.some(f => !f.rest && (f.dur === "qd" || f.dur === "hd"))) return false;
      const introIdx = niveauOrder.indexOf(idToNiveau[formula.id]);
      if (introIdx < 0 || activeIdx < introIdx) return false;
      if (activeIdx === introIdx) return true;   // niveau d'intro → toujours lié
      return tieRandomRoll < 0.5;                // N+1 et au-delà → aléatoire lié/pointé
    });
  }, [pattern, activeNiveau, niveauOrder, idToNiveau, tieRandomRoll]);

  // Décompte : en ternaire C1, temps 1 & 2 DÉCOMPOSÉS (3 subdivisions — on-beat grave fort +
  // flash, off-beats aigu plus faible), temps 3 & 4 SEULS. Binaire et ternaire ≥ C2 : aucune
  // décomposition (temps seuls sur les 4).
  // `beatNum` = numéro du temps annoncé (1..4) → pilote la décomposition.
  // `forced` = ignore metroSoundRef (pour count-in en mode extrême).
  // Count-in TOUJOURS flash + son, indépendant du toggle global.
  const pulseCountdown = (strong, timeSig, beatMs, beatNum = 1, forced = false) => {
    countBeep(true, true); // Forcer son=true (count-in toujours)
    setBeatStrong(strong);
    setBeatFlash(true); // Forcer flash=true (count-in toujours)
    setTimeout(() => setBeatFlash(false), strong ? 160 : 110);
    if (beatNum > 2) return; // temps 3 & 4 : on-beat seul, pas de subdivisions
    const isTernary = ["12/8", "6/8", "9/8"].includes(timeSig);
    if (!isTernary) return;              // binaire : jamais décomposé
    if (!ternaryDecompAllowed) return;   // ternaire hors C1 : jamais décomposé
    const subs = 3;
    const subMs = beatMs / subs;
    for (let k = 1; k < subs; k++) {
      tid(() => { countBeep(false, true); }, k * subMs); // Forcer son=true (count-in)
    }
  };

  // sustain=true : lecture tenue (chaque note résonne ~sa durée) — act 3/4.
  const playPatternAudio = useCallback((pat, bpmVal, delayMs = 0, forced = false, sustain = false, softBeats = false, metro = false) => {
    audioTidsRef.current.forEach(clearTimeout);
    audioTidsRef.current = [];
    const { timestamps, totalMs } = toTimestamps(pat.figs, bpmVal, pat.timeSig);
    const isCompound = ["12/8", "6/8", "9/8"].includes(pat.timeSig);
    const quarterMs  = isCompound ? (60000 / bpmVal) / 1.5 : 60000 / bpmVal;
    const beatMs = 60000 / bpmVal;
    pat.figs.forEach((fig, i) => {
      if (!fig.rest) {
        const vol = beatVolMult(pat.timeSig, timestamps[i], beatMs, softBeats);
        const id = sustain
          ? setTimeout(() => rhythmSustain(figDur(fig) * quarterMs * 0.85, forced, vol), delayMs + timestamps[i])
          : setTimeout(() => rhythmBeep(false, forced, vol), delayMs + timestamps[i]);
        audioTidsRef.current.push(id);
      }
    });
    const nBeats = Math.round(totalMs / beatMs);
    for (let k = 0; k < nBeats; k++) {
      const id = setTimeout(() => {
        setBeatStrong(k === 0);
        setBeatFlash(true);
        setTimeout(() => setBeatFlash(false), k === 0 ? 160 : 110);
        if (metro && metroSoundRef.current) beep(k === 0);
      }, delayMs + k * beatMs);
      audioTidsRef.current.push(id);
    }
  }, [rhythmBeep, rhythmSustain, beep]);

  // Arrête la lecture en boucle : coupe le timer de relance + l'audio en cours.
  const stopLoop = useCallback(() => {
    loopingRef.current = false;
    if (loopTidRef.current) { clearTimeout(loopTidRef.current); loopTidRef.current = null; }
    audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
    setBeatFlash(false);
  }, []);

  // Lecture en boucle sans couture de la cellule : son exemple FORCÉ, flash/métro selon réglages.
  // La relance s'enchaîne à totalMs (4e temps → 1er temps) tant que loopingRef est vrai.
  const startLoop = useCallback((pat) => {
    if (!pat || !sessionBpm) return;
    const { totalMs } = toTimestamps(pat.figs, sessionBpm, pat.timeSig);
    loopingRef.current = true;
    const tick = () => {
      if (!loopingRef.current) return;
      playPatternAudio(pat, sessionBpm, 0, true, false, false, true);
      loopTidRef.current = setTimeout(tick, totalMs);
    };
    tick();
  }, [sessionBpm, playPatternAudio]);

  // Entraînement en boucle (act 1/2) : quitte les résultats pour une phase "practice"
  // où l'élève réentend la cellule en boucle et peut la reproduire dans la zone de frappe
  // (aucun score, aucun enregistrement). Stop → retour aux résultats intacts.
  const startPractice = useCallback((pat) => {
    if (!pat) return;
    setExpandedBadge(null);
    setRevealed(true);
    setPhase("practice");
    startLoop(pat);
  }, [startLoop]);

  const stopPractice = useCallback(() => {
    stopLoop();
    setPhase("results");
  }, [stopLoop]);

  // Frappe pendant l'entraînement : simple retour sonore/visuel, sans scoring ni enregistrement.
  const practiceTap = useCallback(() => {
    tapBeep();
    setTapFlash(true);
    setTimeout(() => setTapFlash(false), 80);
  }, [tapBeep]);

  const randomPattern = useCallback(() => {
    const pool = formulaCatalog.filter(f => selectedFormulas.has(f.id) && groupes.includes(f.group));
    if (pool.length === 0) return { timeSig:"4/4", name:"Noire × 4", figs:[q,q,q,q] };
    const hasBinary  = pool.some(f => f.group === "binary");
    const hasTernary = pool.some(f => f.group === "ternary");
    let timeSig = "4/4";
    if (hasBinary && hasTernary) timeSig = Math.random() < BINARY_PROBABILITY ? "4/4" : "12/8";
    else if (hasTernary)         timeSig = "12/8";
    const c11 = deriveNiveau(selectedFormulas, niveauOrder, niveauFormulaIds) === "C1/1";
    return generateMeasure(timeSig, pool, c11);
  }, [selectedFormulas, groupes, formulaCatalog, niveauOrder, niveauFormulaIds]);

  const actualBpm = useCallback(() => {
    if (tempoMode === "fixed") return bpmFixed;
    const lo   = Math.min(bpmMin, bpmMax);
    const hi   = Math.max(bpmMin, bpmMax);
    const rand = lo + Math.random() * (hi - lo);
    return TEMPI.reduce((prev, cur) =>
      Math.abs(cur - rand) < Math.abs(prev - rand) ? cur : prev, TEMPI[0]);
  }, [tempoMode, bpmFixed, bpmMin, bpmMax]);

  // ── Démarrage ─────────────────────────────────────────────────────────────
  // reusePattern : pattern explicite à rejouer (Rejouer) — évite tout stale de closure.
  const startGame = useCallback((reusePattern = null) => {
    // Coupe un éventuel entraînement en boucle (Rejouer / Suivant / série).
    loopingRef.current = false;
    if (loopTidRef.current) { clearTimeout(loopTidRef.current); loopTidRef.current = null; }
    resultsScoredRef.current = false; // nouvel exercice → autorise un scoring
    setScoreRevealed(false);          // act 2 : re-flouter le rythme écrit à chaque exercice/Rejouer
    clearTids();
    audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
    cancelAnimationFrame(rafRef.current);
    // Rejouer : priorité au ref (immunisé timing), puis argument, sinon nouveau pattern.
    // Le ref est consommé une seule fois (remis à null) pour ne pas figer les exercices suivants.
    const forced = replayPatternRef.current ?? reusePattern;
    replayPatternRef.current = null;
    const pat  = forced ?? randomPattern();
    // Tirage lié/pointé : uniquement pour un NOUVEAU pattern (le rejeu garde la même écriture).
    if (!forced) setTieRandomRoll(Math.random());
    // En mode série : BPM de base + ramp +5 tous les 3 exercices
    const bpm  = seriesBaseBpmRef.current !== null
      ? seriesBaseBpmRef.current + Math.floor(seriesIdxRef.current / 3) * 5
      : actualBpm();
    const beatMs = 60000 / bpm;
    const { timestamps, totalMs } = toTimestamps(pat.figs, bpm, pat.timeSig);

    // ── Activité 5 : écoute puis reconstitue par tap-to-place ──────────────
    if (activity === 5) {
      const { palette } = buildPalette({
        solution: pat, selectedFormulas, formulaCatalog, niveauOrder, niveauFormulaIds,
      });
      setPattern(pat); setSessionBpm(bpm);
      setAct5Palette(palette); setAct5Placed([]); setAct5Invalid(false);
      setScores([]); setEarnedPts(0); setActiveIdx(-1);
      setSelectedIdx(null); setRevealed(false);
      setPhase("building");
      // Décompte beats 3 & 4 (flash bordure) puis lecture tenue (flash sur chaque temps)
      setAct5CountN(3); pulseCountdown(false, pat.timeSig, beatMs, 3);
      tid(() => { setAct5CountN(4); pulseCountdown(false, pat.timeSig, beatMs, 4); }, beatMs);
      tid(() => { setAct5CountN(null); playPatternAudio(pat, bpm, 0, false, true, true); }, 2 * beatMs);
      return;
    }

    // ── Activités 3 & 4 : choix parmi 4 (3 en dernier recours) ──────────
    if (activity === 3 || activity === 4) {
      const niveau = deriveNiveau(selectedFormulas, niveauOrder, niveauFormulaIds);
      const res    = generateDistractorSet(pat, { selectedFormulas, formulaCatalog, niveau });
      if (res.blocked) {
        // Génération impossible (sélection trop pauvre) → blocage propre, pas de jeu.
        setAct34Error(RYTHME.erreurs.figuresInsuffisantes);
        setPhase("idle"); setPattern(null);
        return;
      }
      setAct34Error(null);
      const shuffled = shuffle([pat, ...res.distractors]);
      const corrIdx  = shuffled.indexOf(pat);
      setPattern(pat); setSessionBpm(bpm);
      setChoices(shuffled); setCorrectIdx(corrIdx);
      setSelectedIdx(null); setPendingIdx(null); setAct4CountN(null);
      setScores([]); setEarnedPts(0); setActiveIdx(-1);
      setRevealed(activity === 4);
      if (activity === 3) {
        // Décompte 3,4 puis lecture audio (tenue)
        setPhase("countdown"); setCountdownN(3);
        pulseCountdown(false, pat.timeSig, beatMs, 3);
        tid(() => { setCountdownN(4); pulseCountdown(false, pat.timeSig, beatMs, 4); }, beatMs);
        tid(() => {
          setPhase("playing");
          playPatternAudio(pat, bpm, 0, false, true, true);
          // Flash bordures + tick métro sur chaque beat (coordonnés via flashBorderRef)
          for (let k = 0; k < 4; k++) {
            tid(() => {
              setBeatFlash(true);
              setTimeout(() => setBeatFlash(false), 110);
              if (metroSoundRef.current) beep(false);
            }, k * beatMs);
          }
        }, 2 * beatMs);
      } else {
        // Act 4 : affichage statique sans count-in ni métronome au démarrage
        // Le count-in + métronome viendront au clic sur une portée
        setPhase("playing");
      }
      return;
    }

    // ── Activité 2 : écoute puis reproduit ────────────────────────────────
    if (activity === 2) {
      setPattern(pat); setSessionBpm(bpm);
      setTapTimes([]); tapTimesRef.current = [];
      setScores([]); setActiveIdx(-1);
      setRevealed(false);
      // Décompte réduit : beats 3 et 4 uniquement
      setPhase("countdown"); setCountdownN(3);
      pulseCountdown(false, pat.timeSig, beatMs, 3);
      playStartRef.current = performance.now() + 2 * beatMs + totalMs + 4 * beatMs;

      tid(() => { setCountdownN(4); pulseCountdown(false, pat.timeSig, beatMs, 4); }, beatMs);

      // Modèle — flash visuel seulement, notes en rhythmBeep
      tid(() => {
        setPhase("listening"); setCountdownN(1);
        setBeatStrong(true); setBeatFlash(true); setTimeout(() => setBeatFlash(false), 160);
        timestamps.forEach((ts, i) => {
          if (!pat.figs[i].rest) {
            const vol = beatVolMult(pat.timeSig, ts, beatMs);
            tid(() => rhythmBeep(false, false, vol), ts);
          }
        });
        [1,2,3].forEach(k => {
          tid(() => {
            setCountdownN(k + 1);
            setBeatStrong(false); setBeatFlash(true); setTimeout(() => setBeatFlash(false), 110);
          }, k * beatMs);
        });
      }, 2 * beatMs);

      // Après modèle : 1 temps de pause muet, puis décompte 2-3-4 (conserve la carrure à 4 temps).
      // Le « 2 » est un temps plain comme 3 & 4 → beatNum 3 passé à pulseCountdown pour éviter
      // toute décomposition ternaire du lead-in (le chiffre affiché reste « 2 » via setCountdownN).
      tid(() => { setPhase("countdown"); setCountdownN(null); setBeatFlash(false); }, 2 * beatMs + totalMs);
      tid(() => { setCountdownN(2); pulseCountdown(false, pat.timeSig, beatMs, 3); }, 2 * beatMs + totalMs + beatMs);
      tid(() => { setCountdownN(3); pulseCountdown(false, pat.timeSig, beatMs, 3); }, 2 * beatMs + totalMs + 2 * beatMs);
      tid(() => { setCountdownN(4); pulseCountdown(false, pat.timeSig, beatMs, 4); }, 2 * beatMs + totalMs + 3 * beatMs);

      // Reproduction
      tid(() => {
        pulse(true); // 1er temps : flash + métro (gated flashBorderRef)
        setPhase("playing");
        startRef.current = performance.now();
        [1,2,3].forEach(k => {
          tid(() => {
            setBeatStrong(false); setBeatFlash(true);
            setTimeout(() => setBeatFlash(false), 110);
            // Métronome cumulé au flash sur chaque temps de la reproduction
            if (metroSoundRef.current) beep(false);
          }, k * beatMs);
        });
        tid(() => {
          cancelAnimationFrame(rafRef.current);
          setRevealed(true);
          setPhase("results");
        }, totalMs + beatMs * 0.6);
      }, 2 * beatMs + totalMs + 4 * beatMs);
      return;
    }

    // ── Activité 1 : countdown + tap simultané ────────────────────────────
    setPattern(pat); setSessionBpm(bpm);
    setTapTimes([]); tapTimesRef.current = [];
    setScores([]); setActiveIdx(-1);
    setRevealed(revealBeat === 1);
    setPhase("countdown"); setCountdownN(1);
    pulseCountdown(true, pat.timeSig, beatMs, 1, extremeMode);

    playStartRef.current = performance.now() + 4 * beatMs;

    setMetroDotFlash(false);
    // nBeats = nombre de temps réels de la mesure. Le métro/flash s'arrête au DERNIER temps
    // (k = 4+nBeats-1), jamais au temps suivant (sinon 5ème temps fantôme en fin de réponse).
    const nBeatsEx   = Math.round(totalMs / beatMs);
    const totalTicks = 4 + nBeatsEx;
    for (let k = 0; k < totalTicks; k++) {
      const delay = k * beatMs + flashOffsetMs;
      if (delay >= 0) {
        const isExerciseBeat = k >= 4;   // beats du rythme (après le count-in de 4)
        const isDownbeat     = k === 4;  // 1er temps de l'exercice = temps fort
        tid(() => {
          setMetroDotFlash(true);
          setTimeout(() => setMetroDotFlash(false), 120);
          // Métronome cumulé au flash : son du temps quand l'option Flash est active.
          if (isExerciseBeat && flashBorderRef.current) beep(isDownbeat);
        }, delay);
      }
    }

    [1,2,3,4].forEach((n, i) => {
      tid(() => {
        setCountdownN(n);
        if (i > 0) pulseCountdown(false, pat.timeSig, beatMs, n);
        if (n >= revealBeat) setRevealed(true);
      }, i * beatMs);
    });

    tid(() => {
      // Visual flash beat 1 toujours, son seulement si pas silence
      setBeatFlash(true); setTimeout(() => setBeatFlash(false), 160);
      if (!pat.figs[0]?.rest) rhythmBeep(false, false, beatVolMult(pat.timeSig, 0, beatMs));
      setPhase("playing");
      startRef.current = performance.now();

      timestamps.forEach((ts, i) => {
        tid(() => {
          setActiveIdx(i);
          if (i > 0 && !pat.figs[i].rest) rhythmPulse(false, beatVolMult(pat.timeSig, ts, beatMs));
        }, ts);
      });

      tid(() => {
        cancelAnimationFrame(rafRef.current);
        setActiveIdx(-1);
        setPhase("results");
      }, totalMs + beatMs * 0.6);
    }, 4 * beatMs);
  }, [randomPattern, actualBpm, pulse, beep, rhythmBeep, rhythmPulse, revealBeat, activity, flashOffsetMs, formulaCatalog, selectedFormulas, playPatternAudio, niveauOrder, niveauFormulaIds]);

  // Rejeu même formule (sans gain XP) — relance startGame directement avec retryModeRef=true.
  // startGame lit retryModeRef de façon synchrone et réutilise le pattern courant.
  const retryExercise = useCallback(() => {
    if (!pattern) return;
    retryModeRef.current = true;
    replayPatternRef.current = pattern; // source de vérité : rejoue exactement cette formule
    setRetryMode(true);
    recordedPatternRef.current = null;
    setTapTimes([]); tapTimesRef.current = [];
    setScores([]); setActiveIdx(-1);
    setEarnedPts(0);
    startGame(pattern);
  }, [pattern, startGame]);

  // ── Choix act 3 & 4 ───────────────────────────────────────────────────────
  const handleChoice = useCallback((idx) => {
    if (phase !== "playing" || idx === null) return;
    audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
    const correct = idx === correctIdx;
    setSelectedIdx(idx);
    const pts = correct ? 100 : 0;
    setEarnedPts(pts);
    setTotalPts(prev => prev + pts);
    setRevealed(true);
    setPhase("results");
  }, [phase, correctIdx]);

  // ── Act 5 : pose/retire une cellule + validation (scoring partiel) ──────────
  const placeCell = useCallback((formula) => {
    if (phase !== "building") return;
    setAct5Placed(prev => [...prev, formula]);
  }, [phase]);
  const removeCell = useCallback((idx) => {
    if (phase !== "building") return;
    setAct5Placed(prev => prev.filter((_, i) => i !== idx));
  }, [phase]);
  const handleValidateAct5 = useCallback(() => {
    if (phase !== "building" || !pattern) return;
    audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
    const answerFigs = act5Placed.flatMap(f => f.figs.map(x => ({ ...x })));
    // Mesure non conforme (incomplète ou trop longue) → exercice NON VALIDE : 0 point, pas de %.
    if (measureStatus(answerFigs, pattern.timeSig) !== "complete") {
      setAct5Invalid(true);
      setEarnedPts(0);
      setRevealed(true);
      setPhase("results");
      return;
    }
    setAct5Invalid(false);
    const group = groupOf(pattern.timeSig);
    const { pct } = scoreActivity5(pattern.figs, answerFigs, group, "16"); // grille fine (double-croche)
    setEarnedPts(pct);
    setTotalPts(prev => prev + pct);
    setRevealed(true);
    setPhase("results");
  }, [phase, pattern, act5Placed]);

  // ── Tap ────────────────────────────────────────────────────────────────────
  const handleTap = useCallback((e) => {
    e.preventDefault();
    // Accepte playing + pre-tap pendant le décompte pour act 1 ET act 2.
    if (phase !== "playing" && !(phase === "countdown" && (activity === 1 || activity === 2))) return;
    const t = performance.now() - playStartRef.current;
    // Pendant le décompte : n'accepter que dans la fenêtre d'anticipation
    if (t < -TOL.ok) return;
    setTapTimes(prev => [...prev, t]);
    tapBeep();
    setTapFlash(true);
    setTimeout(() => setTapFlash(false), 80);
  }, [phase, activity, tapBeep]);

  // ── Calcul des résultats ───────────────────────────────────────────────────
  useEffect(() => {
    if (phase !== "results" || !pattern) return;
    if (activity !== 1 && activity !== 2) return; // scoring tap : act 1 & 2 seulement
    // Garde-fou : un exercice n'est scoré/compté qu'une fois. Le retour depuis l'entraînement
    // en boucle ("practice" → "results") ne doit PAS re-créditer l'XP ni recalculer.
    if (resultsScoredRef.current) return;
    resultsScoredRef.current = true;
    const beatMs = 60000 / sessionBpm;
    const { timestamps } = toTimestamps(pattern.figs, sessionBpm, pattern.timeSig);
    const playable = pattern.figs
      .map((fig, i) => ({ fig, tsBeats: timestamps[i] / beatMs }))
      .filter(({ fig }) => !fig.rest);

    // ── Sous-seuil : motifs ≤3 notes → scoreRhythm désactivé (statistiques non robustes).
    // Grade par note uniquement à partir du dev brut, total = moyenne. Pas de diagnostics.
    if (playable.length <= 3) {
      const userTaps = [...tapTimesRef.current];
      const s = playable.map((p, i) => {
        const expected = p.tsBeats * beatMs;
        if (i >= userTaps.length) return { label: RYTHME.grades.manque, pts: 0, grade: "miss", dev: null };
        // Même plancher de bruit que les motifs longs : une frappe sous la dead-zone compte
        // Parfait (grade sur le dev dead-zoné ; dev brut conservé pour l'affichage).
        const dev = userTaps[i] - expected;
        const devGraded = scoringDeadzone(dev, RYTHM_SCORING_PARAMS.inputNoiseFloorMs);
        return { ...scoreTap(devGraded, 0, beatMs), dev };
      });
      setScores(s);
      const totalNotePts = s.reduce((acc, x) => acc + x.pts, 0);
      const perNoteAvg   = playable.length > 0 ? totalNotePts / (playable.length * 100) : 0;
      const bonus  = REVEAL_BONUS[revealBeat] / 100;
      const extremeMult = extremeMode ? 2 : 1;
      setScoreWasExtreme(extremeMode);
      const earnedFinal = safeInt(Math.round(perNoteAvg * 100 * (1 + bonus) * extremeMult));
      setEarnedPts(earnedFinal);
      setTotalPts(prev => prev + earnedFinal);
      setTapAnalysis(null); // pas de diagnostics sous le seuil
      return;
    }

    // Construction de l'attempt : targetOnsets en pulsations (sans bias d'unités),
    // tempo cible en ms/pulsation. userOnsets = brut, l'alignement DP gère les extras/missing.
    const attempt = {
      targetOnsets: playable.map(p => p.tsBeats),
      userOnsets:   [...tapTimesRef.current],
      targetTempoMsPerUnit: beatMs,
      activity,
    };
    const result = scoreRhythm(attempt, RYTHM_SCORING_PARAMS);

    // Reconstitue scores[] indexé par note jouable. Pour chaque cible : appariée → dev
    // (résidu en ms) + grade dérivé des seuils scoreTap ; manquée → grade "miss", dev null.
    const pairByTargetIdx = new Map();
    result.alignment.pairs.forEach((p, idx) => {
      pairByTargetIdx.set(p.targetIdx, result.fit.residuals[idx]);
    });
    const s = playable.map((_, i) => {
      if (!pairByTargetIdx.has(i)) {
        return { label: RYTHME.grades.manque, pts: 0, grade: "miss", dev: null };
      }
      const dev = pairByTargetIdx.get(i);
      // Le grade utilise le résidu DEAD-ZONÉ (cohérent avec la régularité globale :
      // un résidu sous le plancher de bruit compte comme parfait). Le `dev` retourné
      // reste brut pour l'affichage (badge dépliable + point sur portée).
      const devGraded = scoringDeadzone(dev, RYTHM_SCORING_PARAMS.inputNoiseFloorMs);
      const graded = scoreTap(devGraded, 0, beatMs);
      return { ...graded, dev };
    });
    setScores(s);

    // Score global : combine le `total` structurel du moteur (composantes robustes au MAD)
    // avec la moyenne des points par note (sensibilité par-tap : un « Bien » isolé n'est
    // pas absorbé par la médiane). Un seul « Bien » sur 8 → perNoteAvg = 96,25 % → 96 %.
    const totalNotePts = s.reduce((acc, x) => acc + x.pts, 0);
    const perNoteAvg   = playable.length > 0 ? totalNotePts / (playable.length * 100) : 0;
    const combinedTotal = result.total * perNoteAvg;
    const bonus  = REVEAL_BONUS[revealBeat] / 100;
    const extremeMult = extremeMode ? 2 : 1;
    setScoreWasExtreme(extremeMode);
    // Plafond 100 pts par exercice (× bonus révélation × mode extrême), pour rester aligné
    // avec act 3/4/5 et avec les autres modules. Avant : ×playableCount (4-8× trop élevé).
    const earnedFinal = safeInt(Math.round(combinedTotal * 100 * (1 + bonus) * extremeMult));
    setEarnedPts(earnedFinal);
    setTotalPts(prev => prev + earnedFinal);

    // Champs hérités (rétrocompatibilité tapAnalysis) + nouveaux (flags, drift, extras…)
    const N = attempt.targetOnsets.length;
    const hasTempo = N >= RYTHM_SCORING_PARAMS.minNotesForTempo;
    // tempoErr orienté comme avant : >0 = presse (élève plus rapide), <0 = ralentit.
    // result.diagnosis.tempoRatio = aFit/aCible. Élève plus rapide ⇒ aFit < aCible ⇒ ratio < 1 ⇒ presse.
    const tempoErr = hasTempo ? (1 / result.diagnosis.tempoRatio - 1) : 0;
    setTapAnalysis({
      // Anciens champs (UI existante)
      hasTempo,
      tempoErr,
      offsetMs: Math.round(result.diagnosis.offsetMs),
      regularityStd: Math.round(result.diagnosis.regularityMs),
      malusPts: 0, // malus tempo absorbé dans result.total désormais
      // Nouveaux champs
      flags:       result.diagnosis.flags,
      drift:       result.diagnosis.drift,
      extras:      result.alignment.extraUserIdx,
      missing:     result.alignment.missingTargetIdx,
      components:  result.components,
      total:       result.total,
      // Réécoute corrigée : fit (a, b) en ms/pulsation et ms — appliqué aux user taps
      fit:           { a: result.fit.a, b: result.fit.b },
      targetBeatMs:  beatMs,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, activity]);

  // ── Détection d'attaques micro ─────────────────────────────────────────────
  useEffect(() => {
    if (!micActive || !(phase === "playing" || (phase === "countdown" && activity === 1))) return;
    const analyser = micAnalyserRef.current;
    if (!analyser) return;
    const data = new Float32Array(analyser.fftSize);
    // Hystérésis double seuil + front montant : un son tenu = 1 seul onset.
    // Onset armé à seuilHaut ; ré-armé seulement quand le niveau RMS redescend sous seuilBas.
    const HIGH = micThreshold;
    const LOW  = micThreshold * 0.5;   // seuil de ré-armement (retour vers le silence)
    const MIN_GAP = 60;                // garde-fou anti-double-trigger sur le même front (ms)
    micArmedRef.current = true;
    const detect = () => {
      analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
      setMicLevel(rms);
      const now = performance.now();
      // Ré-armement : le niveau est retombé sous le seuil bas → prêt pour le prochain onset
      if (!micArmedRef.current && rms < LOW) micArmedRef.current = true;
      // Onset : front montant franchissant le seuil haut, seulement si armé
      if (micArmedRef.current && rms > HIGH && now - lastOnsetRef.current > MIN_GAP) {
        micArmedRef.current = false;
        lastOnsetRef.current = now;
        const t = now - playStartRef.current;
        if (t >= -TOL.ok) {
          setTapTimes(prev => [...prev, t]);
          setTapFlash(true);
          setTimeout(() => setTapFlash(false), 80);
        }
      }
      micRafRef.current = requestAnimationFrame(detect);
    };
    micRafRef.current = requestAnimationFrame(detect);
    return () => cancelAnimationFrame(micRafRef.current);
  }, [micActive, phase, micThreshold, activity]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => { clearTids(); cancelAnimationFrame(rafRef.current); stopMic(); audioTidsRef.current.forEach(clearTimeout); }, []);

  // Après tutorial interactif : ouvre la consigne d'arrivée (force l'affichage même si déjà vue),
  // puis le clic "Commencer" lance la session. Closures fraîches après le render.
  useEffect(() => {
    if (pendingTutoStartRef.current) {
      pendingTutoStartRef.current = false;
      setShowConsigne(true);
    }
  });

  // Enregistre l'XP d'un exercice individuel (hors série) une seule fois par pattern.
  const recordedPatternRef = useRef(null);
  useEffect(() => {
    if (phase !== "results" || seriesMode || !pattern || retryMode) return;
    if (recordedPatternRef.current === pattern) return;
    // Act 1/2 : earnedPts est posé après le calcul de scores (1 tick plus tard) — on attend.
    if ((activity === 1 || activity === 2) && scores.length === 0) return;
    // Act 1/2 : aucune frappe → pas de score, pas d'enregistrement (ni XP, ni historique/streak).
    if ((activity === 1 || activity === 2) && tapTimesRef.current.length === 0) return;
    recordedPatternRef.current = pattern;
    const bonusMult     = 1 + REVEAL_BONUS[revealBeat] / 100;
    const maxPtsLocal   = activity === 5 ? 100 : Math.round(100 * bonusMult * (scoreWasExtreme ? 2 : 1));
    const pctLocal      = maxPtsLocal ? Math.round((earnedPts / maxPtsLocal) * 100) : 0;
    const medalLocal    = pctLocal >= 90 ? "🥇" : pctLocal >= 70 ? "🥈" : pctLocal >= 50 ? "🥉" : "🎯";
    addSession({
      module: "rythme", xpEarned: earnedPts, medal: medalLocal,
      meta: { individual: true },
      details: { level: activeNiveau, items: 1, mode: `Activité ${activity}` },
    });
    setRetryMode(false); retryModeRef.current = false; // Reset retry mode après enregistrement
  }, [phase, seriesMode, pattern, earnedPts, scores, activity, revealBeat, scoreWasExtreme, addSession, retryMode, activeNiveau]);

  // ── Série interrompue ──────────────────────────────────────────────────────
  // Une série n'est enregistrée qu'à la fin des 10 exercices. Pour qu'une série
  // quittée en route compte (1 point du jour par exercice + l'XP gagnée), son état
  // est sauvegardé après chaque exercice terminé, puis enregistré :
  //   - au retour à l'accueil du module (← Activités, sortie par les réglages) ;
  //   - au démontage (navigation vers une autre page de l'app) ;
  //   - au prochain chargement si l'app a été fermée (useProgressFirebase).
  // Une série menée à son terme efface la sauvegarde (handleNext).
  useEffect(() => {
    if (phase !== "results" || !seriesMode || !pattern) return;
    // Act 1/2 : earnedPts est posé un tick après les scores — on attend.
    if ((activity === 1 || activity === 2) && scores.length === 0 && tapTimesRef.current.length > 0) return;
    const bonusMult   = 1 + REVEAL_BONUS[revealBeat] / 100;
    const maxPtsLocal = activity === 5 ? 100 : Math.round(100 * bonusMult * (scoreWasExtreme ? 2 : 1));
    const pctLocal    = maxPtsLocal ? Math.round((earnedPts / maxPtsLocal) * 100) : 0;
    const medalLocal  = pctLocal >= 90 ? "🥇" : pctLocal >= 70 ? "🥈" : pctLocal >= 50 ? "🥉" : "🎯";
    const xpLog  = [...seriesXpLog, earnedPts];
    const medals = [...seriesMedals, medalLocal];
    ecrireSessionEnAttente({
      date: todayStr(),
      params: {
        module: "rythme", xpEarned: xpLog.reduce((a, b) => a + b, 0), medal: medailleDominante(medals),
        meta: { serieInterrompue: medals.length },
        details: { level: activeNiveau, items: medals.length, mode: `Série interrompue · activité ${activity}` },
      },
    });
  }, [phase, seriesMode, pattern, earnedPts, scores, activity, revealBeat, scoreWasExtreme, seriesXpLog, seriesMedals, activeNiveau]);

  const enregistrerSerieInterrompueRef = useRef(() => {});
  enregistrerSerieInterrompueRef.current = () => {
    const session = prendreSessionEnAttente();
    if (session) addSession(parametresRattrapes(session, todayStr()));
  };
  useEffect(() => {
    if (currentPage === "home") enregistrerSerieInterrompueRef.current();
  }, [currentPage]);
  useEffect(() => () => enregistrerSerieInterrompueRef.current(), []);

  // ── Page réglages ──────────────────────────────────────────────────────────
  if (currentPage === "settings") {
    return (
      <SettingsPage
        formulaCatalog={formulaCatalog}
        niveauOrder={niveauOrder}
        niveauFormulaIds={niveauFormulaIds}
        selectedFormulas={selectedFormulas}
        onToggle={toggleFormula}
        onNiveauSelect={selectNiveau}
        onClose={() => setCurrentPage("home")}
        sheetId={sheetId}
        sheetStatus={sheetStatus}
        sheetError={sheetError}
        onSheetLoad={setSheetId}
        onSheetReset={resetToDefault}
        flashOffsetMs={flashOffsetMs}
        onFlashOffsetChange={setFlashOffsetMs}
        revealBeat={revealBeat}
        onRevealBeatChange={setRevealBeat}
        activity={activity}
        tempoMode={tempoMode}
        onTempoModeChange={setTempoMode}
        bpmFixed={bpmFixed}
        onBpmFixedChange={setBpmFixed}
        bpmMin={bpmMin}
        onBpmMinChange={setBpmMin}
        bpmMax={bpmMax}
        onBpmMaxChange={setBpmMax}
        metroSoundPreset={metroSoundPreset}
        onMetroSoundPresetChange={setMetroSoundPreset}
        subdivisionSoundPreset={subdivisionSoundPreset}
        onSubdivisionSoundPresetChange={setSubdivisionSoundPreset}
        tapSoundPreset={tapSoundPreset}
        onTapSoundPresetChange={setTapSoundPreset}
      />
    );
  }

  // ── Helpers home page ─────────────────────────────────────────────────────
  const isNiveauActif = (niveau) => {
    const cumIds = [];
    for (const lv of niveauOrder) {
      (niveauFormulaIds[lv] ?? []).forEach(id => cumIds.push(id));
      if (lv === niveau) break;
    }
    return cumIds.length > 0 && cumIds.every(id => selectedFormulas.has(id));
  };

  const startSession = () => {
    if (seriesMode) {
      const baseBpm = tempoMode === "fixed" ? bpmFixed : Math.round((bpmMin + bpmMax) / 2);
      seriesBaseBpmRef.current = baseBpm;
      seriesIdxRef.current = 0;
    } else {
      seriesBaseBpmRef.current = null;
      seriesIdxRef.current = 0;
    }
    setSeriesIdx(0); setSeriesXpLog([]); setSeriesMedals([]); setSeriesResult(null);
    setCurrentPage("game"); setPhase("idle"); setPattern(null);
    setScores([]); setEarnedPts(0); setActiveIdx(-1);
    setRevealed(false); setChoices([]); setSelectedIdx(null); setPendingIdx(null);
    setBeatFlash(false); setMetroDotFlash(false); setCountdownN(1);
    startGame();
  };

  // Lancement depuis la home : affiche la consigne d'arrivée (1ʳᵉ fois / non masquée), sinon lance.
  const requestStart = () => {
    if (consigneSeen(`rythme-${activity}`)) { startSession(); return; }
    setShowConsigne(true);
  };
  // Déverrouillage audio best-effort (geste utilisateur) + lancement.
  const startFromConsigne = () => {
    try { const ac = getCtx(); ac.resume?.(); } catch (_) {}
    setShowConsigne(false);
    startSession();
  };

  // ── Modal réglages ─────────────────────────────────────────────────────────
  const formulaCountModal = selectedFormulas.size;
  const SettingsModal = settingsModalOpen && (
    <div
      onClick={() => setSettingsModalOpen(false)}
      style={{ position:'fixed', inset:0, zIndex:50, background:'rgba(0,0,0,0.7)', display:'flex', alignItems:'flex-end', justifyContent:'center' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ width:'100%', maxWidth:540, background:'var(--surface)', borderRadius:'24px 24px 0 0', padding:'20px 16px 36px', maxHeight:'88dvh', overflowY:'auto' }}
      >
        {/* Handle + titre */}
        <div style={{ width:40, height:4, borderRadius:2, background:'rgba(255,255,255,0.15)', margin:'0 auto 16px' }}/>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
          <span style={{ fontSize:16, fontWeight:900, color:'var(--text)' }}>{RYTHME.reglages.titre}</span>
          <button onClick={() => setSettingsModalOpen(false)} style={{ background:'none', border:'none', color:'var(--text-muted)', fontSize:20, cursor:'pointer', lineHeight:1 }}>✕</button>
        </div>

        {/* Accordion helper */}
        {[
          { key:"saisie",    label:RYTHME.reglages.accordeon.saisie },
          { key:"tempo",     label:RYTHME.reglages.accordeon.tempo },
          { key:"niveau",    label:RYTHME.reglages.accordeon.niveau },
          { key:"mode",      label:RYTHME.reglages.accordeon.mode },
          { key:"reveal",    label:RYTHME.reglages.accordeon.reveal, disabled: activity===3||activity===4 },
        ].map(({ key, label, disabled }) => {
          const open = openAccordion === key;
          return (
            <div key={key} style={{ marginBottom:6 }}>
              <button
                onClick={() => setOpenAccordion(open ? null : key)}
                style={{ width:'100%', display:'flex', justifyContent:'space-between', alignItems:'center', background: open ? 'rgba(74,108,247,0.1)' : 'var(--surface-2)', border: open ? '1px solid rgba(74,108,247,0.3)' : '1px solid transparent', borderRadius:12, padding:'11px 14px', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.4 : 1 }}
                disabled={!!disabled}
              >
                <span style={{ fontSize:13, fontWeight:700, color: open ? '#a5b4fc' : 'var(--text-muted)' }}>{label}</span>
                <span style={{ fontSize:16, color: open ? '#4A6CF7' : 'var(--border-c)', transition:'transform 0.2s', display:'inline-block', transform: open ? 'rotate(180deg)' : 'rotate(0)' }}>⌄</span>
              </button>

              {open && key==="saisie" && (
                <div style={{ padding:'12px 14px 4px' }}>
                  <div style={{ fontSize:11, color:'var(--text-muted)', marginBottom:8 }}>{RYTHME.reglages.saisieLabel}</div>
                  <div style={{ display:'flex', gap:8, marginBottom: inputMode==="mic" ? 12 : 0 }}>
                    <button onClick={() => { setInputMode("tap"); stopMic(); }} style={{ flex:1, padding:'14px 0', borderRadius:14, border:'none', background: inputMode==="tap" ? 'linear-gradient(135deg,#4A6CF7,#8B5CF6)' : 'var(--surface-2)', color: inputMode==="tap" ? '#fff' : 'var(--text-muted)', fontWeight:900, fontSize:15, cursor:'pointer' }}>
                      {RYTHME.reglages.tap}
                    </button>
                    <button onClick={() => { setInputMode("mic"); startMic(); }} style={{ flex:1, padding:'14px 0', borderRadius:14, border:'none', background: inputMode==="mic" ? 'linear-gradient(135deg,#4A6CF7,#8B5CF6)' : 'var(--surface-2)', color: inputMode==="mic" ? '#fff' : 'var(--text-muted)', fontWeight:700, fontSize:13, cursor:'pointer' }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" style={{ verticalAlign:'middle', marginRight:4 }}><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" stroke="currentColor" strokeWidth="2" fill="none"/><path d="M19 10v2a7 7 0 0 1-14 0v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><line x1="12" y1="19" x2="12" y2="23" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
                      {RYTHME.reglages.micro}
                    </button>
                  </div>
                  {inputMode==="mic" && (
                    <div style={{ background:'var(--surface-2)', borderRadius:10, padding:'10px 12px' }}>
                      <div style={{ display:'flex', justifyContent:'space-between', fontSize:10, color:'var(--text-muted)', marginBottom:4 }}>
                        <span>{RYTHME.reglages.seuilDetection}</span>
                        <span style={{ fontWeight:700, color:'#4A6CF7' }}>{(micThreshold*200).toFixed(1)}</span>
                      </div>
                      <input type="range" min={0} max={10} step={0.5} value={micThreshold*200}
                        onChange={e => { setMicThreshold(+e.target.value/200); ensureMicAlive(); }}
                        style={{ width:'100%', accentColor:'#4A6CF7' }}/>
                      <button
                        onClick={() => setShowMicCalib(true)}
                        style={{ marginTop:8, width:'100%', padding:'8px 0', borderRadius:10, border:'1px solid rgba(74,108,247,0.35)', background:'none', color:'#4A6CF7', fontSize:11, fontWeight:700, cursor:'pointer' }}
                      >
                        {RYTHME.reglages.calibrer}
                      </button>
                    </div>
                  )}
                  {micError && <div style={{ fontSize:10, color:'#f87171', marginTop:6 }}>{micError}</div>}
                </div>
              )}

              {open && key==="tempo" && (
                <div style={{ padding:'12px 14px 4px' }}>
                  <div style={{ display:'flex', gap:6, marginBottom:12 }}>
                    {["fixed","range"].map(mode => (
                      <button key={mode} onClick={() => setTempoMode(mode)} style={{ flex:1, padding:'8px 0', borderRadius:10, border:'none', background: tempoMode===mode ? '#4A6CF7' : 'var(--surface-2)', color: tempoMode===mode ? '#fff' : 'var(--text-muted)', fontWeight:700, fontSize:12, cursor:'pointer' }}>
                        {mode==="fixed" ? RYTHME.reglages.tempoFixe : RYTHME.reglages.tempoVariable}
                      </button>
                    ))}
                  </div>
                  {tempoMode==="fixed" && (
                    <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                      <input type="range" min={0} max={TEMPI.length-1} value={closestTempoIdx(bpmFixed)} onChange={e => setBpmFixed(TEMPI[+e.target.value])} style={{ flex:1, accentColor:'#4A6CF7' }}/>
                      <span style={{ fontSize:13, fontWeight:900, color:'#4A6CF7', minWidth:60 }}>{bpmFixed} BPM</span>
                    </div>
                  )}
                  {tempoMode==="range" && (
                    <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                      {[[RYTHME.reglages.tempoMin,bpmMin,setBpmMin],[RYTHME.reglages.tempoMax,bpmMax,setBpmMax]].map(([lbl,val,setter]) => (
                        <div key={lbl} style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <span style={{ fontSize:10, color:'var(--text-muted)', width:24 }}>{lbl}</span>
                          <input type="range" min={0} max={TEMPI.length-1} value={closestTempoIdx(val)} onChange={e => setter(TEMPI[+e.target.value])} style={{ flex:1, accentColor:'#4A6CF7' }}/>
                          <span style={{ fontSize:11, fontWeight:700, color:'#4A6CF7', width:50 }}>{val} BPM</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {/* Unité de lecture : transforme la notation (le son reste identique) */}
                  <div style={{ marginTop:14, paddingTop:12, borderTop:'1px solid var(--border-c)' }}>
                    <div style={{ fontSize:11, color:'var(--text-muted)', marginBottom:6, fontWeight:600 }}>{RYTHME.reglages.uniteLecture}</div>
                    <div style={{ display:'flex', gap:6 }}>
                      {[["noire",RYTHME.reglages.uniteNoire],["blanche",RYTHME.reglages.uniteBlanche],["croche",RYTHME.reglages.uniteCroche]].map(([val,lbl]) => (
                        <button key={val} onClick={() => setReadUnit(val)} style={{ flex:1, padding:'8px 0', borderRadius:10, border:'none', background: readUnit===val ? '#4A6CF7' : 'var(--surface-2)', color: readUnit===val ? '#fff' : 'var(--text-muted)', fontWeight:700, fontSize:12, cursor:'pointer' }}>
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {open && key==="niveau" && (
                <div style={{ padding:'12px 14px 4px' }}>
                  <div style={{ display:'flex', gap:6, marginBottom:10 }}>
                    {[["binary","Binaire"],["ternary","Ternaire"]].map(([g,lbl]) => {
                      const on = groupes.includes(g);
                      return (
                        <button key={g} onClick={() => toggleGroupe(g)} aria-pressed={on}
                          style={{ flex:1, padding:'10px 0', minHeight:44, borderRadius:12, border:'none', background: on ? '#4A6CF7' : 'var(--surface-2)', color: on ? '#fff' : 'var(--text-muted)', fontSize:12, fontWeight:700, cursor:'pointer' }}
                        >{lbl}</button>
                      );
                    })}
                  </div>
                  <div style={{ display:'flex', flexWrap:'wrap', gap:6, marginBottom:10 }}>
                    {niveauOrder.map(niveau => {
                      const active = isNiveauActif(niveau);
                      const hasF = (niveauFormulaIds[niveau] ?? []).length > 0;
                      return (
                        <button key={niveau} onClick={() => selectNiveau(niveau)} disabled={!hasF}
                          style={{ padding:'6px 14px', borderRadius:20, border:'none', background: active ? '#4A6CF7' : 'var(--surface-2)', color: active ? '#fff' : hasF ? 'var(--text-muted)' : 'var(--border-c)', fontSize:11, fontWeight:700, cursor: hasF ? 'pointer' : 'default' }}
                        >{niveau}</button>
                      );
                    })}
                  </div>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                    <span style={{ fontSize:11, color:'var(--text-muted)' }}>{formulaCountModal} formule{formulaCountModal!==1?"s":""} sélectionnée{formulaCountModal!==1?"s":""}</span>
                    <button onClick={() => { setSettingsModalOpen(false); setCurrentPage("settings"); }} style={{ background:'none', border:'none', color:'#4A6CF7', fontSize:11, fontWeight:700, cursor:'pointer' }}>{RYTHME.reglages.detailFormules}</button>
                  </div>
                </div>
              )}

              {open && key==="mode" && (
                <div style={{ padding:'12px 14px 4px' }}>
                  <div style={{ display:'flex', gap:8 }}>
                    {[["single",RYTHME.reglages.modeExerciceSeul],["series",RYTHME.reglages.modeSerie]].map(([mode,label]) => {
                      const active = seriesMode ? mode==="series" : mode==="single";
                      return (
                        <button key={mode} onClick={() => setSeriesMode(mode==="series")}
                          style={{ flex:1, padding:'10px 0', borderRadius:12, border:'none', background: active ? '#4A6CF7' : 'var(--surface-2)', color: active ? '#fff' : 'var(--text-muted)', fontWeight:700, fontSize:12, cursor:'pointer' }}
                        >{label}</button>
                      );
                    })}
                  </div>
                </div>
              )}

              {open && key==="reveal" && !disabled && (
                <div style={{ padding:'12px 14px 4px' }}>
                  <div style={{ fontSize:11, color:'var(--text-muted)', marginBottom:8 }}>{RYTHME.reglages.revealLabel}</div>
                  <div style={{ display:'flex', gap:6 }}>
                    {[1,2,3,4].map(beat => (
                      <button key={beat} onClick={() => setRevealBeat(beat)}
                        style={{ flex:1, padding:'8px 0', borderRadius:10, border:'none', background: revealBeat===beat ? '#4A6CF7' : 'var(--surface-2)', color: revealBeat===beat ? '#fff' : 'var(--text-muted)', fontWeight:700, fontSize:12, cursor:'pointer', textAlign:'center' }}
                      >
                        <div>{beat}</div>
                        <div style={{ fontSize:9, color: revealBeat===beat ? '#ddd8fe' : 'var(--text-muted)', marginTop:2 }}>{beat===1?"–":beat===2?"+10%":beat===3?"+20%":"+50%"}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Réglages avancés */}
        <button onClick={() => { setSettingsModalOpen(false); setCurrentPage("settings"); }}
          style={{ width:'100%', marginTop:16, padding:'11px 0', borderRadius:12, border:'1px solid rgba(255,255,255,0.06)', background:'none', color:'var(--text-muted)', fontSize:12, fontWeight:600, cursor:'pointer' }}>
          {RYTHME.reglages.avances}
        </button>
      </div>
    </div>
  );

  // ── Aide + Consignes (revue) + Réglages (explications) — partagés accueil ET en-jeu ──
  const closeConsigneReview = () => { setShowConsigne(false); setConsigneReviewing(false); };

  const HelpOverlay = showHelp ? (
    <>
      <div onClick={() => setShowHelp(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.6)', zIndex:200 }}/>
      <div style={{ position:'fixed', top:'50%', left:'50%', transform:'translate(-50%,-50%)', zIndex:201, width:'min(320px, 90vw)', background:'var(--surface)', border:'1.5px solid rgba(74,108,247,0.3)', borderRadius:20, padding:'28px 24px', textAlign:'center' }}>
        <div style={{ fontSize:18, fontWeight:900, color:'var(--text)', marginBottom:6 }}>{RYTHME.aide.titre}</div>
        <div style={{ fontSize:12, color:'var(--text-muted)', marginBottom:24 }}>{RYTHME.aide.sousTitre}</div>
        <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
          <button onClick={() => { setShowHelp(false); setConsigneReviewing(true); setShowConsigne(true); }}
            style={{ padding:'14px 0', borderRadius:14, border:'none', background:'linear-gradient(135deg,#3b82f6,#4A6CF7)', color:'#fff', fontSize:14, fontWeight:800, cursor:'pointer' }}>
            {RYTHME.aide.consignes}
          </button>
          <button onClick={() => { setShowHelp(false); setShowReglagesExpl(true); }}
            style={{ padding:'14px 0', borderRadius:14, border:'2px solid rgba(74,108,247,0.35)', background:'none', color:'#4A6CF7', fontSize:14, fontWeight:800, cursor:'pointer' }}>
            {RYTHME.aide.reglages}
          </button>
          <button onClick={() => { setShowHelp(false); setShowTutorial(true); }}
            style={{ padding:'14px 0', borderRadius:14, border:'2px solid rgba(74,108,247,0.35)', background:'none', color:'#4A6CF7', fontSize:14, fontWeight:800, cursor:'pointer' }}>
            {RYTHME.aide.revoirTuto}
          </button>
        </div>
        <button onClick={() => setShowHelp(false)} style={{ marginTop:16, background:'none', border:'none', color:'var(--text-muted)', fontSize:12, cursor:'pointer' }}>{RYTHME.aide.fermer}</button>
      </div>
    </>
  ) : null;

  const ConsigneModal = showConsigne ? (
    <ConsigneOverlay
      storageKey={`rythme-${activity}`}
      icon={activity===1?"🥁":activity===2?"👂":activity===3?"🎵":activity===4?"🎼":"🧩"}
      title={ACTIVITIES[activity - 1]?.label ?? "Activité"}
      lines={CONSIGNES_RYTHME[activity] ?? []}
      controls={[
        ...(activity === 1 ? [CONSIGNE_CONTROLS.rhythmSound] : []),
        ...((activity === 1 || activity === 2) ? [CONSIGNE_CONTROLS.flash] : []),
        ...((inputMode === "tap" && (activity === 1 || activity === 2)) ? [CONSIGNE_CONTROLS.tapSound] : []),
      ]}
      demo={(activity === 1 || activity === 2) ? <DemoDecompte /> : undefined}
      consignesRepliees
      detailsLabel={RYTHME.consigne.detaillees}
      startLabel={consigneReviewing ? RYTHME.aide.fermer : (seriesMode ? RYTHME.accueil.commencerSerie : RYTHME.accueil.commencer)}
      onStart={consigneReviewing ? closeConsigneReview : startFromConsigne}
      onClose={consigneReviewing ? closeConsigneReview : () => setShowConsigne(false)}
    />
  ) : null;

  const MicCalibModal = showMicCalib ? (
    <MicCalibration
      analyserRef={micAnalyserRef}
      ensureMic={ensureMicAlive}
      stopMic={stopMic}
      inputMode={inputMode}
      onApply={(t) => setMicThreshold(t)}
      onClose={() => setShowMicCalib(false)}
    />
  ) : null;

  const ReglagesExplModal = showReglagesExpl ? (
    <>
      <div onClick={() => setShowReglagesExpl(false)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.6)', zIndex:300 }}/>
      <div style={{ position:'fixed', top:'50%', left:'50%', transform:'translate(-50%,-50%)', zIndex:301, width:'min(360px, 92vw)', maxHeight:'88vh', overflowY:'auto', background:'var(--surface)', border:'1.5px solid rgba(74,108,247,0.3)', borderRadius:20, padding:'26px 22px 20px' }}>
        <div style={{ fontSize:18, fontWeight:900, color:'var(--text)', marginBottom:4, textAlign:'center' }}>{RYTHME.reglagesExpl.titre}</div>
        <div style={{ fontSize:12, color:'var(--text-muted)', marginBottom:16, textAlign:'center' }}>{RYTHME.reglagesExpl.sousTitre}</div>
        <div style={{ display:'flex', flexDirection:'column', gap:12, marginBottom:18 }}>
          {REGLAGES_SECTIONS.map((s, i) => (
            <div key={i} style={{ display:'flex', alignItems:'flex-start', gap:10 }}>
              <span style={{
                flexShrink:0, width:32, height:32, borderRadius:10,
                display:'flex', alignItems:'center', justifyContent:'center',
                background:'var(--surface-2)', border:'1px solid var(--border-c)',
                color:'#4A6CF7',
              }}>{s.icon}</span>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:13, fontWeight:800, color:'var(--text)', marginBottom:2 }}>{s.title}</div>
                <div style={{ fontSize:12, lineHeight:1.45, color:'var(--text-muted)' }}>{s.body}</div>
              </div>
            </div>
          ))}
        </div>
        <button onClick={() => setShowReglagesExpl(false)}
          style={{ width:'100%', padding:'13px 0', borderRadius:14, border:'none', background:'linear-gradient(135deg,#4A6CF7,#8B5CF6)', color:'#fff', fontSize:15, fontWeight:800, cursor:'pointer' }}>
          {RYTHME.reglagesExpl.fermer}
        </button>
      </div>
    </>
  ) : null;

  // ── Page accueil ───────────────────────────────────────────────────────────
  if (currentPage === "home") {
    return (
      <>
        {/* La popup « mode silencieux » vivait ici, propre à Rythme. Elle est
            désormais portée par AvertissementSon, monté dans App et partagé par
            tous les modules à son (Théorie, Notes, Harmonie, Accordeur). */}
        {showTutorial && <TutorialOverlay onDone={handleTutorialDone} niveauOrder={niveauOrder} activity={activity} inputMode={inputMode} />}
        {HelpOverlay}
        {SettingsModal}
        <div className="bg-app text-app min-h-dvh flex flex-col items-center px-3.5 py-3 pb-8 select-none">
          {/* Header */}
          <div className="w-full max-w-xl flex justify-between items-center mb-4">
            <Link to="/" className="bg-surface-2 border border-app rounded-lg px-2.5 py-1 font-bold text-xs no-underline" style={{ color: '#4A6CF7' }}>{RYTHME.accueil.retour}</Link>
            <div style={{ display:'flex', gap:6, alignItems:'center' }}>
              <ThemeToggleInline />
              <button
                onClick={() => setShowHelp(true)}
                title={RYTHME.jeu.titreAide}
                className="bg-surface-2 border border-app rounded-lg cursor-pointer flex items-center justify-center"
                style={{ width:32, height:32, fontWeight:700, fontSize:15, color:'var(--text-muted)' }}
              >?</button>
              <button
                onClick={() => { setOpenAccordion("saisie"); setSettingsModalOpen(true); }}
                className="bg-surface-2 border border-app rounded-xl text-app-muted text-lg cursor-pointer px-2 py-0.5 leading-none"
                title={RYTHME.jeu.titreReglages}
                data-tour="btn-reglages-rythme"
              >⚙</button>
            </div>
          </div>

          <div className="w-full max-w-xl">
            <div className="text-3xl font-black mb-5" style={{ color: '#4A6CF7' }}>{RYTHME.titre}</div>

            {/* grille activités (dernière carte pleine largeur si nombre impair) */}
            <div className="grid grid-cols-2 gap-3 mb-5" data-tour="activite-grid">
              {ACTIVITIES.map((a, idx) => {
                const sel = activity === a.id;
                const fullWidth = ACTIVITIES.length % 2 === 1 && idx === ACTIVITIES.length - 1;
                return (
                  <div key={a.id}
                    role="button"
                    onClick={() => setActivity(a.id)}
                    className="rounded-2xl cursor-pointer flex flex-col items-center justify-center gap-2 transition-all duration-150"
                    style={{
                      padding:'20px 12px 16px',
                      border: `2px solid ${sel ? '#4A6CF7' : 'var(--border-c)'}`,
                      background: sel ? 'rgba(74,108,247,0.1)' : 'var(--surface)',
                      color: sel ? '#c084fc' : '#6b7280',
                      minHeight: 100,
                      gridColumn: fullWidth ? '1 / -1' : undefined,
                    }}
                  >
                    {ACT_ICONS[a.id]}
                    <div style={{ fontSize:12, fontWeight:700, textAlign:'center', color: sel ? 'var(--text)' : 'var(--text-muted)', lineHeight:1.3 }}>{a.label}</div>
                  </div>
                );
              })}
            </div>

            {/* Résumé réglages */}
            <button
              onClick={() => { setOpenAccordion("saisie"); setSettingsModalOpen(true); }}
              className="w-full rounded-2xl mb-3 flex items-center justify-between"
              style={{ background:'var(--surface)', border:'1px solid var(--border-c)', padding:'12px 16px', cursor:'pointer' }}
            >
              <div style={{ display:'flex', flexDirection:'column', gap:3, textAlign:'left' }}>
                <span style={{ fontSize:12, fontWeight:700, color:'var(--text)' }}>{RYTHME.accueil.reglagesResume}</span>
                <span style={{ fontSize:11, color:'var(--text-muted)' }}>
                  {tempoMode==="fixed" ? `${bpmFixed} BPM` : `${bpmMin}–${bpmMax} BPM`}
                  {" · "}{selectedFormulas.size} formule{selectedFormulas.size!==1?"s":""}
                  {" · "}{seriesMode?RYTHME.reglages.modeSerie:RYTHME.reglages.modeExerciceSeul}
                  {(activity===1||activity===2) && ` · ${inputMode==="tap"?RYTHME.reglages.tap:RYTHME.reglages.micro}`}
                </span>
              </div>
              <span style={{ fontSize:18, color:'#4A6CF7' }}>⚙</span>
            </button>

            <JaugeJournee points={pointsDuJour} journee={pointsJournee} rattrapage={rattrapage} bareme={COMMUN.jauge.bareme.rythme} couleurs={['#4A6CF7','#8B5CF6']} />

            {/* CTA Commencer */}
            <button
              onClick={requestStart}
              data-tour="btn-commencer"
              className="w-full border-none rounded-2xl cursor-pointer text-white text-base font-bold"
              style={{ padding: '18px 0', background: 'linear-gradient(135deg,#4A6CF7,#8B5CF6)', boxShadow: '0 8px 32px rgba(74,108,247,0.4)' }}
            >{seriesMode ? RYTHME.accueil.commencerSerie : RYTHME.accueil.commencer}</button>
          </div>
        </div>

        {ConsigneModal}
        {ReglagesExplModal}
        {MicCalibModal}
      </>
    );
  }

  // ── Page fin de série ─────────────────────────────────────────────────────
  if (currentPage === "series-end") {
    const totalXp     = seriesXpLog.reduce((a, b) => a + b, 0);
    const perfectSeries = seriesMedals.length === 10 && seriesMedals.every(m => m === "🥇");
    const dominantMedal = medailleDominante(seriesMedals);

    return (
      <SeriesEndScreen
        xpLog={seriesXpLog}
        medals={seriesMedals}
        totalXp={totalXp}
        dominantMedal={dominantMedal}
        perfectSeries={perfectSeries}
        niveau={activeNiveau}
        activity={activity}
        isGuest={isGuest}
        addSession={addSession}
        onReplay={() => {
          const baseBpm = tempoMode === "fixed" ? bpmFixed : Math.round((bpmMin + bpmMax) / 2);
          seriesBaseBpmRef.current = baseBpm;
          seriesIdxRef.current = 0;
          setSeriesIdx(0);
          setSeriesXpLog([]);
          setSeriesMedals([]);
          setSeriesResult(null);
          setCurrentPage("game");
          setPhase("idle");
          setPattern(null);
          setScores([]);
          setEarnedPts(0);
         
          setActiveIdx(-1);
          setRevealed(false);
          setChoices([]);
          setSelectedIdx(null);
          setPendingIdx(null);
          setBeatFlash(false);
          setMetroDotFlash(false);
          setCountdownN(1);
          startGame();
        }}
        onBack={() => {
          seriesBaseBpmRef.current = null;
          seriesIdxRef.current = 0;
          setSeriesIdx(0);
          setSeriesXpLog([]);
          setSeriesMedals([]);
          setSeriesResult(null);
          setCurrentPage("home");
        }}
      />
    );
  }

  // ── Calculs affichage ──────────────────────────────────────────────────────
  const playableCount = pattern?.figs.filter(f => !f.rest).length ?? 1;
  const bonusMult     = 1 + REVEAL_BONUS[revealBeat] / 100;
  // Toutes activités : max théorique = 100 pts × bonus révélation × mode extrême.
  // (Avant : act 1/2 × playableCount → 4-8× plus que les autres.)
  const maxPts        = activity === 5 ? 100 : Math.round(100 * bonusMult * (scoreWasExtreme ? 2 : 1));
  const pct           = maxPts ? safeInt(Math.round((earnedPts / maxPts) * 100)) : 0;
  const medal         = pct >= 90 ? "🥇" : pct >= 70 ? "🥈" : pct >= 50 ? "🥉" : "🎯";

  // Act 5 : figures posées + conformité de la mesure (pour l'indicateur live et la validation)
  const act5Figs = activity === 5 ? act5Placed.flatMap(f => f.figs) : [];
  const act5Stat = activity === 5 && pattern ? measureStatus(act5Figs, pattern.timeSig) : "complete";

  const gradeMap = {};
  const devMap   = {};
  pattern?.figs.forEach((fig, i) => {
    if (!fig.rest) {
      const scoreIdx = pattern.figs.slice(0, i+1).filter(f => !f.rest).length - 1;
      if (scores[scoreIdx]) {
        gradeMap[i] = scores[scoreIdx].grade;
        devMap[i]   = scores[scoreIdx].dev; // null si manqué
      }
    }
  });

  const vexFigs    = pattern?.figs ?? [];
  const canStart   = phase === "idle" || phase === "results";
  const isPlaying  = phase === "playing";
  // Act 2 : rythme écrit masqué (flou) à la correction et en boucle tant que non « Affiché ».
  const act2ScoreHidden = activity === 2 && (phase === "results" || phase === "practice") && !scoreRevealed;

  const handleNext = () => {
    if (!canStart) return;
    setExpandedBadge(null);
    // Reset retryMode UNIQUEMENT pour un vrai "Suivant" (depuis results), pas pour le
    // démarrage qui suit un Rejouer (phase idle, retryModeRef encore true à préserver).
    if (phase === "results") { setRetryMode(false); retryModeRef.current = false; replayPatternRef.current = null; }
    if (seriesMode && phase === "results") {
      const nextIdx = seriesIdx + 1;
      const updatedXpLog  = [...seriesXpLog, earnedPts];
      const updatedMedals = [...seriesMedals, medal];
      if (nextIdx >= 10) {
        // Série complète : SeriesEndScreen l'enregistre, la sauvegarde n'a plus lieu d'être.
        effacerSessionEnAttente();
        setSeriesXpLog(updatedXpLog);
        setSeriesMedals(updatedMedals);
        setCurrentPage("series-end");
      } else {
        setSeriesXpLog(updatedXpLog);
        setSeriesMedals(updatedMedals);
        setSeriesIdx(nextIdx);
        seriesIdxRef.current = nextIdx;
        startGame();
      }
    } else {
      startGame();
    }
  };

  const formulaCount = selectedFormulas.size;

  // ── Rendu jeu ──────────────────────────────────────────────────────────────
  return (
    <>
    {SettingsModal}
    {HelpOverlay}
    {ConsigneModal}
    {ReglagesExplModal}
    {MicCalibModal}
    <div
      className="bg-app text-app min-h-dvh flex flex-col items-center px-3.5 py-3 pb-6 select-none"
      style={{ touchAction: (phase === 'results' || activity === 5 || activity === 3 || activity === 4) ? 'pan-y' : 'none' }}
      onPointerDown={(e) => {
        const isTapPhase =
          (phase === 'playing' ||
           (phase === 'countdown' && (activity === 1 || activity === 2)) ||
           (phase === 'listening' && activity === 2)) &&
          inputMode === 'tap';
        if (isTapPhase) handleTap(e);
        else if (phase === 'practice' && inputMode === 'tap' && (activity === 1 || activity === 2)) {
          e.preventDefault();
          practiceTap();
        }
        else if (phase === 'results') {
          pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
        }
      }}
      onPointerUp={(e) => {
        if (phase === 'results' && pointerDownPosRef.current) {
          const dx = e.clientX - pointerDownPosRef.current.x;
          const dy = e.clientY - pointerDownPosRef.current.y;
          pointerDownPosRef.current = null;
          if (Math.sqrt(dx*dx + dy*dy) < 10) handleNext();
        }
      }}
    >

      {/* ── HEADER ── */}
      <div
        className="w-full max-w-xl flex justify-between items-center mb-2.5"
        onPointerDown={e => e.stopPropagation()}
      >
        <button
          onClick={() => {
            loopingRef.current = false;
            if (loopTidRef.current) { clearTimeout(loopTidRef.current); loopTidRef.current = null; }
            clearTids();
            audioTidsRef.current.forEach(clearTimeout);
            audioTidsRef.current = [];
            cancelAnimationFrame(rafRef.current);
            stopMic();
            seriesBaseBpmRef.current = null;
            seriesIdxRef.current = 0;
            setSeriesIdx(0);
            setSeriesXpLog([]);
            setSeriesMedals([]);
            setCurrentPage("home");
            setPhase("idle");
            setPattern(null);
          }}
          onPointerDown={e => e.stopPropagation()}
          className="bg-surface-2 border border-app rounded-lg font-bold text-xs cursor-pointer px-2.5 py-1"
          style={{ color: '#4A6CF7' }}
        >{RYTHME.jeu.retourActivites}</button>
        {activity === 5 && (phase === "building" || phase === "results") && (
          <span className="text-[12px] font-bold text-app truncate px-2" style={{ maxWidth: 200 }}>
            {RYTHME.act5.enTete}{pattern ? ` · ${pattern.timeSig}` : ""}
          </span>
        )}
        <div className="flex gap-2 items-center">
          <div className="bg-surface-2 border border-app rounded-full px-2.5 py-0.5 text-xs text-app font-bold">⭐ {totalPts}</div>
          <ThemeToggleInline />
          <button
            onPointerDown={e => e.stopPropagation()}
            onClick={e => { e.stopPropagation(); setShowHelp(true); }}
            title={RYTHME.jeu.titreAide}
            className="bg-surface-2 border border-app rounded-lg cursor-pointer flex items-center justify-center"
            style={{ width:32, height:32, fontWeight:700, fontSize:15, color:'var(--text-muted)' }}
          >?</button>
          <button
            onPointerDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              clearTids();
              audioTidsRef.current.forEach(clearTimeout);
              audioTidsRef.current = [];
              cancelAnimationFrame(rafRef.current);
              stopMic();
              setPhase("idle");
              setPattern(null);
              setOpenAccordion("saisie");
              setSettingsModalOpen(true);
            }}
            className="bg-surface-2 border border-app rounded-xl text-app-muted text-lg cursor-pointer px-2 py-0.5 leading-none"
            title={RYTHME.jeu.titreReglages}
          >⚙</button>
        </div>
      </div>

      {/* ── COMPTEUR DE SÉRIE ── un segment par exercice, rempli une fois terminé */}
      {seriesMode && (
        <div className="w-full max-w-xl mb-2.5" onPointerDown={e => e.stopPropagation()}>
          <div className="flex justify-between items-center mb-1" style={{ fontSize: 11, fontWeight: 700 }}>
            <span style={{ color: 'var(--text-muted)' }}>{RYTHME.jeu.serieEnCours}</span>
            <span style={{ color: '#4A6CF7' }}>{RYTHME.jeu.compteurSerie(Math.min(seriesIdx + 1, 10), 10)}</span>
          </div>
          <div className="flex gap-1">
            {Array.from({ length: 10 }, (_, i) => {
              const fait = i < seriesIdx || (i === seriesIdx && phase === "results");
              const courant = i === seriesIdx && !fait;
              return (
                <div
                  key={i}
                  className="flex-1 h-[5px] rounded-full"
                  style={{
                    background: fait ? 'linear-gradient(90deg,#4A6CF7,#8B5CF6)' : courant ? 'rgba(74,108,247,0.35)' : 'var(--surface-2)',
                    transition: 'background 0.3s',
                  }}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* ── ZONE PRINCIPALE ── */}
      <div className="flex-1 w-full max-w-xl flex gap-2.5 items-stretch">

        {/* Contenu central */}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 min-w-0">

          {/* Animation Mode Extrême activé */}
          {extremeAnimOn && (
            <div
              style={{
                position: 'fixed', inset: 0, zIndex: 50,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <div
                style={{
                  animation: 'extreme-pop 1.6s ease-out forwards',
                  textAlign: 'center',
                  background: 'rgba(3,7,18,0.85)',
                  border: '2px solid #f87171',
                  borderRadius: 20,
                  padding: '20px 32px',
                  boxShadow: '0 0 40px rgba(248,113,113,0.5)',
                }}
              >
                <div style={{ fontSize: 40, lineHeight: 1 }}>⚡</div>
                <div style={{ fontSize: 22, fontWeight: 900, color: '#f87171', marginTop: 6 }}>
                  {RYTHME.jeu.extremeActive}
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24', marginTop: 2 }}>
                  {RYTHME.jeu.extremeScore}
                </div>
              </div>
            </div>
          )}

          {/* IDLE */}
          {phase==="idle" && (
            <div className="text-center px-5">
              <div className="text-5xl mb-2.5">
                {activity===1?"🥁":activity===2?"👂":activity===3?"🎵":activity===4?"🎼":"🧩"}
              </div>
              <p className="text-app-muted text-sm leading-relaxed" style={{ maxWidth: 300 }}>
                {RYTHME.activites[activity]?.resume}
              </p>
              <p className="text-[11px] text-app-muted mt-1.5">
                {formulaCount} formule{formulaCount>1?"s":""} sélectionnée{formulaCount>1?"s":""}
                {" · "}
                <span
                  onClick={() => setCurrentPage("settings")}
                  className="cursor-pointer underline"
                  style={{ color: '#4A6CF7' }}
                >
                  {RYTHME.accueil.modifier}
                </span>
              </p>
              {(activity===3 || activity===4) && act34Error && (
                <div
                  className="mt-3 mx-auto rounded-xl text-[12px] font-semibold leading-snug"
                  style={{
                    maxWidth: 320, padding: '10px 12px',
                    background: 'rgba(251,191,36,0.12)',
                    border: '1px solid #fbbf24', color: '#fbbf24',
                  }}
                >
                  {act34Error}
                  <div
                    onClick={() => { setOpenAccordion("niveau"); setSettingsModalOpen(true); }}
                    className="cursor-pointer underline mt-1.5"
                    style={{ color: '#4A6CF7' }}
                  >
                    {RYTHME.accueil.ouvrirReglages}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* DÉCOMPTE + JEU + RÉSULTATS — activités 1 & 2 */}
          {(activity === 1 || activity === 2) && phase !== "idle" && pattern && (
            <div className="w-full">
              {/* En-tête hauteur fixe : chiffre du décompte OU info timeSig */}
              <div className="h-24 flex flex-col items-center justify-center mb-2">
                {(phase==="countdown" || phase==="listening") ? (
                  <>
                    <div className="text-[72px] font-black leading-none" style={{ color: '#4A6CF7' }}>
                      {countdownN ?? ""}
                    </div>
                    <p className="text-app-muted text-xs mt-1">
                      {activity===1 && (revealed ? RYTHME.jeu.memorise : RYTHME.jeu.prepareToi)}
                      {activity===2 && phase==="countdown" && (countdownN ? RYTHME.jeu.prepareToi : "")}
                      {activity===2 && phase==="listening" && RYTHME.jeu.ecoute}
                    </p>
                  </>
                ) : phase==="playing" && activity===2 ? (
                  <div className="text-center text-base font-bold" style={{ color: '#4A6CF7' }}>
                    {RYTHME.jeu.aToiDeJouer}
                  </div>
                ) : (
                  <div className="text-center text-[11px] text-app-muted">
                    {pattern.timeSig} · {sessionBpm} BPM
                    {activity===1 && phase==="results" && REVEAL_BONUS[revealBeat]>0 &&
                      <span className="text-yellow-400 ml-2">
                        +{REVEAL_BONUS[revealBeat]}% bonus
                      </span>
                    }
                    {activity===1 && phase==="results" && scoreWasExtreme &&
                      <span className="ml-2 font-black" style={{ color: '#f87171' }}>
                        ⚡ ×2 Extrême
                      </span>
                    }
                  </div>
                )}
              </div>

              {/* Portée — toujours présente */}
              {revealed ? (
                <div
                  className="relative rounded-2xl overflow-hidden"
                  style={{
                    background: 'var(--surface)',
                    border: (flashBorderOn && (
                      (phase === "results" || phase === "practice")
                        ? beatFlash  // relecture / boucle : beatFlash pilote partout
                        : (activity === 1 ? metroDotFlash : beatFlash)
                    )) ? '2px solid #4A6CF7' : '2px solid var(--border-c)',
                    padding: '10px 6px 6px',
                    cursor: phase === "results" ? "pointer" : "default",
                  }}
                >
                  {/* Bouton son Rythme — top-left, masqué pour act 2 (son toujours requis) */}
                  {activity === 1 && (
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onClick={() => setRhythmSoundOn(v => !v)}
                      className="absolute top-1.5 left-1.5 z-10 rounded-full px-2.5 border-0 text-[11px] font-bold cursor-pointer h-7 leading-none"
                      style={{ background: rhythmSoundOn ? 'rgba(74,108,247,0.18)' : 'rgba(0,0,0,0.25)', color: rhythmSoundOn ? '#4A6CF7' : 'var(--text-muted)' }}
                    >{rhythmSoundOn?"🔊":"🔇"}</button>
                  )}
                  {/* Toggle Flash+Métro 4-états : OFF / FLASH / SON / BOTH — top-right */}
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onClick={e => { e.stopPropagation(); setFlashMetroState(s => (s + 1) % 4); }}
                    className="absolute top-1.5 right-1.5 z-10 rounded-full border-0 cursor-pointer h-7 w-7 flex items-center justify-center"
                    style={{
                      background: flashMetroState > 0 ? 'rgba(74,108,247,0.18)' : 'rgba(0,0,0,0.25)',
                    }}
                    title={
                      flashMetroState === 0 ? RYTHME.jeu.flashMetro.off :
                      flashMetroState === 1 ? RYTHME.jeu.flashMetro.flashSeul :
                      flashMetroState === 2 ? RYTHME.jeu.flashMetro.metroSeul :
                      RYTHME.jeu.flashMetro.both
                    }
                  >
                    {flashMetroState === 0 && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth="2">
                        <circle cx="12" cy="12" r="10"/>
                        <line x1="4" y1="4" x2="20" y2="20"/>
                      </svg>
                    )}
                    {flashMetroState === 1 && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="#4A6CF7">
                        <path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z"/>
                      </svg>
                    )}
                    {flashMetroState === 2 && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="1.5" strokeLinecap="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#4A6CF7"/>
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>
                      </svg>
                    )}
                    {flashMetroState === 3 && (
                      <svg width="14" height="14" viewBox="0 0 28 24" fill="none">
                        <path d="M6 2L-1 11H4L3 20L10 10H6L6 2Z" fill="#4A6CF7" transform="translate(2)"/>
                        <path d="M16 6c2 0 3-1 3-3s-1-3-3-3-3 1-3 3 1 3 3 3zm0 2c-3 0-5 2-5 5v2h10v-2c0-3-2-5-5-5z" fill="#4A6CF7" transform="translate(5,3)" opacity="0.8"/>
                      </svg>
                    )}
                  </button>
                  <div style={{ filter: act2ScoreHidden ? 'blur(7px)' : 'none', transition: 'filter 0.2s' }}>
                    <RythmStaff
                      figures={vexFigs}
                      timeSig={pattern.timeSig}
                      activeIdx={isPlaying ? activeIdx : -1}
                      scoreGrades={phase==="results" ? gradeMap : undefined}
                      scoreDevs={phase==="results" ? devMap : undefined}
                      sessionBpm={sessionBpm}
                      readUnit={readUnit} tieAcrossBeat={tieAcrossBeat}
                    />
                    {phase==="results" && scores.length > 0 && (
                      <div style={{
                        position:'absolute', top:6, left:'50%', transform:'translateX(-50%)',
                        pointerEvents:'none',
                      }}>
                        {/* Légende de l'axe de décalage (sans tête de note ni trait vertical) */}
                        <svg width="92" height="24" style={{ display:'block' }}>
                          <line x1="8"  y1="9" x2="84" y2="9" stroke="#9ca3af" strokeOpacity="0.55" />
                          <line x1="46" y1="5" x2="46" y2="13" stroke="#9ca3af" strokeOpacity="0.8" />
                          <text x="2"  y="22" fontSize="9" textAnchor="start" style={{ fill:'var(--text-muted)' }}>avance</text>
                          <text x="90" y="22" fontSize="9" textAnchor="end"   style={{ fill:'var(--text-muted)' }}>retard</text>
                        </svg>
                      </div>
                    )}
                  </div>
                  {/* Act 2 : bouton révélant le rythme écrit flouté (une seule fois par exercice) */}
                  {act2ScoreHidden && (
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onPointerUp={e => e.stopPropagation()}
                      onClick={() => setScoreRevealed(true)}
                      className="absolute left-1/2 top-1/2 z-20 rounded-xl border-none px-4 py-2 text-[13px] font-bold cursor-pointer"
                      style={{ transform: 'translate(-50%,-50%)', background: 'rgba(74,108,247,0.92)', color: '#fff', boxShadow: '0 4px 16px rgba(0,0,0,0.4)' }}
                    >{RYTHME.jeu.afficher}</button>
                  )}
                </div>
              ) : (
                <div
                  className="relative rounded-2xl p-5 text-center text-3xl tracking-[8px] transition-colors duration-75"
                  style={{
                    background: 'var(--surface)',
                    border: (flashBorderOn && activity === 2 && beatFlash) ? '2px solid #4A6CF7' : '1px dashed var(--border-c)',
                    color: 'var(--border-c)',
                  }}
                >
                  {/* Toggle flash bordure — visible dès le count-in / exemple (act 2) */}
                  {activity === 2 && (
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onClick={e => { e.stopPropagation(); setFlashBorderOn(v => !v); }}
                      className="absolute top-1.5 right-1.5 z-10 rounded-full border-0 cursor-pointer h-7 w-7 flex items-center justify-center"
                      style={{ background: flashBorderOn ? 'rgba(74,108,247,0.18)' : 'rgba(0,0,0,0.25)' }}
                      title={flashBorderOn ? RYTHME.jeu.flashBordureOn : RYTHME.jeu.flashBordureOff}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                        <path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z" fill={flashBorderOn ? "#4A6CF7" : "#6b7280"} />
                        {!flashBorderOn && <line x1="3" y1="3" x2="21" y2="21" stroke="#f87171" strokeWidth="2.5" strokeLinecap="round"/>}
                      </svg>
                    </button>
                  )}
                  ? ? ? ?
                </div>
              )}

              {/* La barre de progression a été retirée : son avancée était
                  linéaire sur la durée totale, sans rapport avec la position des
                  temps sur la portée. Placée juste dessous, elle proposait un
                  repère temporel FAUX au moment précis où l'élève cherche le
                  bon. Le compteur de frappes reste, lui n'induit pas en erreur.
                  Hauteur réservée pour éviter un saut de mise en page. */}
              <div className="mt-2 h-5.5">
                {isPlaying && (
                  <div className="text-right text-[10px] text-app-muted">
                    {tapTimes.length} / {playableCount} {RYTHME.jeu.taps}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* BILAN act 1 & 2 */}
          {(activity === 1 || activity === 2) && phase==="results" && tapTimes.length>0 && (
            <div
              className="w-full bg-surface border border-app rounded-2xl p-4 text-center"
              onPointerDown={e => e.stopPropagation()}
            >
              <div style={{ fontSize:72, lineHeight:1.1 }}>{medal}</div>
              {(pattern?.figs ?? []).filter(f => !f.rest).length >= 6 && (
                <div className="text-sm font-bold text-app-muted mt-0.5">{pct}%</div>
              )}
              <div className="text-xs text-app-muted mb-2.5">{earnedPts} / {maxPts} pts</div>
              <div className="flex flex-wrap gap-1.5 justify-center">
                {scores.map((s,i) => (
                  <div key={i}
                    className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold bg-surface-2 cursor-pointer"
                    style={{ color: GRADE_COLOR[s.grade], border: `1px solid ${GRADE_COLOR[s.grade]}33` }}
                    onClick={() => setExpandedBadge(expandedBadge === i ? null : i)}
                  >
                    {i+1} · {s.label}
                    {expandedBadge === i && s.dev !== null && s.dev !== undefined && (
                      <span style={{ marginLeft: 6, color: s.dev > 0 ? '#fbbf24' : '#60a5fa' }}>
                        {`${Math.round(Math.abs(s.dev) / 10) * 10} ms ${s.dev > 0 ? RYTHME.resultats12.tropTard : RYTHME.resultats12.tropTot}`}
                      </span>
                    )}
                  </div>
                ))}
              </div>
              <TapDiagnostics beatMs={60000 / sessionBpm} analysis={tapAnalysis} />
              {tapTimes.length > 0 && (
                <>
                  <div className="flex gap-2 justify-center mt-3 flex-wrap">
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onClick={() => { stopLoop(); replayTaps(); }}
                      className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      style={{ background: 'rgba(74,108,247,0.12)', color: '#4A6CF7' }}
                    >{RYTHME.resultats12.reecouter}</button>
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onClick={() => { stopLoop(); playPatternAudio(pattern, sessionBpm, 0, true); }}
                      className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      style={{ background: 'rgba(52,211,153,0.12)', color: '#34d399' }}
                    >{RYTHME.resultats12.solution}</button>
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onPointerUp={e => e.stopPropagation()}
                      onClick={retryExercise}
                      className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      style={{ background: 'rgba(251,191,36,0.12)', color: '#fbbf24' }}
                    >{RYTHME.resultats12.rejouer}</button>
                    <button
                      onPointerDown={e => e.stopPropagation()}
                      onPointerUp={e => e.stopPropagation()}
                      onClick={() => startPractice(pattern)}
                      className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      style={{ background: 'rgba(192,132,252,0.14)', color: '#c084fc' }}
                    >{RYTHME.resultats12.rejouerBoucle}</button>
                  </div>
                  {tapAnalysis?.fit && tapAnalysis?.targetBeatMs && (
                    <div className="text-[10px] text-app-muted mt-1.5">
                      {(() => {
                        const tempoPct = Math.round((tapAnalysis.targetBeatMs / tapAnalysis.fit.a - 1) * 100);
                        const offMs    = Math.round(tapAnalysis.fit.b);
                        const parts = [];
                        if (tempoPct !== 0) parts.push(`${RYTHME.diagnostic.tempo} ${tempoPct > 0 ? '+' : ''}${tempoPct} %`);
                        if (offMs !== 0)    parts.push(`${RYTHME.diagnostic.decalage} ${offMs > 0 ? '+' : ''}${offMs} ms`);
                        return parts.length > 0
                          ? `${parts.join(' · ')} ${RYTHME.resultats12.compenses}`
                          : RYTHME.resultats12.aucuneCorrection;
                      })()}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

            {/* Aucune frappe : pas de bilan/score, seulement Solution + Rejouer */}
            {(activity === 1 || activity === 2) && phase==="results" && tapTimes.length === 0 && (
              <div
                className="w-full bg-surface border border-app rounded-2xl p-4 text-center"
                onPointerDown={e => e.stopPropagation()}
              >
                <div className="text-xs text-app-muted mb-3">{RYTHME.resultats12.aucuneFrappe}</div>
                <div className="flex gap-2 justify-center flex-wrap">
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onClick={() => { stopLoop(); playPatternAudio(pattern, sessionBpm, 0, true); }}
                    className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                    style={{ background: 'rgba(52,211,153,0.12)', color: '#34d399' }}
                  >{RYTHME.resultats12.solution}</button>
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onPointerUp={e => e.stopPropagation()}
                    onClick={retryExercise}
                    className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                    style={{ background: 'rgba(251,191,36,0.12)', color: '#fbbf24' }}
                  >{RYTHME.resultats12.rejouer}</button>
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onPointerUp={e => e.stopPropagation()}
                    onClick={() => startPractice(pattern)}
                    className="rounded-xl border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                    style={{ background: 'rgba(192,132,252,0.14)', color: '#c084fc' }}
                  >{RYTHME.resultats12.rejouerBoucle}</button>
                </div>
              </div>
            )}

            {/* Bandeau invité : sauvegarder la progression (résultats act 1/2) */}
            {isGuest && (activity === 1 || activity === 2) && phase === "results" && (
              <div className="w-full mt-3" onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
                <GuestSignupBanner />
              </div>
            )}

          {/* GRILLE act 3 — 4 portées */}
          {activity === 3 && phase !== "idle" && choices.length > 0 && (
            <div
              className="w-full relative"
              style={choiceCols === 2
                /* paysage : déborde le cap max-w-xl (576) pour des cellules larges ; le parent flex items-center recentre */
                ? { width: 'min(94vw, 960px)', maxWidth: 'none' }
                : undefined}
            >
              {/* Toggle Flash+Métro — top-right */}
              <button
                onPointerDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); setFlashMetroState(s => (s + 1) % 4); }}
                className="absolute top-0 right-0 z-10 rounded-full border-0 cursor-pointer h-7 w-7 flex items-center justify-center"
                style={{
                  background: flashMetroState > 0 ? 'rgba(74,108,247,0.18)' : 'rgba(0,0,0,0.25)',
                }}
                title={
                  flashMetroState === 0 ? RYTHME.jeu.flashMetro.off :
                  flashMetroState === 1 ? RYTHME.jeu.flashMetro.flashSeul :
                  flashMetroState === 2 ? RYTHME.jeu.flashMetro.metroSeul :
                  RYTHME.jeu.flashMetro.both
                }
              >
                {flashMetroState === 0 && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="4" y1="4" x2="20" y2="20"/>
                  </svg>
                )}
                {flashMetroState === 1 && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="#4A6CF7">
                    <path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z"/>
                  </svg>
                )}
                {flashMetroState === 2 && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="1.5" strokeLinecap="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#4A6CF7"/>
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>
                  </svg>
                )}
                {flashMetroState === 3 && (
                  <svg width="14" height="14" viewBox="0 0 28 24" fill="none">
                    <path d="M6 2L-1 11H4L3 20L10 10H6L6 2Z" fill="#4A6CF7" transform="translate(2)"/>
                    <path d="M16 6c2 0 3-1 3-3s-1-3-3-3-3 1-3 3 1 3 3 3zm0 2c-3 0-5 2-5 5v2h10v-2c0-3-2-5-5-5z" fill="#4A6CF7" transform="translate(5,3)" opacity="0.8"/>
                  </svg>
                )}
              </button>

              <div className="text-center text-[11px] text-app-muted mb-2.5 flex items-center justify-center gap-2">
                {phase==="countdown" ? (
                  <span className="text-[40px] font-black leading-none" style={{ color: '#4A6CF7' }}>{countdownN}</span>
                ) : (
                  <span>
                    {phase==="playing" ? RYTHME.act3.question : RYTHME.act3.resultat} · {sessionBpm} BPM
                  </span>
                )}
              </div>
              <div
                className="grid gap-2 transition-opacity duration-300"
                style={{
                  gridTemplateColumns: choiceCols === 1 ? "1fr" : "1fr 1fr",
                  opacity: 1,
                }}
              >
                {choices.map((c, i) => {
                  let borderColor = 'var(--border-c)';
                  if (phase === "playing" && flashBorderOn && beatFlash) borderColor = '#4A6CF7';
                  if (phase === "results") {
                    if (i === correctIdx) borderColor = '#22C55E';
                    else if (i === selectedIdx) borderColor = '#f87171';
                    // Réécoute : flash bordure bleu vif sur la portée en cours (visible, non masqué)
                    if (replayIdx === i && flashBorderOn && beatFlash) borderColor = '#4A6CF7';
                  }
                  const hintColor = phase === "results"
                    ? (i === correctIdx ? '#22C55E' : i === selectedIdx ? '#f87171' : '#9ca3af')
                    : '#4A6CF7';
                  return (
                    <div
                      key={i}
                      role="button"
                      onPointerDown={e => e.stopPropagation()}
                      onClick={() => {
                        if (phase === "playing") { handleChoice(i); return; }
                        if (phase !== "results") return;
                        // Réécoute corrigée + tempo (flash localisé sur cette portée / son selon toggle)
                        audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
                        const bMs = 60000 / sessionBpm;
                        setReplayIdx(i);
                        playPatternAudio(c, sessionBpm, 0, false, true, true);
                        for (let k = 0; k < 4; k++) {
                          tid(() => {
                            if (flashBorderOn) { setBeatFlash(true); setTimeout(() => setBeatFlash(false), 110); }
                            if (metroSoundOn) beep(false);
                          }, k * bMs);
                        }
                        tid(() => setReplayIdx(-1), 4 * bMs + 150);
                      }}
                      className="relative rounded-xl bg-surface"
                      style={{
                        cursor: "pointer",
                        border: `2px solid ${borderColor}`,
                        padding: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: (phase === "results" && replayIdx === i && flashBorderOn && beatFlash)
                          ? 'inset 0 0 0 3px #4A6CF7, 0 0 12px rgba(74,108,247,0.6)'
                          : (phase === "playing" && flashBorderOn && beatFlash) ? '0 0 8px rgba(74,108,247,0.4)' : 'none',
                      }}
                    >
                      {phase === "results" && <SpeakerHint color={hintColor} />}
                      <RythmStaff
                        figures={c.figs}
                        timeSig={c.timeSig}
                        activeIdx={-1}
                        width={choiceCols === 1 ? 520 : 440}
                        height={120}
                        showClef={false}
                        showTimeSig={true}
                        readUnit={readUnit} tieAcrossBeat={tieAcrossBeat}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Bouton réécouter en bas — act 3 */}
              {phase === "playing" && pattern && (
                <div className="text-center mt-2.5">
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onClick={() => playPatternAudio(pattern, sessionBpm, 0, false, true, true)}
                    className="rounded-lg border-none px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                    style={{ background: 'rgba(74,108,247,0.12)', color: '#4A6CF7' }}
                  >{RYTHME.act3.reecouterMesure}</button>
                </div>
              )}

              {phase === "results" && (
                <>
                  <div className="mt-3 text-center text-sm font-bold"
                    style={{ color: selectedIdx === correctIdx ? '#22C55E' : '#f87171' }}>
                    {selectedIdx === correctIdx ? RYTHME.act3.bonneReponse : RYTHME.act3.mauvaiseReponse}
                  </div>
                </>
              )}
            </div>
          )}

          {/* act 4 — portée cible + 4 boutons audio */}
          {activity === 4 && phase !== "idle" && pattern && (
            <div className="w-full relative">
              <div className="text-center text-[11px] text-app-muted mb-1.5 flex items-center justify-center gap-2.5">
                <span>{phase==="playing" ? "Quelle lecture ?" : "Résultat"} · {sessionBpm} BPM</span>
                {act4CountN !== null && (
                  <span className="text-[28px] font-black leading-none" style={{ color: '#4A6CF7' }}>{act4CountN}</span>
                )}
              </div>
              <div
                role={phase==="results" ? "button" : undefined}
                onPointerDown={phase==="results" ? (e => e.stopPropagation()) : undefined}
                onClick={phase==="results" ? (() => {
                  audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
                  const bMs = 60000 / sessionBpm;
                  playPatternAudio(choices[correctIdx], sessionBpm, 0, false, true, true);
                  for (let k = 0; k < 4; k++) {
                    tid(() => {
                      if (flashBorderOn) { setTargetFlash(true); setTimeout(() => setTargetFlash(false), 110); }
                      if (metroSoundOn) beep(false);
                    }, k * bMs);
                  }
                }) : undefined}
                className="relative rounded-2xl overflow-hidden mb-3"
                style={{
                  background: 'var(--surface)',
                  padding: '10px 6px 6px',
                  cursor: phase==="results" ? 'pointer' : 'default',
                  border: `2px solid ${phase==="results" ? (selectedIdx===correctIdx ? '#22C55E' : '#f87171') : 'var(--border-c)'}`,
                }}
              >
                {/* Toggle Flash+Métro — top-right sur la portée cible (visible, comme act 1/2/3) */}
                <button
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => { e.stopPropagation(); setFlashMetroState(s => (s + 1) % 4); }}
                  className="absolute top-1.5 right-1.5 z-10 rounded-full border-0 cursor-pointer h-7 w-7 flex items-center justify-center"
                  style={{
                    background: flashMetroState > 0 ? 'rgba(74,108,247,0.18)' : 'rgba(0,0,0,0.25)',
                  }}
                  title={
                    flashMetroState === 0 ? RYTHME.jeu.flashMetro.off :
                    flashMetroState === 1 ? RYTHME.jeu.flashMetro.flashSeul :
                    flashMetroState === 2 ? RYTHME.jeu.flashMetro.metroSeul :
                    RYTHME.jeu.flashMetro.both
                  }
                >
                  {flashMetroState === 0 && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth="2">
                      <circle cx="12" cy="12" r="10"/>
                      <line x1="4" y1="4" x2="20" y2="20"/>
                    </svg>
                  )}
                  {flashMetroState === 1 && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="#4A6CF7">
                      <path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z"/>
                    </svg>
                  )}
                  {flashMetroState === 2 && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="1.5" strokeLinecap="round">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#4A6CF7"/>
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/>
                    </svg>
                  )}
                  {flashMetroState === 3 && (
                    <svg width="14" height="14" viewBox="0 0 28 24" fill="none">
                      <path d="M6 2L-1 11H4L3 20L10 10H6L6 2Z" fill="#4A6CF7" transform="translate(2)"/>
                      <path d="M16 6c2 0 3-1 3-3s-1-3-3-3-3 1-3 3 1 3 3 3zm0 2c-3 0-5 2-5 5v2h10v-2c0-3-2-5-5-5z" fill="#4A6CF7" transform="translate(5,3)" opacity="0.8"/>
                    </svg>
                  )}
                </button>
                {phase==="results" && <SpeakerHint color={selectedIdx===correctIdx ? '#22C55E' : '#f87171'} />}
                <RythmStaff figures={pattern.figs} timeSig={pattern.timeSig} activeIdx={-1} readUnit={readUnit} tieAcrossBeat={tieAcrossBeat} />
                {/* Overlay flash tempo — par-dessus le RythmStaff (toujours visible), piloté par targetFlash */}
                <div
                  className="absolute inset-0 rounded-2xl pointer-events-none"
                  style={{
                    zIndex: 20,
                    border: '3px solid #4A6CF7',
                    boxShadow: 'inset 0 0 14px rgba(74,108,247,0.55)',
                    opacity: targetFlash ? 1 : 0,
                    transition: 'opacity 60ms linear',
                  }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 mb-2.5">
                {choices.map((c, i) => {
                  let bg = 'var(--surface-2)'; let col = 'var(--text-muted)';
                  if (pendingIdx === i) { bg = 'rgba(74,108,247,0.15)'; col = '#4A6CF7'; }
                  if (phase === "results") {
                    if (i === correctIdx) { bg = '#064e3b'; col = '#22C55E'; }
                    else if (i === selectedIdx && i !== correctIdx) { bg = '#7f1d1d'; col = '#f87171'; }
                  }
                  return (
                    <button key={i}
                      onPointerDown={e => e.stopPropagation()}
                      onClick={() => {
                        // En results : réécoute de cette proposition + flash sur la portée principale (replayIdx=-2)
                        if (phase === "results") {
                          audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
                          const bMs2 = 60000 / sessionBpm;
                          playPatternAudio(c, sessionBpm, 0, false, true, true);
                          for (let k = 0; k < 4; k++) {
                            tid(() => {
                              if (flashBorderOn) { setTargetFlash(true); setTimeout(() => setTargetFlash(false), 110); }
                              if (metroSoundOn) beep(false);
                            }, k * bMs2);
                          }
                          return;
                        }
                        if (phase !== "playing") return;
                        audioTidsRef.current.forEach(clearTimeout); audioTidsRef.current = [];
                        setPendingIdx(i);
                        const bMs = 60000 / sessionBpm;

                        // Count-in "3, 4" toujours audible + visible (flash overlay sur portée principale)
                        setAct4CountN(3);
                        countBeep(false, true); // Force son count-in
                        setTargetFlash(true);
                        setTimeout(() => setTargetFlash(false), 110);

                        tid(() => {
                          setAct4CountN(4);
                          countBeep(false, true); // Force son count-in
                          setTargetFlash(true);
                          setTimeout(() => setTargetFlash(false), 110);
                        }, bMs);

                        // Après count-in : lecture formule avec son/flash selon toggle
                        tid(() => {
                          setAct4CountN(null);
                          playPatternAudio(c, sessionBpm, 0, false, true, true);
                          // Métronome + flash pendant les 4 beats de lecture
                          for (let k = 0; k < 4; k++) {
                            tid(() => {
                              if (flashBorderOn) {
                                setTargetFlash(true);
                                setTimeout(() => setTargetFlash(false), 110);
                              }
                              if (metroSoundOn) beep(false);
                            }, k * bMs);
                          }
                        }, 2 * bMs);
                      }}
                      className="border-none rounded-xl py-2.5 text-sm font-bold"
                      style={{ background: bg, color: col, cursor: (phase==="playing" || phase==="results") ? "pointer" : "default", transition: "all 0.15s" }}
                    >▶ {String.fromCharCode(65+i)}</button>
                  );
                })}
              </div>
              {phase === "playing" && (
                <button
                  onPointerDown={e => e.stopPropagation()}
                  onClick={() => handleChoice(pendingIdx)}
                  disabled={pendingIdx === null}
                  className="w-full border-none rounded-2xl text-sm font-bold disabled:cursor-default cursor-pointer"
                  style={{
                    padding: '12px 0',
                    background: pendingIdx !== null ? 'linear-gradient(135deg,#4A6CF7,#8B5CF6)' : 'var(--surface-2)',
                    color: pendingIdx !== null ? '#fff' : 'var(--text-muted)',
                    transition: "all 0.2s",
                  }}
                >
                  {pendingIdx !== null ? RYTHME.act4.valider(String.fromCharCode(65+pendingIdx)) : RYTHME.act4.ecoutePuisValide}
                </button>
              )}
              {phase === "results" && (
                <>
                  <div className="text-center text-sm font-bold"
                    style={{ color: selectedIdx === correctIdx ? '#22C55E' : '#f87171' }}>
                    {selectedIdx === correctIdx
                      ? RYTHME.act4.bonneReponse
                      : RYTHME.act4.mauvaiseReponse(String.fromCharCode(65+correctIdx))}
                  </div>
                  {selectedIdx !== null && choices[selectedIdx] && selectedIdx !== correctIdx && (
                    <div className="mt-3">
                      <div className="text-[10px] text-app-muted text-center mb-1">{RYTHME.act4.taReponse(String.fromCharCode(65+selectedIdx))}</div>
                      <div
                        role="button"
                        onPointerDown={e => e.stopPropagation()}
                        onClick={() => playPatternAudio(choices[selectedIdx], sessionBpm, 0, false, true, true)}
                        className="relative rounded-xl overflow-hidden cursor-pointer"
                        style={{ background:'var(--surface-2)', padding:'8px 6px 4px', border:'2px solid #f87171' }}>
                        <SpeakerHint color="#f87171" />
                        <RythmStaff figures={choices[selectedIdx].figs} timeSig={choices[selectedIdx].timeSig} activeIdx={-1} height={110} readUnit={readUnit} tieAcrossBeat={tieAcrossBeat}/>
                      </div>
                    </div>
                  )}
                </>)}
            </div>
          )}

          {/* act 5 — reconstitution par tap-to-place */}
          {activity === 5 && (phase === "building" || phase === "results") && pattern && (
            <div className="w-full">
              {phase === "building" && (
                <>
                  {/* Une seule ligne d'actions : décompte OU [Réécouter] [Annuler] (style Apple) */}
                  <div className="flex items-center justify-center gap-2 mb-1.5" style={{ minHeight: 38 }}>
                    {act5CountN !== null ? (
                      <span className="text-[28px] font-black leading-none" style={{ color: '#4A6CF7' }}>{act5CountN}</span>
                    ) : (
                      <>
                        <button
                          onPointerDown={e => e.stopPropagation()}
                          onClick={() => playPatternAudio(pattern, sessionBpm, 0, false, true, true)}
                          className="flex items-center gap-1.5 rounded-full text-[12px] font-semibold cursor-pointer text-white"
                          style={{ background: '#4A6CF7', padding: '6px 16px' }}
                        >{RYTHME.act5.reecouter}</button>
                        {act5Placed.length > 0 && (
                          <button
                            onPointerDown={e => e.stopPropagation()}
                            onClick={() => removeCell(act5Placed.length - 1)}
                            className="flex items-center gap-1.5 rounded-full text-[12px] font-semibold cursor-pointer"
                            style={{ background: 'var(--surface-2)', color: '#4A6CF7', padding: '6px 14px', border: '1px solid var(--border-c)' }}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-1" />
                            </svg>
                            {RYTHME.act5.annuler}
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {/* Portée en construction — métrique dès le départ, pas de re-scaling (compact) ;
                      bordure flash pendant le décompte + la lecture du rythme */}
                  <div
                    className="rounded-2xl overflow-hidden mb-1 transition-colors duration-150"
                    style={{ background: 'var(--surface)', padding: '10px 6px 6px', border: `2px solid ${beatFlash ? '#4A6CF7' : 'var(--border-c)'}` }}
                  >
                    <RythmStaff figures={act5Figs} timeSig={pattern.timeSig} activeIdx={-1} showClef={false} showTimeSig={true} compact={true} readUnit={readUnit} tieAcrossBeat={tieAcrossBeat} />
                  </div>

                  {/* Indicateur de conformité de la mesure */}
                  <div className="text-center text-[11px] font-bold mb-2"
                    style={{ color: act5Stat === "complete" ? '#34d399' : act5Stat === "over" ? '#f87171' : '#fbbf24' }}>
                    {act5Stat === "complete" ? RYTHME.act5.mesureComplete : act5Stat === "over" ? RYTHME.act5.mesureTropLongue : RYTHME.act5.mesureIncomplete}
                  </div>

                  {/* Palette de cellules disponibles (tap = poser) — sans card */}
                  <div className="text-[11px] text-app-muted text-center mb-1.5">{RYTHME.act5.cellulesDisponibles}</div>
                  <div className="flex flex-wrap gap-1.5 justify-center mb-3">
                    {act5Palette.map((f, i) => (
                      <div
                        key={`${f.id}-${i}`}
                        role="button"
                        onPointerDown={e => e.stopPropagation()}
                        onClick={() => placeCell(f)}
                        className="cursor-pointer overflow-hidden"
                        style={{ width: 87, height: 70 }}
                      >
                        {/* rendu à taille « correcte » puis scale uniforme → notation proportionnelle */}
                        <div style={{ width: 124, transformOrigin: 'top left', transform: 'scale(0.7)' }}>
                          <RythmStaff figures={f.figs} timeSig={pattern.timeSig} activeIdx={-1} width={124} height={100} showClef={false} showTimeSig={false} compact={true} readUnit={readUnit} tieAcrossBeat={tieAcrossBeat} />
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onClick={handleValidateAct5}
                    disabled={act5Placed.length === 0}
                    className="w-full border-none rounded-2xl text-sm font-bold disabled:cursor-default cursor-pointer"
                    style={{
                      padding: '12px 0',
                      background: act5Placed.length > 0 ? 'linear-gradient(135deg,#4A6CF7,#8B5CF6)' : 'var(--surface-2)',
                      color: act5Placed.length > 0 ? '#fff' : 'var(--text-muted)',
                      transition: 'all 0.2s',
                    }}
                  >{RYTHME.act5.valider}</button>
                </>
              )}

              {phase === "results" && (
                <>
                  {act5Invalid ? (
                    <div className="text-center mb-2">
                      <div className="text-lg font-black" style={{ color: '#f87171' }}>{RYTHME.act5.invalide}</div>
                      <div className="text-[12px] text-app-muted mt-1">
                        {act5Stat === "over" ? RYTHME.act5.invalideDetailLongue : RYTHME.act5.invalideDetailIncomplete}
                        {RYTHME.act5.invalideSuffixe}
                      </div>
                    </div>
                  ) : (
                    <div className="text-center mb-2">
                      <div className="text-3xl font-black" style={{ color: '#4A6CF7' }}>{medal} +{earnedPts} pts</div>
                    </div>
                  )}
                  {(() => {
                    // Bordure réponse user : vert=100, orange ]50,100[, rouge [0,50] ou invalide.
                    let userBorder = 'var(--border-c)';
                    if (act5Invalid)        userBorder = '#f87171';
                    else if (earnedPts >= 100) userBorder = '#22C55E';
                    else if (earnedPts > 50)   userBorder = '#fbbf24';
                    else                       userBorder = '#f87171';
                    const playUser = () => {
                      if (act5Placed.length === 0) return;
                      playPatternAudio({ figs: act5Figs, timeSig: pattern.timeSig }, sessionBpm, 0, true, true, true);
                    };
                    const playSolution = () => playPatternAudio(pattern, sessionBpm, 0, true, true, true);
                    return (
                      <>
                        <div className="text-[11px] text-app-muted mb-1">{RYTHME.act5.taReponse}</div>
                        <div
                          role="button"
                          onPointerDown={e => e.stopPropagation()}
                          onClick={playUser}
                          className="rounded-2xl overflow-hidden mb-2 relative cursor-pointer"
                          style={{ background: 'var(--surface)', padding: '10px 6px 6px', border: `2px solid ${userBorder}` }}
                        >
                          {act5Placed.length > 0 && <SpeakerHint color={userBorder} />}
                          {act5Placed.length > 0
                            ? <RythmStaff figures={act5Figs} timeSig={pattern.timeSig} activeIdx={-1} showClef={false} compact={true} strikeMeter={act5Invalid} readUnit={readUnit} tieAcrossBeat={tieAcrossBeat} />
                            : <div className="text-center text-[12px] text-app-muted py-8">{RYTHME.act5.aucuneCellule}</div>}
                        </div>
                        <div className="text-[11px] text-app-muted mb-1">{RYTHME.act5.solution}</div>
                        <div
                          role="button"
                          onPointerDown={e => e.stopPropagation()}
                          onClick={playSolution}
                          className="rounded-2xl overflow-hidden relative cursor-pointer"
                          style={{ background: 'var(--surface)', padding: '10px 6px 6px', border: '2px solid #22C55E' }}
                        >
                          <SpeakerHint color="#22C55E" />
                          <RythmStaff figures={pattern.figs} timeSig={pattern.timeSig} activeIdx={-1} showClef={false} readUnit={readUnit} tieAcrossBeat={tieAcrossBeat} />
                        </div>
                      </>
                    );
                  })()}
                </>
              )}
            </div>
          )}

        </div>

      </div>

      {/* ── BOUTON TAP / MIC / START ── */}
      <div className="w-full max-w-xl mt-3.5">
        {/* Bouton SON TAP visible pendant la correction (act 1 & 2) */}
        {(activity===1||activity===2) && phase==="results" && (
          <div className="flex justify-end mb-2">
            <button
              onPointerDown={e => e.stopPropagation()}
              onClick={() => setTapSoundOn(v => !v)}
              className="rounded-full px-3 text-[11px] font-bold cursor-pointer h-7 leading-none border"
              style={{
                background: tapSoundOn ? 'rgba(74,108,247,0.18)' : 'rgba(0,0,0,0.12)',
                borderColor: 'rgba(0,0,0,0.08)',
                color: tapSoundOn ? '#4A6CF7' : 'var(--text-muted)',
              }}
            >{tapSoundOn ? `🥁 ${RYTHME.jeu.sonTap}` : `🔕 ${RYTHME.jeu.sonTap}`}</button>
          </div>
        )}

        {/* Entrée pendant le jeu */}
        {(phase === "practice" || phase === "playing" || (phase === "countdown" && (activity === 1 || activity === 2)) || (phase === "listening" && activity === 2)) && inputMode==="tap" && (activity === 1 || activity === 2) && (
          <div
            className="relative w-full rounded-2xl text-[15px] font-black tracking-[2px] flex items-center justify-center"
            style={{
              height: 72,
              background: tapFlash
                ? "linear-gradient(135deg,#9333ea,#ec4899)"
                : (phase==="countdown" || (phase==="listening" && activity===2))
                  ? "linear-gradient(135deg,#3b4fd4,#2040b5)"
                  : "linear-gradient(135deg,#4A6CF7,#8B5CF6)",
              color: (phase==="countdown" || (phase==="listening" && activity===2)) ? 'rgba(74,108,247,0.4)' : '#fff',
              boxShadow: (phase==="countdown" || (phase==="listening" && activity===2))
                ? "0 8px 32px rgba(74,108,247,0.2)"
                : "0 8px 32px rgba(74,108,247,0.5)",
              transform: tapFlash ? "scale(0.96)" : "scale(1)",
              transition: "transform 0.06s,background 0.06s,color 0.06s",
              borderRadius: '1rem',
            }}
          >
            {/* Bouton son TAP — top-left de la zone TAP */}
            <button
              onPointerDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); setTapSoundOn(v => !v); }}
              className="absolute top-2 left-2.5 z-10 rounded-full px-2.5 border text-[11px] font-bold cursor-pointer h-7 leading-none"
              style={{
                background: tapSoundOn ? 'rgba(74,108,247,0.3)' : 'rgba(0,0,0,0.4)',
                borderColor: 'rgba(255,255,255,0.12)',
                color: tapSoundOn ? '#e9d5ff' : 'var(--text-muted)',
              }}
            >{tapSoundOn?"🥁":"🔕"}</button>
            {RYTHME.jeu.zoneTap}
          </div>
        )}

        {(phase === "practice" || phase === "playing" || (phase === "countdown" && (activity === 1 || activity === 2)) || (phase === "listening" && activity === 2)) && inputMode==="mic" && (activity === 1 || activity === 2) && (
          <div
            className="w-full rounded-2xl overflow-hidden flex flex-col items-center justify-center gap-2.5"
            style={{
              height: 130,
              background: tapFlash ? 'rgba(74,108,247,0.15)' : 'var(--surface)',
              border: tapFlash ? '2px solid #4A6CF7' : '2px solid var(--border-c)',
              transition: "background 0.06s,border-color 0.06s",
            }}
          >
            <div className="text-sm font-bold" style={{ color: micActive ? '#4A6CF7' : 'var(--text-muted)' }}>
              {micActive ? RYTHME.jeu.micEcoute : RYTHME.jeu.micInactif}
            </div>
            {/* Barre de niveau */}
            <div className="w-4/5 h-2 bg-surface-2 rounded-full overflow-hidden">
              <div className="h-full rounded-full" style={{
                width: `${Math.min(micLevel / (micThreshold * 3), 1) * 100}%`,
                background: micLevel > micThreshold ? '#4A6CF7' : 'var(--border-c)',
                transition: "width 0.05s",
              }}/>
            </div>
            {/* Marqueur seuil */}
            <div className="w-4/5 relative h-1">
              <div className="absolute top-0 w-0.5 h-1 rounded-sm" style={{ left: `${Math.min(1/3, 1) * 100}%`, background: '#4A6CF7' }}/>
            </div>
          </div>
        )}
        {phase === 'practice' && (
          <div className="w-full flex flex-col items-center gap-2 mt-3">
            <p className="text-[11px] text-app-muted text-center px-4 leading-snug" style={{ maxWidth: 340 }}>
              {RYTHME.resultats12.boucleConsigne}
            </p>
            <button
              onPointerDown={e => e.stopPropagation()}
              onPointerUp={e => e.stopPropagation()}
              onClick={stopPractice}
              className="border-none rounded-2xl cursor-pointer text-white text-base font-bold"
              style={{ padding: '14px 40px', background: 'linear-gradient(135deg,#f87171,#dc2626)', boxShadow: '0 8px 32px rgba(220,38,38,0.35)' }}
            >{RYTHME.resultats12.stop}</button>
          </div>
        )}
        {phase === 'results' && (
          <div
            className="w-full text-center text-sm font-bold"
            style={{ padding: '20px 0', color: 'var(--text-muted)', animation: 'pulse-hint 1.5s ease-in-out infinite' }}
          >
            {RYTHME.jeu.tapePourContinuer}
          </div>
        )}
        {phase === 'idle' && (
          <button
            onPointerDown={e => e.stopPropagation()}
            onClick={handleNext}
            className="w-full border-none rounded-2xl cursor-pointer text-white text-base font-bold"
            style={{ padding: '18px 0', background: 'linear-gradient(135deg,#4A6CF7,#8B5CF6)', boxShadow: '0 8px 32px rgba(74,108,247,0.4)' }}
          >
            {seriesMode ? RYTHME.accueil.commencerSerie : RYTHME.accueil.commencer}
          </button>
        )}
      </div>
    </div>
    </>
  );
}

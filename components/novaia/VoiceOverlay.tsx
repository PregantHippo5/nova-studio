'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type VoiceState = 'listening' | 'thinking' | 'speaking';
export type VoiceSub = { who: 'user' | 'ai'; text: string } | null;

const CSS = `
.nvo-orb{position:relative;width:11rem;height:11rem;display:grid;place-items:center}
.nvo-core{position:absolute;inset:1.6rem;border-radius:9999px;transition:transform .4s ease,opacity .4s ease}
.nvo-halo{position:absolute;inset:0;border-radius:9999px;opacity:.35}
.nvo-ring{position:absolute;inset:.2rem;border-radius:9999px;border:2px dashed currentColor;opacity:0}
@media (prefers-reduced-motion:no-preference){
  .nvo-listening .nvo-core{animation:nvo-breathe 3.2s ease-in-out infinite}
  .nvo-listening .nvo-halo{animation:nvo-breathe 3.2s ease-in-out infinite .4s}
  .nvo-thinking .nvo-core{opacity:.65;animation:nvo-breathe 1.6s ease-in-out infinite}
  .nvo-thinking .nvo-ring{opacity:.55;animation:nvo-spin 2.4s linear infinite}
  .nvo-speaking .nvo-core{animation:nvo-talk .9s ease-in-out infinite}
  .nvo-speaking .nvo-halo{animation:nvo-talk .9s ease-in-out infinite .25s}
}
@keyframes nvo-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
@keyframes nvo-talk{0%,100%{transform:scale(1)}30%{transform:scale(1.13)}60%{transform:scale(.97)}}
@keyframes nvo-spin{to{transform:rotate(360deg)}}
`;

/** Mode vocal en plein écran, épuré : une animation qui montre l'état (écoute / réflexion / parole), la dernière phrase en sous-titre et un seul bouton. */
export default function VoiceOverlay({
  state,
  label,
  sub,
  stopLabel,
  onStop,
}: {
  state: VoiceState;
  label: string;
  sub: VoiceSub;
  stopLabel: string;
  onStop: () => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!mounted) return;
    btn.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onStop();
    };
    window.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // la page derrière ne défile pas
    return () => {
      window.removeEventListener('keydown', key);
      document.body.style.overflow = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  // sous-titre : la fin du texte seulement (jamais un pavé) ; la réponse commence par sa première phrase
  const text = sub ? (sub.text.length > 240 ? sub.text.slice(0, 240).replace(/\s+\S*$/, '') + '…' : sub.text) : '';

  if (!mounted) return null;
  // dans <body> : le plein écran couvre vraiment tout (en-tête, pied de page), quel que soit le conteneur du chat
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-[100] flex flex-col items-center justify-between bg-paper px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
      <style>{CSS}</style>
      <div className="h-6" aria-hidden />
      <div className="flex w-full max-w-xl flex-col items-center gap-8">
        <div className={`nvo-orb nvo-${state} text-accent`} aria-hidden>
          <span className="nvo-halo bg-accent-soft" />
          <span className="nvo-ring" />
          <span className="nvo-core bg-accent" />
        </div>
        <p role="status" aria-live="polite" className="text-sm font-medium text-muted">
          {label}
        </p>
        <p
          aria-live="off"
          className={`min-h-[4.5rem] max-w-prose text-center text-lg leading-relaxed ${sub?.who === 'user' ? 'italic text-muted' : 'text-ink'}`}
        >
          {text && (sub?.who === 'user' ? `« ${text} »` : text)}
        </p>
      </div>
      <button
        ref={btn}
        type="button"
        onClick={onStop}
        className="rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-paper transition-opacity hover:opacity-85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {stopLabel}
      </button>
    </div>,
    document.body
  );
}

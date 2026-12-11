'use client';

import { useEffect, useRef, useState } from 'react';
import { DEFAULT_VOICE, VOICES, getVoice, setVoice, type VoiceLang } from '@/lib/novaia/voices';
import { fetchChunk } from '@/lib/novaia/voiceClient';

const SAMPLE: Record<VoiceLang, string> = {
  fr: 'Bonjour, je suis NovaIA. Voilà ma voix : tu peux en choisir une autre.',
  en: "Hello, I'm NovaIA. This is my voice: you can pick another one.",
};

/** Choix de la voix (3 en français, 3 en anglais) avec un bouton « Écouter ». Gardé sur l'appareil. */
export default function VoicePicker({ locale }: { locale: string }) {
  const ui = locale === 'en' ? 'en' : 'fr';
  const [sel, setSel] = useState<Record<VoiceLang, string>>({ fr: DEFAULT_VOICE.fr, en: DEFAULT_VOICE.en });
  const [busy, setBusy] = useState<string | null>(null); // "fr:tom" pendant la préparation de l'aperçu
  const [err, setErr] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setSel({ fr: getVoice('fr'), en: getVoice('en') });
    return () => {
      audio.current?.pause();
    };
  }, []);

  const choose = (lang: VoiceLang, id: string) => {
    setVoice(lang, id);
    setSel((p) => ({ ...p, [lang]: id }));
  };

  const listen = async (lang: VoiceLang, id: string) => {
    setErr(false);
    setBusy(`${lang}:${id}`);
    try {
      const url = await fetchChunk(SAMPLE[lang], lang, id);
      if (!url) {
        setErr(true);
        return;
      }
      audio.current?.pause();
      const a = new Audio(url);
      audio.current = a;
      await a.play().catch(() => setErr(true));
    } finally {
      setBusy(null);
    }
  };

  const T = ui === 'en'
    ? { title: 'Voice', fr: 'French voice', en: 'English voice', listen: 'Listen', loading: '…', note: 'Saved on this device. The first sample of a voice can take a few seconds.', error: 'The voice is not available right now.' }
    : { title: 'Voix', fr: 'Voix française', en: 'Voix anglaise', listen: 'Écouter', loading: '…', note: 'Gardé sur cet appareil. Le premier aperçu d’une voix peut prendre quelques secondes.', error: 'La voix n’est pas disponible pour l’instant.' };

  return (
    <div className="mt-5 rounded-[20px] border border-line/70 p-4 text-[0.82rem] leading-relaxed text-ink/85">
      <p className="text-[0.78rem] font-semibold text-muted">{T.title}</p>
      {(['fr', 'en'] as VoiceLang[]).map((lang) => (
        <div key={lang} className="mt-3">
          <p className="text-[0.75rem] text-muted">{lang === 'fr' ? T.fr : T.en}</p>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {VOICES[lang].map((v) => {
              const active = sel[lang] === v.id;
              const key = `${lang}:${v.id}`;
              return (
                <div key={v.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => choose(lang, v.id)}
                    aria-pressed={active}
                    className={`min-w-0 flex-1 rounded-2xl border px-3 py-1.5 text-left transition-colors ${
                      active ? 'border-accent bg-accent/10 text-ink' : 'border-line bg-mist/70 text-ink/85 hover:border-accent/50'
                    }`}
                  >
                    <span className="font-semibold">{v.label}</span>
                    <span className="ml-2 text-[0.74rem] text-muted">{v.hint[ui]}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void listen(lang, v.id)}
                    disabled={busy !== null}
                    className="shrink-0 rounded-full border border-line px-3 py-1 text-[0.76rem] text-ink transition-colors hover:border-accent/60 disabled:opacity-50"
                  >
                    {busy === key ? T.loading : T.listen}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <p className="mt-3 text-[0.72rem] text-muted">{err ? T.error : T.note}</p>
    </div>
  );
}

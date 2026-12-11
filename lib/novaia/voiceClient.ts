// lib/novaia/voiceClient.ts
//
// Mode vocal mains libres (navigateur) :
//  - détection de voix (VAD) : on mesure l'énergie du micro ; quand tu parles, on enregistre, quand tu te tais ~1 s, on envoie ;
//  - l'enregistrement est fait en PCM 16 kHz mono puis écrit en WAV : aucun problème de codec, Whisper le lit partout ;
//  - lecture de la réponse par la voix du serveur (Piper), avec repli sur la voix du navigateur.
// Rien n'est envoyé tant que tu ne parles pas, et rien n'est enregistré avant le clic sur « Mode vocal ».
import { getVoice } from '@/lib/novaia/voices';
import { chunks, plainForSpeech } from '@/lib/novaia/voice';
import { fillerList, type FillerKind } from '@/lib/novaia/voiceFlow';

const RATE = 16000;
const SILENCE_MS = 1400; // pause tolérée avant d'envoyer (réfléchir à voix haute ne coupe plus la phrase)
const MIN_SPEECH_MS = 350;
const MAX_SECONDS = 20;
const PRE_ROLL = 0.4 * RATE;

export type Listener = { stop: () => void; pause: () => void; resume: () => void };

function downsample(input: Float32Array, ratio: number): Float32Array {
  if (ratio <= 1.001) return new Float32Array(input);
  const n = Math.floor(input.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.min(input.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += input[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

export function wavDataUrl(chunksIn: Float32Array[], total: number): string {
  const pcm = new Int16Array(total);
  let o = 0;
  for (const c of chunksIn)
    for (let i = 0; i < c.length; i++) {
      const v = Math.max(-1, Math.min(1, c[i]));
      pcm[o++] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const dv = new DataView(buf);
  const w = (off: number, s: string) => [...s].forEach((ch, i) => dv.setUint8(off + i, ch.charCodeAt(0)));
  w(0, 'RIFF');
  dv.setUint32(4, 36 + pcm.length * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, RATE, true);
  dv.setUint32(28, RATE * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data');
  dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:audio/wav;base64,' + btoa(bin);
}

export async function startListener(opts: {
  onSpeechStart?: () => void;
  onLevel?: (rms: number) => void; // niveau du micro (pour animer l'écran vocal)
  onUtterance: (wav: string) => void;
}): Promise<Listener> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute);
  mute.connect(ctx.destination);
  const ratio = ctx.sampleRate / RATE;

  let paused = false;
  let speaking = false;
  let voicedRun = 0;
  let noise = 0.008;
  let pre: Float32Array[] = [];
  let preN = 0;
  let utter: Float32Array[] = [];
  let utterN = 0;
  let startedAt = 0;
  let lastVoice = 0;

  const reset = () => {
    speaking = false;
    voicedRun = 0;
    pre = [];
    preN = 0;
    utter = [];
    utterN = 0;
  };

  proc.onaudioprocess = (e) => {
    if (paused) return;
    const ds = downsample(e.inputBuffer.getChannelData(0), ratio);
    let sum = 0;
    for (let i = 0; i < ds.length; i++) sum += ds[i] * ds[i];
    const rms = Math.sqrt(sum / Math.max(1, ds.length));
    opts.onLevel?.(rms);
    const now = performance.now();
    const voiced = rms > Math.max(0.02, noise * 3.5);

    if (!speaking) {
      pre.push(ds);
      preN += ds.length;
      while (preN > PRE_ROLL && pre.length > 1) preN -= (pre.shift() as Float32Array).length;
      if (voiced) voicedRun++;
      else {
        voicedRun = 0;
        noise = noise * 0.97 + rms * 0.03; // bruit de fond estimé quand personne ne parle
      }
      if (voicedRun >= 3) {
        speaking = true;
        utter = [...pre];
        utterN = preN;
        startedAt = now;
        lastVoice = now;
        opts.onSpeechStart?.();
      }
      return;
    }

    utter.push(ds);
    utterN += ds.length;
    if (voiced) lastVoice = now;
    if (now - lastVoice > SILENCE_MS || utterN > RATE * MAX_SECONDS) {
      const spokenMs = lastVoice - startedAt;
      const wav = spokenMs >= MIN_SPEECH_MS ? wavDataUrl(utter, utterN) : null;
      reset();
      if (wav) opts.onUtterance(wav);
    }
  };

  return {
    pause: () => {
      paused = true;
      reset();
    },
    resume: () => {
      reset();
      paused = false;
    },
    stop: () => {
      paused = true;
      proc.onaudioprocess = null;
      try {
        proc.disconnect();
        src.disconnect();
        mute.disconnect();
      } catch {
        /* déjà déconnecté */
      }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => undefined);
    },
  };
}

// ----------------------------------------------------------------------------------------------- lecture (voix du serveur)

let audioEl: HTMLAudioElement | null = null;
let ttsToken = 0;
const SILENCE_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

/** À appeler dans un clic : débloque la lecture audio (iOS / Chrome n'autorisent le son qu'après un geste). */
export function unlockAudio(): void {
  if (!audioEl) audioEl = new Audio();
  audioEl.src = SILENCE_WAV;
  void audioEl.play().catch(() => undefined);
}

export function stopServerTts(): void {
  ttsToken++;
  stopFiller();
  if (audioEl) {
    audioEl.pause();
    audioEl.removeAttribute('src');
  }
}

/** Voix choisie par la personne pour cette langue ; `voice` sert à l'aperçu d'une autre voix. */
export async function fetchChunk(text: string, lang: 'fr' | 'en', voice?: string): Promise<string | null> {
  const v = voice ?? getVoice(lang);
  // 2 essais : la première demande d'une voix peut tomber pendant que le Space la télécharge ou se réveille
  for (let essai = 0; essai < 2; essai++) {
    try {
      const r = await fetch('/api/novaia/voice/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': lang },
        body: JSON.stringify({ text, locale: lang, voice: v }),
      });
      if (r.status === 429) return null;
      if (r.ok) {
        const d = (await r.json().catch(() => null)) as { audio?: unknown } | null;
        if (d && typeof d.audio === 'string' && d.audio.startsWith('data:audio/')) return d.audio;
      }
    } catch {
      /* on réessaie une fois */
    }
  }
  return null;
}

/** Lit la réponse avec la voix du serveur. Retourne false si impossible dès le début (l'appelant se replie sur la voix du navigateur). */
export async function playServerTts(markdown: string, lang: 'fr' | 'en', onEnd: () => void): Promise<boolean> {
  const parts = chunks(plainForSpeech(markdown)).flatMap((c) => (c.length > 380 ? (c.match(/.{1,380}(\s|$)/g) ?? [c]) : [c])).slice(0, 12);
  if (parts.length === 0) {
    onEnd();
    return true;
  }
  stopServerTts();
  const mine = ttsToken;
  if (!audioEl) audioEl = new Audio();
  const el = audioEl;
  const pending: Promise<string | null>[] = [];
  const get = (i: number) => (pending[i] ??= fetchChunk(parts[i], lang));
  const first = await get(0);
  if (mine !== ttsToken) return true; // interrompu pendant l'attente
  if (!first) return false;
  const playUrl = (url: string) =>
    new Promise<boolean>((resolve) => {
      el.onended = () => resolve(true);
      el.onerror = () => resolve(false);
      el.src = url;
      el.play().catch(() => resolve(false));
    });
  void (async () => {
    for (let i = 0; i < parts.length; i++) {
      if (mine !== ttsToken) return;
      const url = i === 0 ? first : await get(i);
      if (mine !== ttsToken) return;
      if (!url) break;
      if (i + 1 < parts.length) void get(i + 1); // on prépare la suite pendant qu'on parle
      const ok = await playUrl(url);
      if (!ok) break;
    }
    if (mine === ttsToken) onEnd();
  })();
  return true;
}


// ------------------------------------------------------------------------------- lecture PENDANT que la réponse s'écrit
// Au lieu d'attendre la fin de la réponse, on lit chaque phrase dès qu'elle est terminée : la voix démarre ~3 s après la question
// au lieu de « temps de génération + temps de synthèse ». La suite est synthétisée pendant qu'on parle.
export type LiveSpeaker = {
  push: (fullText: string, final: boolean) => void; // texte COMPLET reçu jusqu'ici (markdown accepté)
  cancel: () => void;
  started: () => boolean;
  failed: () => boolean;
};

const RESUME_START = /^(en résumé|en resume|en bref|in summary|to sum up|in short)\b/i; // le Space retire ce paragraphe dans la version finale : on ne le lit pas en avance

export function createLiveSpeaker(
  lang: 'fr' | 'en',
  o: { onStart: (firstText: string) => void; onEnd: () => void; waitFiller: () => Promise<void> }
): LiveSpeaker {
  stopServerTts(); // incrémente le jeton : toute lecture précédente s'arrête
  const mine = ttsToken;
  if (!audioEl) audioEl = new Audio();
  const el = audioEl;
  const parts: string[] = [];
  const audios: Promise<string | null>[] = [];
  const get = (i: number) => (audios[i] ??= fetchChunk(parts[i], lang));
  let consumed = 0; // caractères du texte « lisible » déjà mis en file
  let isFinal = false;
  let running = false;
  let wake: (() => void) | null = null;
  let startedFlag = false;
  let failedFlag = false;
  let ended = false;

  const take = (plain: string, last: boolean) => {
    for (;;) {
      const rest = plain.slice(consumed);
      if (!rest.trim()) return;
      let cut = -1;
      const re = /[.!?…]+(?=\s|$)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(rest))) {
        const end = m.index + m[0].length;
        const need = parts.length === 0 ? 25 : 70; // la 1re tranche est courte (démarrage rapide), les suivantes un peu plus longues
        if (end >= need || (last && end >= rest.trimEnd().length)) {
          cut = end;
          break;
        }
      }
      if (cut < 0 && !last && rest.length > 230) {
        const k = rest.lastIndexOf(', ', 200);
        cut = k > 40 ? k + 1 : 200;
      }
      if (cut < 0) {
        if (!last) return; // phrase pas encore finie
        cut = rest.length;
        if (cut > 380) {
          const k = rest.lastIndexOf('. ', 380);
          cut = k > 60 ? k + 1 : 380;
        }
      }
      const piece = rest.slice(0, cut).trim();
      if (!last && RESUME_START.test(piece)) return;
      consumed += cut;
      if (piece) parts.push(piece);
      if (parts.length >= 14) return;
    }
  };

  const pump = () => {
    if (running) return;
    running = true;
    void (async () => {
      let i = 0;
      for (;;) {
        if (mine !== ttsToken) return;
        if (i < parts.length) {
          const url = await get(i);
          if (mine !== ttsToken) return;
          if (!url) {
            failedFlag = true;
            return;
          }
          if (i === 0) {
            await o.waitFiller();
            if (mine !== ttsToken) return;
            startedFlag = true;
            o.onStart(parts[0]);
          }
          if (i + 1 < parts.length) void get(i + 1);
          const ok = await new Promise<boolean>((resolve) => {
            el.onended = () => resolve(true);
            el.onerror = () => resolve(false);
            el.src = url;
            el.play().catch(() => resolve(false));
          });
          if (!ok) {
            failedFlag = startedFlag ? false : true;
            if (startedFlag) break;
            return;
          }
          i++;
        } else if (isFinal) {
          break;
        } else {
          await new Promise<void>((r) => {
            wake = r;
          });
          wake = null;
        }
      }
      if (mine === ttsToken && !ended) {
        ended = true;
        o.onEnd();
      }
    })();
  };

  return {
    push(full, final) {
      if (mine !== ttsToken || failedFlag || ended) return;
      isFinal = isFinal || final;
      take(plainForSpeech(full), final);
      if (parts.length > 0) pump();
      else if (final && !running) {
        ended = true; // rien à lire
        o.onEnd();
      }
      wake?.();
    },
    cancel() {
      if (mine === ttsToken) stopServerTts();
      ended = true;
    },
    started: () => startedFlag,
    failed: () => failedFlag,
  };
}

// ------------------------------------------------------------------------------- phrases d'attente (masquent la latence)
// Préparées à l'avance avec la MÊME voix que les réponses (Piper), mises en mémoire : au moment de s'en servir, aucune attente.
const fillerAudio = new Map<string, string>(); // "fr|texte" -> data URL audio
let fillerEl: HTMLAudioElement | null = null;
let fillerDone: Promise<void> = Promise.resolve();
const fillerLoading = new Set<string>();

// Ce qu'on prépare : les 3 phrases « neutres », 1 phrase par situation (recherche, calcul, réflexion), 2 pour « encore un peu » = 8 appels de voix, une seule fois par langue.
const PREPARE: [FillerKind, number[]][] = [['generic', [0, 1, 2]], ['recherche', [0]], ['calcul', [0]], ['reflexion', [0]], ['encore', [0, 1]]];

export async function prefetchFillers(lang: 'fr' | 'en', alive: () => boolean): Promise<void> {
  const vk = lang + '|' + getVoice(lang);
  if (fillerLoading.has(vk)) return;
  fillerLoading.add(vk);
  try {
    for (const [kind, idx] of PREPARE) {
      for (const i of idx) {
        const text = fillerList(kind, lang)[i];
        const key = vk + '|' + text;
        if (fillerAudio.has(key)) continue;
        if (!alive()) {
          fillerLoading.delete(vk); // interrompu : une prochaine session reprendra
          return;
        }
        const url = await fetchChunk(text, lang);
        if (url) fillerAudio.set(key, url);
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  } catch {
    fillerLoading.delete(vk);
  }
}

/** Joue une phrase d'attente prête (variante choisie par `n`, pour ne pas répéter). Silence si rien n'est prêt : mieux vaut rien qu'une autre voix. */
export function playFiller(kind: FillerKind, lang: 'fr' | 'en', n = 0): boolean {
  const ready = fillerList(kind, lang)
    .map((t) => fillerAudio.get(lang + '|' + getVoice(lang) + '|' + t))
    .filter((u): u is string => !!u);
  if (ready.length === 0) return false;
  const url = ready[n % ready.length];
  stopFiller();
  const el = (fillerEl ??= new Audio());
  fillerDone = new Promise<void>((resolve) => {
    el.onended = () => resolve();
    el.onerror = () => resolve();
    el.src = url;
    el.play().catch(() => resolve());
  });
  return true;
}

export function fillerBusy(): boolean {
  return !!fillerEl && !!fillerEl.src && !fillerEl.paused && !fillerEl.ended;
}

/** Se résout quand la phrase d'attente en cours est finie (tout de suite s'il n'y en a pas) : la réponse attend son tour au lieu de la couper. */
export function whenFillerDone(): Promise<void> {
  return fillerBusy() ? Promise.race([fillerDone, new Promise<void>((r) => setTimeout(r, 4000))]) : Promise.resolve();
}

export function stopFiller(): void {
  if (fillerEl) {
    fillerEl.onended = null;
    fillerEl.pause();
    fillerEl.removeAttribute('src');
  }
}

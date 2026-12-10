import type { Lang } from '../store/prefsStore';

/**
 * 豆豆's voice: the browser's own speech synthesis (Web Speech API), so it
 * needs no server or API key. Which voices exist depends on the system and
 * browser: Edge has natural neural voices (including child voices), Chrome
 * has Google's online voices, macOS and Windows have their own. The best one
 * is picked automatically, or the user chooses one.
 */

const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;

export const voiceSupported = !!synth;

let current: SpeechSynthesisUtterance | null = null;

/**
 * Voices that suit a small cartoon guide, best first: child and young natural
 * voices, then other natural / online voices, then the systems' regular ones.
 */
const PREFERRED: Record<Lang, RegExp[]> = {
  zh: [
    /xiaoyi/i, // Edge: young, lively
    /yunxia/i, // Edge: child
    /xiaoxiao/i,
    /xiaomo|xiaoshuang|xiaoyou/i,
    /google\s*(普通话|mandarin)/i,
    /tingting|ting-ting/i,
    /meijia/i,
    /^flo\b/i,
    /huihui|yaoyao/i,
    /^sandy\b/i,
  ],
  en: [/\bana\b/i, /aria|jenny/i, /google us english/i, /samantha/i, /^flo\b/i, /zira/i, /^sandy\b/i],
  fr: [
    /eloise/i, // Edge: child
    /denise/i,
    /vivienne/i,
    /google\s*fran[cç]ais/i,
    /am[eé]lie/i, // macOS
    /thomas/i, // macOS
    /hortense/i, // Windows
    /julie/i, // Windows
    /^flo\b/i,
    /^sandy\b/i,
  ],
};
/** macOS novelty and character voices: never chosen automatically, not offered */
const NOVELTY = /bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|fred|junior|ralph|kathy|grandpa|grandma|rocko|eddy|reed/i;

const langPrefix = (lang: Lang) => lang;
const normLang = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-').toLowerCase();
const MAIN_REGION: Record<Lang, RegExp> = { zh: /^zh-(cn|hans)/, en: /^en-(us|gb)/, fr: /^fr-fr/ };
const mainRegion = (lang: Lang) => MAIN_REGION[lang];

function rank(v: SpeechSynthesisVoice, lang: Lang): number {
  const i = PREFERRED[lang].findIndex((re) => re.test(v.name));
  const natural = /natural|online|neural|google/i.test(v.name) ? 0 : 1;
  const region = mainRegion(lang).test(normLang(v)) ? 0 : 1;
  return (i < 0 ? 100 : i) * 4 + region * 2 + natural;
}

/** the voices worth offering for a language, best first */
export function listVoices(lang: Lang): SpeechSynthesisVoice[] {
  return (synth?.getVoices() ?? [])
    .filter((v) => normLang(v).startsWith(langPrefix(lang)) && !NOVELTY.test(v.name))
    .sort((a, b) => rank(a, lang) - rank(b, lang));
}

const CHOICE_KEY = 'tour-voice';

/** the voice the user picked (by name), null = automatic */
export function voiceChoice(): string | null {
  try {
    return localStorage.getItem(CHOICE_KEY);
  } catch {
    return null;
  }
}

export function setVoiceChoice(name: string | null) {
  try {
    if (name) localStorage.setItem(CHOICE_KEY, name);
    else localStorage.removeItem(CHOICE_KEY);
  } catch {
    /* storage unavailable: automatic */
  }
}

function pickVoice(lang: Lang): SpeechSynthesisVoice | undefined {
  const voices = listVoices(lang);
  const chosen = voiceChoice();
  return (chosen && voices.find((v) => v.name === chosen)) || voices[0];
}

/**
 * A little higher than normal for a small character — but only a little:
 * natural voices sound strained when pitched up, child voices need nothing.
 */
function pitchFor(v: SpeechSynthesisVoice | undefined): number {
  if (!v) return 1.2;
  if (/xiaoyi|yunxia|\bana\b|eloise/i.test(v.name)) return 1.0;
  if (/natural|online|neural|google/i.test(v.name)) return 1.1;
  return 1.2;
}

/** what is read aloud: the bubble text without decoration the voice would spell out */
export function spokenText(text: string, lang: Lang) {
  const s = text.replace(/[～~]/g, '');
  if (lang === 'zh') return s.trim();
  return s.replace(/\s*m²/g, lang === 'fr' ? ' mètres carrés' : ' square metres').trim();
}

const SPEECH_LANG: Record<Lang, string> = { zh: 'zh-CN', en: 'en-US', fr: 'fr-FR' };

export function speak(text: string, lang: Lang, rateScale = 1) {
  if (!synth) return;
  const wasBusy = synth.speaking || synth.pending;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(spokenText(text, lang));
  u.lang = SPEECH_LANG[lang];
  const v = pickVoice(lang);
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  }
  u.pitch = pitchFor(v);
  const baseRate = lang === 'zh' ? 0.95 : 1.0;
  u.rate = Math.max(0.75, Math.min(1.85, baseRate * rateScale));
  u.onend = u.onerror = () => {
    if (current === u) current = null;
  };
  current = u;
  // Chrome can drop an utterance queued in the same tick as cancel()
  if (wasBusy) setTimeout(() => current === u && synth.speak(u), 80);
  else synth.speak(u);
}

export function stopVoice() {
  current = null;
  synth?.cancel();
}

export function pauseVoice() {
  synth?.pause();
}

export function resumeVoice() {
  synth?.resume();
}

/** still reading the current line out */
export function voiceBusy() {
  return !!current && !!synth && (synth.speaking || synth.pending || synth.paused);
}

/**
 * Browsers refuse speech until the visitor has clicked, tapped or pressed a
 * key on the page (a tour started on load, as /?demo does, would stay silent).
 * False where the browser cannot tell.
 */
export function voiceLocked() {
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return !!synth && !!ua && !ua.hasBeenActive;
}

/** calls back once, inside the visitor's first click, tap or key press (speech is allowed from there on) */
export function onVoiceUnlock(cb: () => void): () => void {
  if (!voiceLocked()) return () => {};
  const events = ['pointerdown', 'keydown'] as const;
  const off = () => events.forEach((e) => window.removeEventListener(e, h, true));
  const h = () => {
    off();
    cb();
  };
  events.forEach((e) => window.addEventListener(e, h, true));
  return off;
}

/** calls back when the browser's voice list changes (Chrome fills it in late) */
export function onVoicesChanged(cb: () => void): () => void {
  if (!synth) return () => {};
  synth.addEventListener('voiceschanged', cb);
  return () => synth.removeEventListener('voiceschanged', cb);
}

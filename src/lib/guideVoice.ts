import type { Lang } from '../store/prefsStore';

/**
 * 豆豆's voice: the browser's own speech synthesis (Web Speech API), so it
 * needs no server or API key and works offline where the system has voices.
 * A high pitch makes the system voice sound like a small cartoon character.
 */

const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;

export const voiceSupported = !!synth;

let current: SpeechSynthesisUtterance | null = null;

/** friendly-sounding voices, best first (macOS, Windows, Chrome's own); novelty voices are never picked */
const PREFERRED: Record<Lang, RegExp[]> = {
  zh: [/xiaoxiao/i, /tingting|ting-ting/i, /^flo\b/i, /google\s*(普通话|mandarin)/i, /huihui|yaoyao/i, /^sandy\b/i],
  en: [/aria|jenny/i, /samantha/i, /^flo\b/i, /google us english/i, /zira/i, /^sandy\b/i],
};
const NOVELTY = /bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|fred|junior|ralph|kathy|grandpa|grandma|rocko|eddy|reed/i;

/** best system voice for the language: a known friendly one, else any local voice for it */
function pickVoice(lang: Lang): SpeechSynthesisVoice | undefined {
  const prefix = lang === 'zh' ? 'zh' : 'en';
  const voices = (synth?.getVoices() ?? []).filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(prefix));
  const region = lang === 'zh' ? /zh-cn|zh-hans/i : /en-us|en-gb/i;
  for (const re of PREFERRED[lang]) {
    const v = voices.find((x) => re.test(x.name) && region.test(x.lang.replace('_', '-'))) ?? voices.find((x) => re.test(x.name));
    if (v) return v;
  }
  const usable = voices.filter((v) => !NOVELTY.test(v.name));
  return usable.find((v) => v.localService && region.test(v.lang.replace('_', '-'))) ?? usable[0] ?? voices[0];
}

/** what is read aloud: the bubble text without decoration the voice would spell out */
export function spokenText(text: string) {
  return text.replace(/[～~]/g, '').replace(/m²/g, ' square metres').trim();
}

export function speak(text: string, lang: Lang) {
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(lang === 'zh' ? text.replace(/[～~]/g, '') : spokenText(text));
  u.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
  const v = pickVoice(lang);
  if (v) u.voice = v;
  u.pitch = 1.6;
  u.rate = lang === 'zh' ? 1.0 : 1.05;
  u.onend = u.onerror = () => {
    if (current === u) current = null;
  };
  current = u;
  synth.speak(u);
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
  return !!current && !!synth && (synth.speaking || synth.pending);
}

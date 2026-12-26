// Premier — клиент: voice (общие переменные — в 01-core.js; файлы подключаются по порядку в chat.html)
/* ---------- голос: ввод и озвучка ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const TTS = 'speechSynthesis' in window;
let rec = null, SPEAK = null;
// Один экземпляр SR на фразу на телефонах. Не объединяем финал старого сеанса
// с результатами следующего: пользователь может намеренно повторить фразу.
const MIC_PHONE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MIC_ANDROID = /Android/i.test(navigator.userAgent);
const MIC = { on: false, stopping: false, timer: null, deadline: null, bad: 0, pending: null, writing: false, edited: null };
const MIC_LANG = /^en/i.test(navigator.language || '') ? navigator.language : 'en-US';
const MIC_ERR = { 'not-allowed': 'No access to the microphone. Allow it in the site settings (the lock icon in the address bar) and try again', 'service-not-allowed': 'Voice input does not work in this browser or app. Open Premier in Chrome or Safari', 'audio-capture': 'Microphone not found. Check that it is connected and not used by another app', network: 'Voice input needs the internet: the speech service of the browser did not respond. Check the connection and try again', 'language-not-supported': 'This browser cannot recognise English speech' };
const MIC_REVIEW = 'Dictation did not finish. Review the text and press Send again.';
const MIC_START_ERR = 'Voice input did not start. Try again or open Premier in Chrome';
const MIC_FALLBACK = 'Voice input is unavailable in this browser. Try dictation on your keyboard or device.';
const micInput = $('q');
const micButton = $('micBtn');
micButton.hidden = false;
function micUI() {
  const b = micButton;
  b.classList.toggle('on', MIC.on);
  b.classList.toggle('finishing', MIC.stopping);
  if (!MIC.on) b.classList.remove('hearing');
  b.disabled = MIC.stopping;
  b.dataset.coreTip = MIC.stopping ? 'Finishing dictation…' : MIC.on ? 'Stop recording' : 'Voice input';
  b.setAttribute('aria-label', b.dataset.coreTip);
  b.setAttribute('aria-pressed', String(MIC.on));
  b.setAttribute('aria-busy', String(MIC.stopping));
  $('send').setAttribute('aria-busy', String(!!MIC.pending));
}
micUI();
function micOwner() { return JSON.stringify([S.cur, S.proj]); }
function micDetach(abort) {
  clearTimeout(MIC.timer); clearTimeout(MIC.deadline);
  const r = rec; rec = null; MIC.edited = null;
  if (!r) return;
  r.onresult = r.onerror = r.onend = r.onspeechstart = r.onspeechend = null;
  if (abort) { try { r.abort(); } catch {} }
}
function micClose(message) {
  MIC.on = MIC.stopping = false; MIC.pending = null;
  micDetach(true); micUI();
  if (message) toast(message, 'warn');
}
// Запоминаем намерение отправить, а не промежуточную строку. Любая правка,
// смена чата, вложений, модели или уход со страницы отменяет отложенную отправку.
function micBeforeSend(t) {
  if (!MIC.on && !rec) return false;
  if (t !== micInput.value || MIC.pending) return true;
  if (!rec) { micClose(); return false; }
  MIC.edited?.();
  MIC.pending = { owner: micOwner(), model: S.model, files: PEND.slice(), pick: PICK };
  micStop(false);
  return true;
}
micInput.addEventListener('input', () => {
  if (MIC.writing) return;
  if (MIC.pending) micClose(); else MIC.edited?.();
});
micInput.addEventListener('compositionstart', () => { if (rec || MIC.on) micStop(true); });
function micStop(drop) {
  if (drop || !rec) { micClose(); return; }
  MIC.on = false; clearTimeout(MIC.timer);
  if (MIC.stopping) { micUI(); return; }
  MIC.stopping = true; micUI();
  const r = rec;
  MIC.deadline = setTimeout(() => { if (rec === r) micClose(MIC_REVIEW); }, 3000);
  try { r.stop(); } catch { if (rec === r) micClose(MIC_REVIEW); }
}
function micJoin(a, b) {
  b = b.trim();
  return !b ? a : a + (a && !/\s$/u.test(a) && !/^[,.;:!?…)]/u.test(b) ? ' ' : '') + b;
}
function micText(rows) {
  let text = '';
  for (let i = 0; i < rows.length; i++) {
    const t = (rows[i][0]?.transcript || '').trim();
    if (!t) continue;
    const prev = MIC_ANDROID && text.toLowerCase(), next = MIC_ANDROID && t.toLowerCase();
    // На Android следующий результат иногда включает весь предыдущий.
    if (MIC_ANDROID && prev && (next === prev || next.startsWith(prev + ' '))) text = t;
    else text = micJoin(text, t);
  }
  return text;
}
// resultIndex указывает на строку результата, не на новое слово. После правки
// фиксируем пользовательский текст и пропускаем уже показанные слова гипотезы.
function micWords(text) { return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu)); }
function micSession() {
  if (!MIC.on || rec || document.hidden) { if (document.hidden) micClose(); return; }
  const q = micInput, owner = micOwner(), started = Date.now();
  let r;
  try { r = new SR(); } catch { micClose(MIC_FALLBACK); return; }
  rec = r;
  r.lang = MIC_LANG; r.interimResults = true; r.continuous = !MIC_PHONE; r.maxAlternatives = 1;
  let base = q.value, shown = base, raw = '', skip = 0, final = false, fragment = '';
  MIC.edited = () => {
    if (shown === q.value) return;
    const words = micWords(raw);
    base = shown = q.value; skip = Math.max(skip, words.length);
    const tail = words.at(-1)?.[0] || '';
    // Если изменили начало фразы, разрешаем дописать неизменённое последнее слово.
    fragment = !final && tail && raw.endsWith(tail) && base.endsWith(tail) ? tail : '';
  };
  r.onspeechstart = () => { if (rec === r && MIC.on) micButton.classList.add('hearing'); };
  r.onspeechend = () => { if (rec === r) micButton.classList.remove('hearing'); };
  r.onresult = e => {
    if (rec !== r) return;
    if (owner !== micOwner() || document.hidden) { micClose(); return; }
    if (q.value !== shown) {
      if (MIC.pending) { micClose(); return; }
      MIC.edited();
    }
    const text = micText(e.results);
    if (!text) { final = false; return; }
    raw = text; final = e.results[e.results.length - 1].isFinal === true;
    const words = skip ? micWords(text) : [];
    const start = skip ? words[skip]?.index : 0;
    const tail = words[skip - 1];
    const value = fragment && tail?.[0].startsWith(fragment)
      ? base + text.slice(tail.index + fragment.length)
      : start == null ? base : micJoin(base, text.slice(start));
    if (value === shown) return;
    const editing = document.activeElement === q && (q.selectionStart !== q.value.length || q.selectionEnd !== q.value.length);
    const a = q.selectionStart, b = q.selectionEnd, dir = q.selectionDirection;
    q.value = shown = value;
    if (editing) q.setSelectionRange(Math.min(a, value.length), Math.min(b, value.length), dir);
    MIC.writing = true;
    try { q.dispatchEvent(new Event('input', { bubbles: true })); } finally { MIC.writing = false; }
  };
  r.onerror = e => {
    if (rec !== r || e.error === 'no-speech') return;
    micClose(MIC_ERR[e.error] || MIC_REVIEW);
  };
  r.onend = () => {
    if (rec !== r) return;
    const pending = MIC.pending;
    micDetach(false); micButton.classList.remove('hearing');
    if (owner !== micOwner() || document.hidden) { micClose(); return; }
    if (raw && !final) { micClose(MIC_REVIEW); return; }
    if (MIC.on) {
      // Тишина не выключает режим. Ограничиваем только серию мгновенных сбоев.
      MIC.bad = !raw && Date.now() - started < 700 ? MIC.bad + 1 : 0;
      if (MIC.bad >= 3) { micClose(MIC_START_ERR); return; }
      MIC.timer = setTimeout(micSession, raw ? 250 : 450);
      return;
    }
    micClose();
    if (pending) {
      if (q.value !== shown || pending.owner !== micOwner() || pending.model !== S.model || pending.pick !== PICK ||
          pending.files.length !== PEND.length || pending.files.some((f, i) => f !== PEND[i]) || busyMap.has(S.cur)) return;
      send(q.value);
    } else if (!MIC_PHONE && document.activeElement === micButton) q.focus();
  };
  try { r.start(); } catch { micClose(MIC_START_ERR); }
}
function toggleMic() {
  if (!SR) { micInput.focus(); toast(MIC_FALLBACK); return; }
  if (MIC.on || rec) { micStop(false); return; }
  if (typeof stopSpeak === 'function') stopSpeak();
  MIC.on = true; MIC.bad = 0; micUI(); micSession();
  if (MIC.on) toast('Speak now… Tap the microphone again to finish');
}
document.addEventListener('visibilitychange', () => { if (document.hidden) micStop(true); });
window.addEventListener('pagehide', () => micStop(true));
/* ---------- озвучка: голос на сервере (RHVoice), запасной — голос браузера ---------- */
let SPEAK_LOAD = false, AUD = null, KEEP = null;
const VPREF = () => { try { return JSON.parse(localStorage.getItem('premier-voice') || '{}'); } catch { return {}; } };
const setVPref = (o) => localStorage.setItem('premier-voice', JSON.stringify({ ...VPREF(), ...o }));
fetch('/api/tts').then((r) => (r.ok ? r.json() : null)).then((d) => { VOICES = d?.voices || []; if (VOICES.length) renderChat(); }).catch(() => {});
// текст ответа → текст для чтения вслух: без разметки, кода и ссылок; числа, валюты и сокращения — словами
function speakText(t) {
  return String(t || '')
    .replace(/```[\s\S]*?(```|$)/g, '\nCode example — see the screen.\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/(?:www\.)?([^\/\s)]+)[^\s)]*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[ \t]*\|?[ \t:|-]*-{3,}[ \t:|-]*$/gm, '')
    .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_, r) => r.split('|').map((x) => x.trim()).filter(Boolean).join(', ') + '.')
    .replace(/^#{1,6}\s*(.+?)\s*$/gm, '$1.')
    .replace(/^\s*[-*•+]\s+/gm, '').replace(/^\s*>\s?/gm, '')
    .replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d)\s*₽/g, '$1 rubles').replace(/₽/g, 'rubles').replace(/(\d)\s*руб(?![а-яё])\.?/g, '$1 rubles')
    .replace(/\$\s*(\d[\d.,]*)/g, '$1 dollars').replace(/(\d)\s*\$/g, '$1 dollars').replace(/(\d)\s*€/g, '$1 euros').replace(/€\s*(\d[\d.,]*)/g, '$1 euros')
    .replace(/(\d)\s*%/g, '$1 percent').replace(/(\d)\s*°C?/g, '$1 degrees')
    .replace(/(?<!\p{L})т\.\s?е\./gu, 'that is').replace(/(?<!\p{L})т\.\s?д\./gu, 'so on').replace(/(?<!\p{L})т\.\s?п\./gu, 'the like').replace(/(?<!\p{L})т\.\s?к\./gu, 'because')
    .replace(/(?<!\p{L})напр\./gu, 'for example').replace(/(?<!\p{L})г\.\s(?=[А-ЯЁ])/gu, 'city ').replace(/(\d)\s?г\.(?!\p{L})/gu, '$1 year').replace(/(\d)\s?млн(?!\p{L})\.?/gu, '$1 million').replace(/(\d)\s?млрд(?!\p{L})\.?/gu, '$1 billion').replace(/(\d)\s?тыс(?!\p{L})\.?/gu, '$1 thousand')
    .replace(/\s(—|–|-)\s/g, ', ').replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
    .replace(/[*_~#|<>]/g, '').replace(/[ \t]+/g, ' ')
    .replace(/([^.!?:;,\n])\s*\n+/g, '$1.\n').replace(/\n{2,}/g, '\n').replace(/\.{2,}/g, '.').replace(/([!?])\./g, '$1')
    .trim().slice(0, 12000);
}
// режем на фразы: первая — короткая, чтобы звук пошёл быстрее
function speakChunks(text) {
  text = text.replace(/\s*\n\s*/g, ' '); const parts = text.match(/[^.!?…]+(?:[.!?…]+|$)/g) || [text], out = []; let c = '';
  for (const p of parts) { const lim = out.length ? 260 : 140; if ((c + p).length > lim && c.trim()) { out.push(c.trim()); c = p; } else c += p; }
  if (c.trim()) out.push(c.trim());
  return out.flatMap((x) => (x.length > 500 ? x.match(/.{1,480}(\s|$)/g) : [x])).map((x) => x.trim()).filter((x) => /[\p{L}\p{N}]/u.test(x));
}
function silentWav() { const n = 400, b = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, s) => [...s].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 22050, true); b.setUint32(28, 44100, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); }
function stopSpeak() {
  if (TTS) speechSynthesis.cancel(); clearInterval(KEEP); KEEP = null;
  if (AUD) { AUD.stop = true; try { AUD.audio.pause(); } catch {} AUD.wake?.(); AUD = null; }
  const was = SPEAK; SPEAK = null; SPEAK_LOAD = false; if (was) renderChat();
}
function speak(mid, txt) {
  if (MIC.on || rec) micStop(true);
  if (SPEAK === mid) { stopSpeak(); return; }
  stopSpeak();
  const text = speakText(txt ?? findMsg(mid)?.t); if (!text) return;
  SPEAK = mid; SPEAK_LOAD = !!VOICES.length; renderChat();
  if (VOICES.length) speakNeural(mid, text); else speakBrowser(mid, text);
}
// скорость задаёт сервер (без искажений); если её сменили во время чтения — досдвигаем плеером
const VRATE = (ses) => (+VPREF().rate || 1) / (ses.rate || 1);
async function speakNeural(mid, text) {
  const pref = VPREF(), voice = (VOICES.find((v) => v.id === pref.voice) || VOICES[0]).id, rate = +pref.rate || 1;
  const chunks = speakChunks(text), ses = { mid, stop: false, rate, audio: new Audio() }; AUD = ses;
  ses.audio.preservesPitch = true; ses.audio.src = silentWav(); ses.audio.play().catch(() => {}); // разблокирует звук на iPhone, пока идёт запрос
  const jobs = [];
  const want = (i) => { if (i < chunks.length && !jobs[i]) { jobs[i] = fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: chunks[i], voice, rate }) }).then((r) => { if (!r.ok) throw new Error('tts ' + r.status); return r.blob(); }); jobs[i].catch(() => {}); } return jobs[i]; };
  let i = 0;
  try {
    for (; i < chunks.length; i++) {
      want(i); want(i + 1); want(i + 2);
      const blob = await jobs[i]; if (ses.stop) return;
      if (SPEAK_LOAD) { SPEAK_LOAD = false; renderChat(); }
      const url = URL.createObjectURL(blob); ses.audio.src = url; ses.audio.playbackRate = VRATE(ses);
      await new Promise((ok, fail) => { ses.wake = ok; ses.audio.onended = ok; ses.audio.onerror = fail; ses.audio.play().catch(fail); });
      URL.revokeObjectURL(url); jobs[i] = null; if (ses.stop) return;
    }
  } catch {
    if (ses.stop) return;
    if (i === 0 && TTS) { AUD = null; SPEAK_LOAD = false; renderChat(); speakBrowser(mid, text); return; } // сервер не ответил — читаем голосом браузера
    toast('Could not read the response aloud', 'bad');
  } finally { if (AUD === ses) { AUD = null; SPEAK = null; SPEAK_LOAD = false; renderChat(); } }
}
function speakBrowser(mid, text) {
  if (!TTS) { SPEAK = null; renderChat(); toast('Text-to-speech is not available in this browser', 'bad'); return; }
  const ss = speechSynthesis, ru = /[а-яё]/i.test(text), lang = ru ? 'ru' : 'en', rate = +VPREF().rate || 1;
  const voices = ss.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang));
  const voice = voices.find((v) => /natural|neural|online|google|milena|yuri|irina|svetlana|dmitry|pavel/i.test(v.name)) || voices[0];
  const chunks = speakChunks(text);
  chunks.forEach((ch, i) => {
    const u = new SpeechSynthesisUtterance(ch); u.lang = ru ? 'ru-RU' : 'en-US'; if (voice) u.voice = voice; u.rate = rate;
    if (i === chunks.length - 1) u.onend = u.onerror = () => { if (SPEAK === mid) { clearInterval(KEEP); KEEP = null; SPEAK = null; renderChat(); } };
    ss.speak(u);
  });
  // Chrome обрывает длинное чтение примерно через 15 секунд — периодически «будим» синтезатор
  clearInterval(KEEP); KEEP = setInterval(() => { if (!ss.speaking) return; ss.pause(); ss.resume(); }, 10000);
}
if (TTS) speechSynthesis.getVoices();

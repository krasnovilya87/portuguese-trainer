// Cloudflare Worker для кнопки «Добавить» и режима «Диалог» на сайте Portuguese-trainer.
//
// Что делает:
// 1. Принимает POST /add с текстом (любой язык) и PIN.
// 2. Просит Gemini сделать карточку и/или фразу и выбрать категорию.
// 3. Озвучивает новое португальское слово, пример и фразу голосом Antonio (pt-BR-AntonioNeural,
//    Microsoft Edge, см. edgetts.js), как и вся библиотека mp3. Если такой текст уже озвучен
//    в библиотеке, берёт готовый mp3. Голос Google не используется.
// 4. Одним коммитом дописывает всё в репозиторий на GitHub (decks.json, phrases.json,
//    conj.json, pics.json, translit.json, audio/*.mp3). GitHub Pages обновляет сайт сам.
//
// Секреты (вводятся в Cloudflare, в коде их нет):
//   GEMINI_API_KEY — ключ Gemini API (Google AI Studio)
//   GITHUB_TOKEN   — токен GitHub с правом Contents: Read and write только на этот репозиторий
//   APP_PIN        — PIN, который ты вводишь на сайте
// Переменные (wrangler.toml): GITHUB_REPO, GITHUB_BRANCH, GEMINI_MODEL, ALLOWED_ORIGINS

import { ptToRu } from '../ptru.mjs';
import { synthesize, workerConnect } from './edgetts.js';

const GH = 'https://api.github.com';

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/pic') return getPic(env.DB, url);
    // проверка озвучки после выкладки: одна и та же короткая фраза, без PIN
    if (req.method === 'GET' && url.pathname === '/tts/selftest') {
      try { const mp3 = await ttsCached('Olá, tudo bem?', env); return json({ ok: true, bytes: mp3.length }, 200, cors); }
      catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502, cors); }
    }
    if (req.method !== 'POST' || !['/add', '/state', '/pic', '/pic/save', '/dialog', '/tts'].includes(url.pathname)) {
      return json({ error: 'not_found' }, 404, cors);
    }
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'bad_json' }, 400, cors); }
    if (!env.APP_PIN || String(body.pin || '') !== String(env.APP_PIN)) {
      return json({ error: 'bad_pin' }, 401, cors);
    }
    if (url.pathname === '/pic' || url.pathname === '/pic/save') {
      try {
        const r = url.pathname === '/pic' ? await makePic(body, env) : await savePic(env.DB, body);
        return json(r, r.error ? 400 : 200, cors);
      } catch (e) { return json({ error: 'failed', detail: String(e && e.message || e) }, 500, cors); }
    }
    if (url.pathname === '/tts') {
      const text = String(body.text || '').trim().slice(0, 400);
      if (!text) return json({ error: 'empty' }, 400, cors);
      try {
        const mp3 = await ttsCached(text, env);
        return new Response(mp3, { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=86400', ...cors } });
      } catch (e) { return json({ error: 'tts_failed', detail: String(e && e.message || e) }, 502, cors); }
    }
    if (url.pathname === '/dialog') {
      try { const r = await checkDialog(body, env); return json(r, r.error ? 400 : 200, cors); }
      catch (e) { return json({ error: 'failed', detail: String(e && e.message || e) }, 500, cors); }
    }
    if (url.pathname === '/state') {
      try { return json(await syncState(env.DB, body.items), 200, cors); }
      catch (e) { return json({ error: 'failed', detail: String(e && e.message || e) }, 500, cors); }
    }
    const text = String(body.text || '').trim().slice(0, 500);
    if (!text) return json({ error: 'empty' }, 400, cors);
    try {
      let result;
      try {
        result = await addEntry(text, env);
      } catch (e) {
        // main успел измениться между чтением и записью: пробуем ещё раз с нуля
        if (e && e.code === 'ref_conflict') result = await addEntry(text, env);
        else throw e;
      }
      return json(result, 200, cors);
    } catch (e) {
      return json({ error: 'failed', detail: String(e && e.message || e) }, 500, cors);
    }
  },
};

// ===== Режим «Диалог» =====
// POST /dialog {pin, mode, ...}
// mode 'scene' (этап 1): {scene:{title, role, goal}, history:[{who:'ai'|'me', pt}], answer?} —
//   ИИ ведёт сценку: без answer начинает разговор, с answer (по-русски) говорит мысль ученика на pt-BR
//   и отвечает следующей репликой. Ответ: {me:{pt, note}|null, ai:{pt, ru}, done}.
// mode 'transcribe': {audio (base64), lang: 'ru'|'pt'} — только распознать речь Whisper'ом. Ответ: {heard}.
// mode 'speak' (этапы 2 и 3): {q, target, text, spoken} — проверить устный ответ. Ответ: {heard, ok, natural, note}.
export async function checkDialog(body, env, deps = {}) {
  const str = v => (typeof v === 'string' ? v.trim() : '');
  const q = str(body.q).slice(0, 300);
  const target = str(body.target).slice(0, 300);
  if (body.mode === 'transcribe') {
    // только распознать речь: текст вернётся в поле, где его можно поправить до проверки
    const audio = String(body.audio || '');
    if (!audio) return { error: 'no_audio' };
    if (audio.length > 6000000) return { error: 'audio_too_long' };
    const heard = await (deps.transcribe || transcribe)(audio, env, body.lang === 'ru' ? 'ru' : 'pt');
    return { heard: str(heard) };
  }
  if (body.mode === 'scene') return sceneTurn(body, env, deps);
  if (body.mode === 'translit') {
    // русская транскрипция для фраз (по тем же правилам, что у карточек)
    const texts = (Array.isArray(body.texts) ? body.texts : []).slice(0, 60).map(t => str(t).slice(0, 300));
    return { tl: texts.map(t => (t ? ptToRu(t) : '')) };
  }
  if (!q) return { error: 'no_question' };
  let heard = str(body.text).slice(0, 500);
  // spoken: текст пришёл из распознавания (возможно, поправлен руками), к пунктуации не придираемся
  const spoken = !!body.audio || body.spoken === true;
  if (body.audio) {
    const audio = String(body.audio);
    if (audio.length > 6000000) return { error: 'audio_too_long' };
    heard = await (deps.transcribe || transcribe)(audio, env, body.lang === 'ru' ? 'ru' : 'pt');
    if (!heard) return { heard: '', ok: false, natural: '', note: 'Не удалось разобрать речь. Попробуй ещё раз, ближе к микрофону.' };
  }
  if (!heard) return { error: 'empty' };
  const ask = deps.ask || (p => askGemini(p, env));
  const ai = await ask(dialogPrompt(q, heard, target, spoken));
  const ok = !!(ai && ai.ok === true);
  const natural = str(ai && ai.natural) || heard;
  return { heard, ok, natural, tl: ptToRu(natural), note: str(ai && ai.note) };
}

// Этап 1: живая сцена. ИИ играет роль (продавец, официант…), ученик отвечает по-русски,
// ИИ говорит его мысль естественно на pt-BR и отвечает следующей репликой по ситуации.
export async function sceneTurn(body, env, deps = {}) {
  const str = (v, n = 300) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const sc = body.scene || {};
  const scene = { title: str(sc.title, 120), role: str(sc.role, 120), goal: str(sc.goal, 200) };
  if (!scene.title) return { error: 'no_scene' };
  const history = (Array.isArray(body.history) ? body.history : []).slice(-24)
    .map(l => ({ who: l && l.who === 'me' ? 'me' : 'ai', pt: str(l && l.pt) }))
    .filter(l => l.pt);
  const answer = str(body.answer, 500);
  if (history.length && !answer) return { error: 'empty' };
  const ask = deps.ask || (p => askGemini(p, env));
  const ai = await ask(scenePrompt(scene, history, answer));
  const me = answer ? { pt: str(ai && ai.me && ai.me.pt), note: str(ai && ai.me && ai.me.note, 400) } : null;
  const next = { pt: str(ai && ai.ai && ai.ai.pt), ru: str(ai && ai.ai && ai.ai.ru) };
  if (me) me.tl = ptToRu(me.pt);
  next.tl = ptToRu(next.pt);
  if (answer && !me.pt) return { error: 'ИИ не смог составить фразу. Попробуй сказать по-другому.' };
  if (!next.pt) return { error: 'ИИ не ответил. Попробуй ещё раз.' };
  const mine = history.filter(l => l.who === 'me').length + (answer ? 1 : 0);
  return { me, ai: next, done: !!(ai && ai.done === true) || mine >= 8 };
}

export function scenePrompt(scene, history, answer) {
  const role = scene.role || 'подходящий по ситуации бразилец (выбери сам)';
  const log = history.map(l => `${l.who === 'me' ? 'Ученик' : 'Ты'}: ${l.pt}`).join('\n');
  const mine = history.filter(l => l.who === 'me').length;
  const task = answer
    ? `Ученик сейчас хочет ответить так (обычно по-русски, иногда вперемешку с португальским):
<<<${answer}>>>
1) Скажи его мысль так, как естественно сказал бы бразилец: коротко, разговорно, без слов, которых у ученика не было. Если ученик уже написал по-португальски, исправь ошибки.
2) Ответь на это как ${role}: следующая реплика по ситуации, которая реагирует именно на его ответ и ведёт сцену дальше.`
    : `Сцена только начинается. Начни разговор первой репликой как ${role}.`;
  return `Ты разыгрываешь сценку на бразильском португальском (pt-BR) с русскоговорящим учеником-мужчиной, который учит язык.
Ситуация: ${scene.title}. Ты играешь: ${role}.${scene.goal ? ` Ученик хочет: ${scene.goal}.` : ''}
Правила для твоих реплик: одно короткое предложение (до 12 слов), простая разговорная речь, как в жизни в Бразилии; задавай не больше одного вопроса за раз; веди сцену к естественному концу (оплата, прощание, договорились). Если ответ ученика непонятен или не по теме, переспроси по-доброму. Ученик ответил уже ${mine} раз; после 5–6 его ответов закругляй сцену.
${log ? `Разговор до сих пор:\n${log}\n` : ''}
${task}
Верни только JSON:
{
  "me": ${answer ? '{ "pt": "мысль ученика на естественном pt-BR", "note": "одно-два коротких предложения по-русски: на что обратить внимание в этой фразе" }' : 'null'},
  "ai": { "pt": "твоя следующая реплика на pt-BR", "ru": "её перевод на русский" },
  "done": true, если твоя реплика закрывает сцену (прощание, всё решено) и ученику больше не нужно отвечать; иначе false
}`;
}

export function dialogPrompt(q, answer, target, spoken) {
  const how = spoken
    ? 'устно (текст распознан автоматически, поэтому не придирайся к пунктуации, заглавным буквам и знакам ударения)'
    : 'письменно';
  const learned = target
    ? `Ученик заранее выучил такой ответ: "${target}". Совпадать дословно не нужно: главное, чтобы ответ был правильным, естественным и подходил к вопросу.\n`
    : '';
  return `Ты учитель бразильского португальского (pt-BR) для русскоговорящего ученика-мужчины.
Бразилец спросил ученика: "${q}"
Ученик ответил ${how}:
<<<${answer}>>>
${learned}
Оцени ответ и верни только JSON:
{
  "ok": true, если ответ подходит к вопросу, грамматически правильный и звучит естественно для бразильца; иначе false,
  "natural": "как это естественно сказал бы бразилец, сохраняя смысл ученика; если ответ уже хороший, верни его почти без изменений; если ученик ответил не по-португальски, переведи его ответ на pt-BR",
  "note": "одно-два коротких предложения по-русски: что исправлено и почему; если всё хорошо, коротко похвали"
}`;
}

async function transcribe(b64, env, language = 'pt') {
  const model = '@cf/openai/whisper-large-v3-turbo';
  const opts = { task: 'transcribe', language, vad_filter: true };
  let r;
  try {
    r = await env.AI.run(model, { audio: b64, ...opts });
  } catch (e) {
    // на случай, если модель ждёт массив байтов, а не base64
    const bin = atob(b64);
    const bytes = new Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    r = await env.AI.run(model, { audio: bytes, ...opts });
  }
  return String((r && r.text) || '').trim();
}

// ===== Синхронизация состояния сайта (D1) =====
// Каждая запись — ключ localStorage сайта, его значение (JSON-строка) и время правки (мс).
// Принимаем правки устройства (новее побеждает) и возвращаем всё состояние.
export async function syncState(db, items) {
  if (!db) throw new Error('no D1 binding');
  await db.exec('CREATE TABLE IF NOT EXISTS state (k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER NOT NULL)');
  const list = (Array.isArray(items) ? items : [])
    .filter(it => it && typeof it.k === 'string' && it.k.startsWith('pt-') && it.k.length <= 200
      && typeof it.v === 'string' && it.v.length <= 200000 && Number.isFinite(it.t))
    .slice(0, 500);
  if (list.length) {
    const up = db.prepare('INSERT INTO state (k, v, t) VALUES (?1, ?2, ?3) ' +
      'ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t WHERE excluded.t > state.t');
    await db.batch(list.map(it => up.bind(it.k, it.v, Math.floor(it.t))));
  }
  const { results } = await db.prepare('SELECT k, v, t FROM state').all();
  return { items: results };
}

// ===== Картинки-ассоциации (Workers AI + D1) =====
// Картинка привязана к карточке (k) и к тексту ассоциации (h — его хеш, считает сайт):
// поменял ассоциацию — будет новая картинка. Сайт сам уменьшает картинку до ~30 КБ
// и сохраняет её через /pic/save, а показывает через GET /pic?k=…&h=… (кешируется навсегда).
const PIC_LIMIT = 40; // картинок в сутки, чтобы не выйти за бесплатную квоту Workers AI
const PIC_STYLE = 'simple flat illustration, 2-3 soft colors, clean thick outlines, minimal details, ' +
  'one clear central subject, plain white background, no text, no letters, icon style';
const PIC_SYSTEM = 'You turn a memory association (usually in Russian) for a Portuguese word or phrase ' +
  'into an English prompt for an image model. Keep the user\'s own images and characters exactly; do not ' +
  'replace them with generic ones. Describe one concrete scene in at most 40 words; for a phrase, show the ' +
  'situation it describes. No text or letters in the picture. Output only the prompt.';
// Своё описание картинки: переводим почти дословно, сохраняя все детали
const PIC_DESC_SYSTEM = 'Translate the user\'s description of a picture (usually in Russian, often dictated by voice) ' +
  'into an English prompt for an image model. Keep every object, character, action, color, size and position ' +
  'the user mentions; add nothing new; drop filler words. At most 80 words. Output only the prompt.';
const picId = (k, h) => /^[\p{L}\p{N}]{1,120}$/u.test(k) && /^[0-9a-f]{1,16}$/.test(h);

async function picTables(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS pics (k TEXT NOT NULL, h TEXT NOT NULL, img TEXT NOT NULL, PRIMARY KEY (k, h))');
  await db.exec('CREATE TABLE IF NOT EXISTS pic_day (d TEXT PRIMARY KEY, n INTEGER NOT NULL)');
}

async function getPic(db, url) {
  const k = url.searchParams.get('k') || '', h = url.searchParams.get('h') || '';
  if (!db || !picId(k, h)) return new Response('bad', { status: 400 });
  await picTables(db);
  const row = await db.prepare('SELECT img FROM pics WHERE k = ?1 AND h = ?2').bind(k, h).first();
  if (!row) return new Response('none', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const bytes = Uint8Array.from(atob(row.img), ch => ch.charCodeAt(0));
  return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' } });
}

export async function makePic(body, env) {
  const word = String(body.word || '').slice(0, 200), assoc = String(body.assoc || '').trim().slice(0, 500);
  const desc = String(body.desc || '').trim().slice(0, 1500);
  if (!assoc && !desc) return { error: 'empty' };
  await picTables(env.DB);
  const d = new Date().toISOString().slice(0, 10);
  const day = await env.DB.prepare('SELECT n FROM pic_day WHERE d = ?1').bind(d).first();
  if (day && day.n >= PIC_LIMIT) return { error: 'limit' };
  await env.DB.prepare('INSERT INTO pic_day (d, n) VALUES (?1, 1) ON CONFLICT(d) DO UPDATE SET n = n + 1').bind(d).run();
  const llm = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
    messages: desc
      ? [{ role: 'system', content: PIC_DESC_SYSTEM }, { role: 'user', content: desc }]
      : [{ role: 'system', content: PIC_SYSTEM }, { role: 'user', content: `Word or phrase: ${word}\nAssociation: ${assoc}` }],
    max_tokens: desc ? 200 : 100,
  });
  const scene = String(llm && llm.response || desc || assoc).trim().replace(/^["']|["']$/g, '');
  const img = await env.AI.run('@cf/black-forest-labs/flux-1-schnell', { prompt: `${scene}. ${PIC_STYLE}`, steps: 4 });
  return { scene, image: img.image };
}

async function savePic(db, body) {
  const k = String(body.k || ''), h = String(body.h || ''), img = String(body.img || '');
  if (!picId(k, h) || !img || img.length > 300000 || !/^[A-Za-z0-9+/=]+$/.test(img)) return { error: 'bad_pic' };
  await picTables(db);
  await db.prepare('INSERT OR REPLACE INTO pics (k, h, img) VALUES (?1, ?2, ?3)').bind(k, h, img).run();
  return { ok: true };
}

// Озвучка голосом Antonio (Microsoft Edge). Готовый mp3 кладём в кэш Cloudflare на 30 дней,
// чтобы повтор той же реплики звучал сразу и не обращался к Microsoft ещё раз.
export async function ttsCached(text, env, deps = {}) {
  const voice = env.EDGE_TTS_VOICE || 'pt-BR-AntonioNeural';
  const cache = deps.cache || (typeof caches !== 'undefined' ? caches.default : null);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(voice + '|' + text)))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
  const key = new Request(`https://tts-cache.local/${voice}/${hash}.mp3`);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  }
  // связь с Microsoft иногда обрывается: повторяем с паузой
  const wait = deps.wait || (ms => new Promise(r => setTimeout(r, ms)));
  let mp3, last;
  for (const pause of [0, 700, 1500, 3000]) {
    if (pause) await wait(pause);
    try { mp3 = await (deps.synthesize || synthesize)(text, deps.connect || workerConnect, voice); break; }
    catch (e) { last = e; }
  }
  if (!mp3) throw last;
  if (cache) await cache.put(key, new Response(mp3, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=2592000' } }));
  return mp3;
}

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
  if (allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

// Тот же ключ, что и на сайте: нижний регистр, только буквы и цифры
export const normKey = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stripTags = s => String(s).replace(/<[^>]+>/g, '').trim();
const pad2 = n => String(n).padStart(2, '0');

// ===== Основной сценарий =====
export async function addEntry(text, env, deps = {}) {
  const gh = deps.gh || makeGitHub(env);
  const ask = deps.ask || (prompt => askGemini(prompt, env));
  const tts = deps.tts || (async t => toBase64(await ttsCached(t, env)));

  const head = await gh.headSha();
  const read = async p => ({ path: p, ...(await gh.readFile(p, head)) });
  const updated = { card: null, phrase: null };
  const [decksF, phrasesF, conjF, picsF, translitF] = await Promise.all(
    ['decks.json', 'phrases.json', 'conj.json', 'pics.json', 'translit.json'].map(read));
  const decks = JSON.parse(decksF.text);
  const phrases = JSON.parse(phrasesF.text);

  const given = splitGiven(text);
  const ai = normalizeAi(await ask(buildPrompt(text, decks, phrases)), decks, phrases, text);
  applyGiven(ai, given);
  // «фраза = перевод» для того, что уже есть: меняем перевод в старом, нового не создаём
  if (given) {
    const k = normKey(given.pt);
    const hitDeck = decks.find(d => d.cards.some(x => normKey(x.front) === k));
    const ti = phrases.findIndex(t => t.items.some(x => normKey(x.pt) === k));
    if (hitDeck || ti >= 0) { ai.card = null; ai.phrase = null; }
    if (hitDeck) {
      const card = hitDeck.cards.find(x => normKey(x.front) === k);
      card.tr = given.tr;
      updated.card = { deck: hitDeck.id, deckTitle: hitDeck.title, newDeck: null, card, updated: true };
    }
    if (ti >= 0) {
      const item = phrases[ti].items.find(x => normKey(x.pt) === k);
      item.tr = given.tr;
      updated.phrase = { topicIndex: ti, topic: phrases[ti].title, newTopic: null, item, updated: true };
    }
  }

  const changes = [];          // {path, content (utf-8) | base64 | sha}
  const out = { input: text, card: null, phrase: null, skipped: [] };
  const library = libraryIndex(decks, phrases);
  const id = 'add_' + Date.now().toString(36);
  let conjText = conjF.text, picsText = picsF.text, translitText = translitF.text;

  // --- карточка ---
  if (ai.card) {
    const c = ai.card;
    let deck = decks.find(d => d.id === c.deck);
    let newDeck = null;
    if (!deck) {
      // подходящего набора нет: создаём новый
      deck = { id: uniqueDeckId(c.newDeck.title, decks), title: c.newDeck.title, icon: c.newDeck.icon, cards: [] };
      if (!deck.icon) delete deck.icon;
      newDeck = deck;
    }
    const exists = decks.some(d => d.cards.some(x => normKey(x.front) === normKey(c.front)));
    if (exists) {
      out.skipped.push({ kind: 'card', front: c.front, reason: 'exists' });
    } else {
      const card = {
        front: c.front,
        tr: c.tr,
        assoc: c.assoc,
        ex: c.ex_pt ? `<i>${esc(c.ex_pt)}</i>${c.ex_ru ? ' (' + esc(c.ex_ru) + ')' : ''}` : '',
        a: id,
        cj: c.conj ? 'conj_' + id : '',
      };
      await addAudio(changes, `audio/${id}_f.mp3`, c.front, library, tts);
      if (c.ex_pt) await addAudio(changes, `audio/${id}_e.mp3`, c.ex_pt, library, tts);
      if (c.conj) {
        const [eu, voce, gente, eles] = c.conj;
        await addAudio(changes, `audio/conj_${id}.mp3`, `eu ${eu}, você ${voce}, a gente ${gente}, eles ${eles}`, library, tts);
        conjText = addDictEntry(conjText, c.front, c.conj);
      }
      if (c.emoji) picsText = addDictEntry(picsText, c.front, c.emoji);
      if (c.translit) translitText = addDictEntry(translitText, c.front, c.translit);
      if (newDeck) decks.push(newDeck);
      deck.cards.push(card);
      out.card = { deck: deck.id, deckTitle: deck.title, newDeck: newDeck ? { id: deck.id, title: deck.title, icon: deck.icon || '' } : null, card, emoji: c.emoji || '', translit: c.translit || '', conj: c.conj || null };
    }
  }

  // --- фраза ---
  if (ai.phrase) {
    const p = ai.phrase;
    let ti = phrases.findIndex(t => normKey(t.title) === normKey(p.topic));
    const exists = phrases.some(t => t.items.some(x => normKey(x.pt) === normKey(p.pt)));
    if (exists) {
      out.skipped.push({ kind: 'phrase', pt: p.pt, reason: 'exists' });
    } else {
      let newTopic = false;
      if (ti < 0) {
        // подходящей темы нет: создаём новую в конце (номер темы нужен для имени mp3)
        phrases.push(p.topicIcon ? { title: p.topic, icon: p.topicIcon, items: [] } : { title: p.topic, items: [] });
        ti = phrases.length - 1;
        newTopic = true;
      }
      const topic = phrases[ti];
      const item = { pt: p.pt, tl: p.tl, tr: p.tr };
      if (p.q) Object.assign(item, { q: p.q, qtr: p.qtr, qtl: p.qtl });   // вопрос собеседника для карточки фразы
      topic.items.push(item);
      const file = `audio/ph_${pad2(ti + 1)}_${pad2(topic.items.length)}.mp3`;
      await addAudio(changes, file, p.pt, library, tts);
      if (p.q) await addAudio(changes, `audio/phq_${pad2(ti + 1)}_${pad2(topic.items.length)}.mp3`, p.q, library, tts);
      out.phrase = { topicIndex: ti, topic: topic.title, newTopic: newTopic ? { title: topic.title, icon: topic.icon || '' } : null, item };
    }
  }

  if (updated.card) out.card = updated.card;
  if (updated.phrase) out.phrase = updated.phrase;
  if (!out.card && !out.phrase) {
    out.nothing = true;
    return out;
  }

  // каждое новое имя файла озвучки — в отчёт
  out.audio = changes.map(ch => ({ path: ch.path, from: ch.copyFrom ? 'library' : 'google' }));

  if (out.card) {
    changes.push({ path: 'decks.json', content: dumpPy(decks) });
    if (conjText !== conjF.text) changes.push({ path: 'conj.json', content: conjText });
    if (picsText !== picsF.text) changes.push({ path: 'pics.json', content: picsText });
    if (translitText !== translitF.text) changes.push({ path: 'translit.json', content: translitText });
  }
  if (out.phrase) changes.push({ path: 'phrases.json', content: dumpPhrases(phrases) });

  const what = [out.card && `карточка «${out.card.card.front}»`, out.phrase && `фраза «${out.phrase.item.pt}»`].filter(Boolean).join(' и ');
  const verb = (out.card || out.phrase).updated ? 'Изменён перевод:' : 'Добавлена';
  out.commit = await gh.commit(head, changes, `${verb} ${what}`);
  return out;
}

// Где в библиотеке уже лежит озвучка какого текста
export function libraryIndex(decks, phrases) {
  const m = new Map();
  for (const d of decks) for (const c of d.cards) {
    if (!c.a) continue;
    m.set(normKey(c.front), `audio/${c.a}_f.mp3`);
    const ex = (String(c.ex || '').match(/<i>(.*?)<\/i>/) || [])[1];
    if (ex) m.set(normKey(stripTags(ex)), `audio/${c.a}_e.mp3`);
  }
  phrases.forEach((t, ti) => t.items.forEach((it, ii) => {
    m.set(normKey(it.pt), `audio/ph_${pad2(ti + 1)}_${pad2(ii + 1)}.mp3`);
  }));
  return m;
}

async function addAudio(changes, path, text, library, tts) {
  const hit = library.get(normKey(text));
  if (hit) { changes.push({ path, copyFrom: hit }); return; }
  try {
    const b64 = await tts(text);
    if (b64) changes.push({ path, base64: b64 });
  } catch (e) {
    // озвучка не получилась даже после повторов: mp3 не кладём, GitHub Action
    // «Edge voice for new audio» озвучит недостающий файл тем же голосом Antonio
  }
}

// «para onde vai = куда едет (транспорт)»: португальский и нужный перевод заданы самим учеником
export function splitGiven(text) {
  const m = String(text).match(/^\s*(.+?)\s*(?:=|\s[—–-]\s)\s*(.+?)\s*$/s);
  return m ? { pt: m[1], tr: m[2] } : null;
}

// Заданные учеником текст и перевод не меняем, что бы ни ответил ИИ
export function applyGiven(ai, given) {
  if (!given) return;
  if (ai.card) { ai.card.front = given.pt; ai.card.tr = given.tr; ai.card.translit = ptToRu(given.pt); }
  if (ai.phrase) { ai.phrase.pt = given.pt; ai.phrase.tr = given.tr; ai.phrase.tl = ptToRu(given.pt); }
}

// ===== Gemini =====
export function buildPrompt(text, decks, phrases) {
  const deckList = decks.map(d => `- ${d.id}: ${d.title} (например: ${d.cards.slice(0, 3).map(c => c.front).join(', ')})`).join('\n');
  const topicList = phrases.map(t => `- ${t.title}`).join('\n');
  const sample = decks[1] && decks[1].cards[0] ? JSON.stringify(decks[1].cards[0]) : '';
  return `Ты помогаешь русскоязычному ученику учить бразильский португальский (pt-BR).
Ученик ввёл текст (на любом языке: русском, португальском, английском и т. д.):
"""${text}"""

Сделай из него учебный материал на бразильском португальском.
- Если ученик ввёл ОДНО слово (на любом языке), сделай ТОЛЬКО карточку (card), phrase = null,
  даже если перевод на португальский состоит из нескольких слов (например, «послезавтра» → «depois de amanhã»).
- Если это короткое выражение (2–3 слова), сделай карточку (card).
- Если это фраза или предложение для живого общения, сделай фразу (phrase).
- Если уместно и то и другое (например, выражение плюс полезная фраза с ним), сделай оба.
- Если смысл непонятен, верни card и phrase равными null.
- Если текст вида «португальский = русский» (или через тире), ученик сам задал фразу и её перевод:
  возьми португальскую часть как front/pt и русскую как tr СИМВОЛ В СИМВОЛ, ничего не исправляй
  и не переводи заново; пояснение в скобках оставь в переводе. Остальное (тема, пример,
  ассоциация) подбирай под ЭТОТ смысл. Сделай что-то одно: card или phrase, по правилам выше.

Наборы карточек (поле deck — id из списка):
${deckList}
Если ни один набор по смыслу не подходит (например, наречия, время, еда, цвета), поставь deck = null
и придумай новый набор: new_deck_title — короткое название на русском, new_deck_icon — один эмодзи.
Не клади слово в «Фразы» только потому, что подходящего набора нет.

Темы фраз (поле topic — название из списка, символ в символ):
${topicList}
Если ни одна тема не подходит, придумай новую: topic — короткое название на русском, topic_icon — один эмодзи.

Пример существующей карточки: ${sample}

Верни только JSON такого вида:
{
  "card": null или {
    "front": "слово на pt-BR, строчными буквами, кроме имён собственных",
    "tr": "перевод на русский",
    "assoc": "ассоциация на русском для запоминания в стиле: ассоциация: «звучание» — образ",
    "ex_pt": "короткий пример на pt-BR с этим словом",
    "ex_ru": "перевод примера на русский",
    "deck": "id набора" или null,
    "new_deck_title": "только если deck = null",
    "new_deck_icon": "только если deck = null",
    "emoji": "один эмодзи по смыслу; для чисел — само число цифрами",
    "translit": "произношение pt-BR русскими буквами",
    "conj": null или ["форма eu", "форма você", "форма a gente", "форма eles"] — только для глагола, настоящее время
  },
  "phrase": null или {
    "pt": "фраза на pt-BR",
    "tl": "произношение русскими буквами",
    "tr": "перевод на русский",
    "topic": "название темы",
    "topic_icon": "один эмодзи, только для новой темы",
    "q": "короткая реплика собеседника на pt-BR, лучше вопрос, на которую эта фраза — естественный ответ (если фраза сама вопрос — реплика, после которой её уместно спросить)",
    "q_ru": "перевод реплики q на русский"
  }
}`;
}

// Если Gemini перегружен (503, 429, 500), повторяем запрос с паузой, потом пробуем запасную модель
const BUSY = new Set([429, 500, 503]);
export async function askGemini(prompt, env, deps = {}) {
  const main = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const spare = env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite';
  const wait = deps.wait || (ms => new Promise(r => setTimeout(r, ms)));
  const plan = [[main, 0], [main, 800], [main, 2000]];
  if (spare && spare !== main) plan.push([spare, 0], [spare, 1500]);
  let last;
  for (const [model, pause] of plan) {
    if (pause) await wait(pause);
    try { return await askGeminiOnce(prompt, env, model, deps.fetch || fetch); }
    catch (e) {
      last = e;
      if (!(e && BUSY.has(e.status))) throw e;
    }
  }
  throw last;
}

async function askGeminiOnce(prompt, env, model, fetch) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const call = async withJsonMode => {
    const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }] };
    if (withJsonMode) body.generationConfig = { responseMimeType: 'application/json' };
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify(body),
    });
    return r;
  };
  let r = await call(true);
  if (r.status === 400) r = await call(false); // модель без JSON-режима
  if (!r.ok) {
    const e = new Error(`gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
    e.status = r.status;
    throw e;
  }
  const data = await r.json();
  const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
  return parseJsonLoose(parts.map(p => p.text || '').join(''));
}

export function parseJsonLoose(s) {
  const t = String(s).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('gemini: no json');
  return JSON.parse(t.slice(a, b + 1));
}

// Проверяем ответ ИИ: обязательные поля, допустимые набор и тема
export function normalizeAi(ai, decks, phrases, input = '') {
  const str = v => (typeof v === 'string' ? v.trim() : '');
  const out = { card: null, phrase: null };
  const given = splitGiven(input);
  const oneWord = !/\s/.test(String(given ? given.pt : input).trim());
  let c = ai && ai.card;
  const p = ai && ai.phrase;
  // одно слово — всегда карточка: если ИИ сделал только фразу, превращаем её в карточку
  if (oneWord && !(c && str(c.front) && str(c.tr)) && p && str(p.pt) && str(p.tr)) {
    c = { front: p.pt, tr: p.tr, translit: p.tl, deck: null };
  }
  if (c && str(c.front) && str(c.tr)) {
    const deckIds = decks.map(d => d.id);
    let conj = Array.isArray(c.conj) && c.conj.length === 4 && c.conj.every(x => str(x)) ? c.conj.map(str) : null;
    let deck = deckIds.includes(str(c.deck)) ? str(c.deck) : '';
    let newDeck = null;
    if (!deck && str(c.new_deck_title)) {
      const same = decks.find(d => normKey(d.title) === normKey(c.new_deck_title));
      if (same) deck = same.id;
      else newDeck = { title: str(c.new_deck_title).slice(0, 40), icon: firstChars(str(c.new_deck_icon), 4) };
    }
    if (!deck && !newDeck) newDeck = { title: 'Разное', icon: '📌' };
    if (newDeck) { const same = decks.find(d => normKey(d.title) === normKey(newDeck.title)); if (same) { deck = same.id; newDeck = null; } }
    out.card = {
      front: str(c.front), tr: str(c.tr), assoc: str(c.assoc),
      ex_pt: str(c.ex_pt), ex_ru: str(c.ex_ru), deck,
      emoji: firstChars(str(c.emoji), 4), translit: ptToRu(str(c.front)), conj, newDeck,
    };
  }
  if (!oneWord && p && str(p.pt) && str(p.tr)) {
    const topic = str(p.topic).slice(0, 40) || 'Разное';
    out.phrase = { pt: str(p.pt), tl: ptToRu(str(p.pt)), tr: str(p.tr), topic, topicIcon: firstChars(str(p.topic_icon), 4) };
    if (str(p.q)) Object.assign(out.phrase, { q: str(p.q).slice(0, 160), qtr: str(p.q_ru).slice(0, 160), qtl: ptToRu(str(p.q).slice(0, 160)) });
  }
  return out;
}

// Не режем эмодзи посередине (суррогатные пары)
const firstChars = (s, n) => Array.from(s).slice(0, n).join('');

// id нового набора: латиница из названия или add_N
export function uniqueDeckId(title, decks) {
  const ids = new Set(decks.map(d => d.id));
  let base = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'deck';
  let id = base, i = 2;
  while (ids.has(id)) id = base + '_' + i++;
  return id;
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ===== Запись файлов в формате, в котором они уже лежат в репозитории =====
// decks.json записан Python json.dumps(ensure_ascii=False): разделители ", " и ": "
export function dumpPy(v) {
  if (Array.isArray(v)) return '[' + v.map(dumpPy).join(', ') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).map(k => JSON.stringify(k) + ': ' + dumpPy(v[k])).join(', ') + '}';
  return JSON.stringify(v);
}

// phrases.json: тема на строке, каждая фраза на своей строке
export function dumpPhrases(topics) {
  return '[\n' + topics.map(t => `{"title":${JSON.stringify(t.title)},"items":[\n` +
    t.items.map(it => JSON.stringify(it)).join(',\n') + '\n]}').join(',\n') + '\n]\n';
}

// conj.json, pics.json, translit.json: дописываем новую строку перед закрывающей скобкой
export function addDictEntry(text, key, value) {
  const obj = JSON.parse(text);
  if (Object.prototype.hasOwnProperty.call(obj, key)) return text;
  const body = text.replace(/\s*\}\s*$/, '');
  const sep = Object.keys(obj).length ? ',\n' : '\n';
  return body + sep + JSON.stringify(key) + ':' + JSON.stringify(value) + '\n}\n';
}

// ===== GitHub: чтение и один коммит со всеми файлами =====
function makeGitHub(env) {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BRANCH || 'main';
  const api = async (method, path, body) => {
    const r = await fetch(GH + path, {
      method,
      headers: {
        'Authorization': `Bearer ${env.GITHUB_TOKEN}`,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'portuguese-trainer-worker',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      const err = new Error(`github ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      err.status = r.status;
      throw err;
    }
    return r.json();
  };
  return {
    async headSha() {
      const ref = await api('GET', `/repos/${repo}/git/ref/heads/${branch}`);
      return ref.object.sha;
    },
    async readFile(path, ref) {
      const f = await api('GET', `/repos/${repo}/contents/${path}?ref=${ref}`);
      return { sha: f.sha, text: b64ToUtf8(f.content) };
    },
    async commit(parentSha, changes, message) {
      const parent = await api('GET', `/repos/${repo}/git/commits/${parentSha}`);
      const tree = [];
      for (const ch of changes) {
        let sha;
        if (ch.copyFrom) {
          // готовый mp3 из библиотеки: берём тот же объект, не скачивая его
          const f = await api('GET', `/repos/${repo}/contents/${ch.copyFrom}?ref=${parentSha}`);
          sha = f.sha;
        } else if (ch.base64) {
          sha = (await api('POST', `/repos/${repo}/git/blobs`, { content: ch.base64, encoding: 'base64' })).sha;
        } else {
          sha = (await api('POST', `/repos/${repo}/git/blobs`, { content: ch.content, encoding: 'utf-8' })).sha;
        }
        tree.push({ path: ch.path, mode: '100644', type: 'blob', sha });
      }
      const newTree = await api('POST', `/repos/${repo}/git/trees`, { base_tree: parent.tree.sha, tree });
      const commit = await api('POST', `/repos/${repo}/git/commits`, { message, tree: newTree.sha, parents: [parentSha] });
      try {
        await api('PATCH', `/repos/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: false });
      } catch (e) {
        if (e.status === 422) { const c = new Error('ref moved'); c.code = 'ref_conflict'; throw c; }
        throw e;
      }
      return commit.sha;
    },
  };
}

function b64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

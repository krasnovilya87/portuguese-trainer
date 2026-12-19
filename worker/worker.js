// Cloudflare Worker для кнопки «Добавить» на сайте Portuguese-trainer.
//
// Что делает:
// 1. Принимает POST /add с текстом (любой язык) и PIN.
// 2. Просит Gemini сделать карточку и/или фразу и выбрать категорию.
// 3. Озвучивает новое португальское слово, пример и фразу тем же голосом
//    Google Translate, что и библиотека mp3 (скрипты make_*_audio.py используют gTTS).
//    Если такой текст уже озвучен в библиотеке, берёт готовый mp3.
// 4. Одним коммитом дописывает всё в репозиторий на GitHub (decks.json, phrases.json,
//    conj.json, pics.json, translit.json, audio/*.mp3). GitHub Pages обновляет сайт сам.
//
// Секреты (вводятся в Cloudflare, в коде их нет):
//   GEMINI_API_KEY — ключ Gemini API (Google AI Studio)
//   GITHUB_TOKEN   — токен GitHub с правом Contents: Read and write только на этот репозиторий
//   APP_PIN        — PIN, который ты вводишь на сайте
// Переменные (wrangler.toml): GITHUB_REPO, GITHUB_BRANCH, GEMINI_MODEL, ALLOWED_ORIGINS

const GH = 'https://api.github.com';

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (req.method !== 'POST' || url.pathname !== '/add') {
      return json({ error: 'not_found' }, 404, cors);
    }
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: 'bad_json' }, 400, cors); }
    if (!env.APP_PIN || String(body.pin || '') !== String(env.APP_PIN)) {
      return json({ error: 'bad_pin' }, 401, cors);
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
  const tts = deps.tts || googleTts;

  const head = await gh.headSha();
  const read = async p => ({ path: p, ...(await gh.readFile(p, head)) });
  const [decksF, phrasesF, conjF, picsF, translitF] = await Promise.all(
    ['decks.json', 'phrases.json', 'conj.json', 'pics.json', 'translit.json'].map(read));
  const decks = JSON.parse(decksF.text);
  const phrases = JSON.parse(phrasesF.text);

  const ai = normalizeAi(await ask(buildPrompt(text, decks, phrases)), decks, phrases);

  const changes = [];          // {path, content (utf-8) | base64 | sha}
  const out = { input: text, card: null, phrase: null, skipped: [] };
  const library = libraryIndex(decks, phrases);
  const id = 'add_' + Date.now().toString(36);
  let conjText = conjF.text, picsText = picsF.text, translitText = translitF.text;

  // --- карточка ---
  if (ai.card) {
    const c = ai.card;
    const deck = decks.find(d => d.id === c.deck);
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
      deck.cards.push(card);
      out.card = { deck: deck.id, deckTitle: deck.title, card, emoji: c.emoji || '', translit: c.translit || '', conj: c.conj || null };
    }
  }

  // --- фраза ---
  if (ai.phrase) {
    const p = ai.phrase;
    const ti = phrases.findIndex(t => t.title === p.topic);
    const exists = phrases.some(t => t.items.some(x => normKey(x.pt) === normKey(p.pt)));
    if (exists) {
      out.skipped.push({ kind: 'phrase', pt: p.pt, reason: 'exists' });
    } else {
      const topic = phrases[ti];
      const item = { pt: p.pt, tl: p.tl, tr: p.tr };
      topic.items.push(item);
      const file = `audio/ph_${pad2(ti + 1)}_${pad2(topic.items.length)}.mp3`;
      await addAudio(changes, file, p.pt, library, tts);
      out.phrase = { topicIndex: ti, topic: topic.title, item };
    }
  }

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
  out.commit = await gh.commit(head, changes, `Добавлена ${what}`);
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
    // нет озвучки — сайт прочитает текст встроенным голосом браузера
  }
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
- Если это слово или короткое выражение, сделай карточку (card).
- Если это фраза или предложение для живого общения, сделай фразу (phrase).
- Если уместно и то и другое (например, слово плюс полезная фраза с ним), сделай оба.
- Если смысл непонятен, верни card и phrase равными null.

Наборы карточек (поле deck — строго один id из списка):
${deckList}

Темы фраз (поле topic — строго одно название из списка, символ в символ):
${topicList}

Пример существующей карточки: ${sample}

Верни только JSON такого вида:
{
  "card": null или {
    "front": "слово на pt-BR, строчными буквами, кроме имён собственных",
    "tr": "перевод на русский",
    "assoc": "ассоциация на русском для запоминания в стиле: ассоциация: «звучание» — образ",
    "ex_pt": "короткий пример на pt-BR с этим словом",
    "ex_ru": "перевод примера на русский",
    "deck": "id набора",
    "emoji": "один эмодзи по смыслу; для чисел — само число цифрами",
    "translit": "произношение pt-BR русскими буквами",
    "conj": null или ["форма eu", "форма você", "форма a gente", "форма eles"] — только для глагола, настоящее время
  },
  "phrase": null или {
    "pt": "фраза на pt-BR",
    "tl": "произношение русскими буквами",
    "tr": "перевод на русский",
    "topic": "название темы"
  }
}`;
}

export async function askGemini(prompt, env) {
  const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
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
  if (!r.ok) throw new Error(`gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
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
export function normalizeAi(ai, decks, phrases) {
  const str = v => (typeof v === 'string' ? v.trim() : '');
  const out = { card: null, phrase: null };
  const c = ai && ai.card;
  if (c && str(c.front) && str(c.tr)) {
    const deckIds = decks.map(d => d.id);
    let conj = Array.isArray(c.conj) && c.conj.length === 4 && c.conj.every(x => str(x)) ? c.conj.map(str) : null;
    const deck = deckIds.includes(str(c.deck)) ? str(c.deck) : (deckIds.includes('phrases') ? 'phrases' : deckIds[deckIds.length - 1]);
    out.card = {
      front: str(c.front), tr: str(c.tr), assoc: str(c.assoc),
      ex_pt: str(c.ex_pt), ex_ru: str(c.ex_ru), deck,
      emoji: str(c.emoji).slice(0, 8), translit: str(c.translit), conj,
    };
  }
  const p = ai && ai.phrase;
  if (p && str(p.pt) && str(p.tr) && phrases.length) {
    const titles = phrases.map(t => t.title);
    const topic = titles.includes(str(p.topic)) ? str(p.topic) : null;
    if (topic) out.phrase = { pt: str(p.pt), tl: str(p.tl), tr: str(p.tr), topic };
  }
  return out;
}

// ===== Озвучка: тот же голос Google Translate (pt, домен com.br), что и gTTS =====
export async function googleTts(text) {
  if (!text || text.length > 100) return null; // длинный текст gTTS делит на куски; здесь не нужно
  const rpc = [[['jQ1olc', JSON.stringify([text, 'pt', null, 'null']), null, 'generic']]];
  const r = await fetch('https://translate.google.com.br/_/TranslateWebserverUi/data/batchexecute', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      'Referer': 'http://translate.google.com/',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    },
    body: 'f.req=' + encodeURIComponent(JSON.stringify(rpc)),
  });
  if (!r.ok) return null;
  return extractTtsAudio(await r.text());
}

export function extractTtsAudio(raw) {
  for (const line of String(raw).split('\n')) {
    const m = line.match(/jQ1olc","\[\\"(.*)\\"]/);
    if (m && m[1]) return m[1];
  }
  return null;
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

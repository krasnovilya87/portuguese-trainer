// Озвучка голосом Microsoft Edge (тот же голос pt-BR-AntonioNeural, что у GitHub Action).
// Это перенос на JavaScript библиотеки edge-tts 7.4.2 (github.com/rany2/edge-tts): токен Sec-MS-GEC
// и протокол websocket. Доступ неофициальный: если Microsoft его поменяет, озвучка перестанет
// работать, а сайт включит голос браузера. Тогда нужно сверить этот файл с новой версией edge-tts.

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const BASE = 'speech.platform.bing.com/consumer/speech/synthesize/readaloud';
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split('.')[0];
export const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH = 11644473600;

const M = 0xFFFFFFFFn;
const B = v => BigInt(v);
const SHA_INIT = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19].map(B);
const SHA_STATE = [0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2].map(B);
const SHA_SCHEDULE = [0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0,
  0xF9E70AB6, 0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564].map(B);
const K = [0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
  0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
  0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
  0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
  0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
  0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
  0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
  0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2].map(B);
const SHA_ADJ = 0xC9DC06A7n;
const K_BLOCK = [...K.slice(0, 14), SHA_ADJ, ...K.slice(15)];
const SIGMA0_ADJ = 0x059C0B80n, SIGMA1_ADJ = 0x000B92C0n;
const CS64_COEF = [[0xE82E91B1, 0xB32700D0], [0x44DE24C6, 0x88DFF51D], [0x3BEB65BC, 0x29514038], [0xC89C5933, 0xB328CBDF],
  [0x8D1EC211, 0xD405B4D5], [0x314EF5D5, 0x26E55F3C], [0xE92491B1, 0x607801C6], [0xF0A5B9D5, 0x82B2C1FB],
  [0x06064CF3, 0xFA51A3DA], [0xDA79FA60, 0x207CC464], [0xBED20560, 0x3C3C74F3], [0x89F9C9F8, 0xD2D14B61],
  [0x35FA38C6, 0xBB04A2C1], [0xCB49E3C6, 0xC5626167]].map(([a, b]) => [B(a), B(b)]);
const CS64_FACTOR = 0x82893933n, CS64_ADJ0 = 0xF2F90B1An, CS64_ADJ1 = 0x0B1A0000n;

const rol16 = v => { v &= M; return ((v << 16n) | (v >> 16n)) & M; };
const sigma0 = v => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M;
const sigma1 = v => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M;
const ROT = 0x100000001n;

function shaRounds(state, w, first = 0) {
  let [a, b, c, d, e, f, g, h] = state;
  const k = first === 14 ? K_BLOCK : K;
  for (let i = first; i < 64; i++) {
    const re = e * ROT, ra = a * ROT;
    const t1 = h + ((re >> 6n) ^ (re >> 11n) ^ (re >> 25n)) + (g ^ (e & (f ^ g))) + k[i] + w[i];
    const t2 = ((ra >> 2n) ^ (ra >> 13n) ^ (ra >> 22n)) + ((a & b) | (c & (a | b)));
    h = g; g = f; f = e; e = (d + t1) & M; d = c; c = b; b = a; a = (t1 + t2) & M;
  }
  return [a, b, c, d, e, f, g, h];
}

function expand(w, first = 16) {
  for (let i = first; i < 64; i++) {
    const x = w[i - 2], y = w[i - 15];
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n);
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n);
    w.push((s1 + w[i - 7] + s0 + w[i - 16]) & M);
  }
}

const be = (bytes, from, to) => { let v = 0n; for (let i = from; i < to; i++) v = (v << 8n) | B(bytes[i] || 0); return v; };

function shaInit(d) {
  const w = new Array(14).fill(0n);
  w.push(be(d, 0, 3));
  w.push(be(d, 3, 7));
  for (let i = 16; i < 30; i++) {
    let v = SHA_SCHEDULE[i - 16];
    if (i - 2 >= 14) v += i === 16 ? (sigma1(w[i - 2]) ^ SIGMA1_ADJ) : sigma1(w[i - 2]);
    if (i - 7 >= 14) v += w[i - 7];
    if (i - 15 >= 14) v += i === 29 ? (sigma0(w[i - 15]) ^ SIGMA0_ADJ) : sigma0(w[i - 15]);
    w.push(v & M);
  }
  w.push((sigma1(w[28]) + w[23] + sigma0(w[15]) + w[14] + SHA_ADJ - K[14]) & M);
  expand(w, 31);
  const work = shaRounds(SHA_STATE, w, 14);
  return SHA_INIT.map((x, i) => (x + work[i]) & M);
}

function shaDigest(data) {
  const len = 57 + data.length;
  const pad = [...data.slice(7), 0x80, ...new Array((((55 - len) % 64) + 64) % 64).fill(0)];
  const bits = B(len * 8);
  for (let i = 7; i >= 0; i--) pad.push(Number((bits >> B(i * 8)) & 0xFFn));
  let state = shaInit(data.slice(0, 7));
  for (let off = 0; off < pad.length; off += 64) {
    const w = [];
    for (let j = 0; j < 16; j++) w.push(be(pad, off + j * 4, off + j * 4 + 4));
    expand(w);
    const work = shaRounds(state, w);
    state = state.map((x, i) => (x + work[i]) & M);
  }
  const out = [];
  for (const s of state) for (let i = 3; i >= 0; i--) out.push(Number((s >> B(i * 8)) & 0xFFn));
  return out;
}

const le32 = (b, o) => B(b[o] | 0) | (B(b[o + 1] | 0) << 8n) | (B(b[o + 2] | 0) << 16n) | (B(b[o + 3] | 0) << 24n);

function cs64(data, digest) {
  let ka = le32(digest, 0) | 1n, kb = le32(digest, 4) | 1n;
  const factors = [(ka * CS64_FACTOR) & M, (kb * CS64_FACTOR) & M];
  const terms = CS64_COEF.map(([c], i) => (c * factors[i % 2]) & M);
  const offsets = CS64_COEF.map(([, o]) => o);
  const src = [0, ...data];
  while (src.length % 4) src.push(0);
  const words = [];
  for (let i = 0; i < src.length; i += 4) words.push(le32(src, i));
  if (words.length % 2) words.push(0n);
  words.forEach((word, i) => {
    let term = word * (i % 2 === 0 ? ka : kb);
    let off = rol16(word) * (i % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn);
    if (i === 0) { term += CS64_ADJ0 * factors[0]; off += CS64_ADJ1; }
    terms.push(term & M);
    offsets.push(off & M);
  });
  let swapAcc = 0n, swapLast = 0n, state = 0n, acc = 0n;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16((offsets[i] + x) & M);
    let q = (t * 0x76F50F34n) & M;
    swapAcc += (rol16(q) * 0xC3EFEA97n + q) & M;
    t = rol16((offsets[i + 1] + y) & M);
    q = (t * 0x1881CE3Cn) & M;
    swapLast = (rol16(q) * 0x35BD1EC9n + q) & M;
    swapAcc = (swapAcc + swapLast) & M;
    state = (state * ka + x) & M;
    state = (rol16(state) * 0xCF98B111n) & M;
    state = (rol16(state) * 0x87085B9Fn) & M;
    state = (rol16(state) * 0x12CEB96Dn) & M;
    state = (rol16(state) * 0x257E1D83n) & M;
    acc += state;
    t = (state * kb + y) & M;
    t = (rol16(t) * 0xA27416F5n) & M;
    t = (rol16(t) * 0xD38396FFn) & M;
    state = (rol16((rol16(t) * 0x7C932B89n) & M) * 0xBFA49F69n) & M;
    acc = (acc + state) & M;
  }
  return [swapLast ^ state, swapAcc ^ acc];
}

const hex = bytes => bytes.map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const u32le = v => [0, 8, 16, 24].map(s => Number((v >> B(s)) & 0xFFn));

export function secMsGec(unixSeconds = Date.now() / 1000) {
  let ticks = unixSeconds + WIN_EPOCH;
  ticks -= ticks % 300;
  ticks *= 1e9 / 100;
  const str = BigInt(ticks).toString() + TRUSTED_CLIENT_TOKEN;
  const data = [...new TextEncoder().encode(str)];
  const digest = shaDigest(data);
  const [c0, c1] = cs64(data, digest);
  return `${hex([...u32le(c0), ...u32le(c1)])}-${hex(digest)}`;
}

const xmlEscape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const randHex = n => hex([...crypto.getRandomValues(new Uint8Array(n))]);
const jsDate = () => {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${day} ${mon} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
};

export function edgeRequest(voice = 'pt-BR-AntonioNeural') {
  const m = /^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/.exec(voice);
  const full = m ? `Microsoft Server Speech Text to Speech Voice (${m[1]}-${m[2]}, ${m[3]})` : voice;
  const url = `https://${BASE}/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&ConnectionId=${randHex(16).toLowerCase()}` +
    `&Sec-MS-GEC=${secMsGec()}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
  const headers = {
    'Pragma': 'no-cache', 'Cache-Control': 'no-cache',
    'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
    'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
    'Accept-Language': 'en-US,en;q=0.9',
    'Cookie': `muid=${randHex(16)};`,
  };
  const config = `X-Timestamp:${jsDate()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
    '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},' +
    '"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n';
  const ssml = text => `X-RequestId:${randHex(16).toLowerCase()}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${jsDate()}Z\r\nPath:ssml\r\n\r\n` +
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${full}'>` +
    `<prosody pitch='+0Hz' rate='+0%' volume='+0%'>${xmlEscape(text)}</prosody></voice></speak>`;
  return { url, headers, config, ssml };
}

// Разбор двоичного сообщения: 2 байта длины заголовков, заголовки, потом mp3
export function audioChunk(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 2) return null;
  const hl = (b[0] << 8) | b[1];
  const head = new TextDecoder().decode(b.slice(2, 2 + hl));
  if (!/Path:audio\r?\n/.test(head + '\n')) return null;
  return b.slice(2 + hl);
}

// connect(url, headers) → объект с send(str), close(), addEventListener('message'|'close'|'error')
export async function synthesize(text, connect, voice = 'pt-BR-AntonioNeural', timeoutMs = 15000) {
  const req = edgeRequest(voice);
  const ws = await connect(req.url, req.headers);
  return new Promise((resolve, reject) => {
    const parts = [];
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch (e) {}
      if (err) return reject(err);
      const total = parts.reduce((n, p) => n + p.length, 0);
      if (!total) return reject(new Error('edge-tts: no audio'));
      const out = new Uint8Array(total);
      let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      resolve(out);
    };
    const timer = setTimeout(() => finish(new Error('edge-tts: timeout')), timeoutMs);
    ws.addEventListener('message', async ev => {
      const d = ev.data;
      if (typeof d === 'string') {
        if (/Path:turn\.end/.test(d)) finish();
        return;
      }
      const buf = d instanceof ArrayBuffer ? d : d.arrayBuffer ? await d.arrayBuffer() : d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d;
      const chunk = audioChunk(buf);
      if (chunk && chunk.length) parts.push(chunk);
    });
    ws.addEventListener('close', () => finish(parts.length ? null : new Error('edge-tts: closed')));
    ws.addEventListener('error', () => finish(new Error('edge-tts: socket error')));
    ws.send(req.config);
    ws.send(req.ssml(text));
  });
}

// Подключение изнутри Cloudflare Worker
export async function workerConnect(url, headers) {
  const r = await fetch(url, { headers: { ...headers, Upgrade: 'websocket' } });
  const ws = r.webSocket;
  if (!ws) throw new Error(`edge-tts: no websocket (${r.status})`);
  ws.accept();
  return ws;
}

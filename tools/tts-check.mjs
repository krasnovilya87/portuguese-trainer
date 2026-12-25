import WebSocket from 'ws';
import { synthesize } from '../worker/edgetts.js';
const connect = (url, headers) => new Promise((res, rej) => {
  const ws = new WebSocket(url.replace(/^https:/, 'wss:'), { headers });
  ws.binaryType = 'arraybuffer';
  const api = {
    send: s => ws.send(s), close: () => ws.close(),
    addEventListener: (ev, fn) => ws.on(ev, ev === 'message' ? (data, isBinary) => fn({ data: isBinary ? (data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) : data.toString() }) : fn),
  };
  ws.on('open', () => res(api));
  ws.on('unexpected-response', (req, r) => rej(new Error('http ' + r.statusCode)));
  ws.on('error', rej);
});
const mp3 = await synthesize('Com gás ou sem gás?', connect);
console.log('JS edge-tts bytes:', mp3.length, 'starts', Buffer.from(mp3.slice(0, 3)).toString('hex'));
if (mp3.length < 2000) process.exit(1);

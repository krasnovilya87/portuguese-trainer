// Пересобирает произношение русскими буквами по правилам ptru.mjs:
// translit.json — для всех карточек слов, phrases.json — поле tl у каждой фразы.
// Запуск: node make_translit.mjs
import fs from 'fs';
import { ptToRu } from './ptru.mjs';
// тот же формат, что пишет worker.js (dumpPhrases)
const dumpPhrases = topics => '[\n' + topics.map(t => `{"title":${JSON.stringify(t.title)},"items":[\n` +
  t.items.map(it => JSON.stringify(it)).join(',\n') + '\n]}').join(',\n') + '\n]\n';

const decks = JSON.parse(fs.readFileSync('decks.json', 'utf8'));
const old = JSON.parse(fs.readFileSync('translit.json', 'utf8'));
const keys = [...new Set([...Object.keys(old), ...decks.flatMap(d => d.cards.map(c => c.front))])];
const trans = Object.fromEntries(keys.map(k => [k, ptToRu(k)]));
fs.writeFileSync('translit.json',
  '{\n' + Object.entries(trans).map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v)).join(',\n') + '\n}\n');

const phrases = JSON.parse(fs.readFileSync('phrases.json', 'utf8'));
for (const t of phrases) for (const it of t.items) it.tl = ptToRu(it.pt);
fs.writeFileSync('phrases.json', dumpPhrases(phrases));

console.log(`translit.json: ${keys.length}, phrases: ${phrases.reduce((n, t) => n + t.items.length, 0)}`);

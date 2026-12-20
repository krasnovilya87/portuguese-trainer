// Произношение бразильского португальского русскими буквами — по правилам, без ИИ.
// Норма: нейтральное pt-BR (как в озвучке): s в конце слога — «с», r в конце слога — «х»,
// безударные конечные e/o — «и»/«у», de/te перед звуком [и] — «джи»/«чи», l в конце слога — «у».
// Используют: make_translit.mjs (пересборка translit.json и phrases.json) и worker.js (кнопка «Добавить»).

// Слова, которые читаются не по общим правилам
const EXCEPTIONS = {
  'táxi': 'такси', 'trânsito': 'транзиту', 'próximo': 'просиму', 'próxima': 'просима', 'máximo': 'масиму', 'sexo': 'сэксу',
  'muito': 'муйнту', 'muita': 'муйнта', 'muitos': 'муйнтус', 'muitas': 'муйнтас',
  'bom': 'бон', 'tchau': 'чау', 'oi': 'ой', 'hotel': 'отэу', 'e': 'и', 'é': 'э',
  'o': 'у', 'os': 'ус', 'do': 'ду', 'dos': 'дус', 'no': 'ну', 'nos': 'нус',
  'cinquenta': 'синкуэнта', 'frequente': 'фрекуэнчи', 'dez': 'дэйс', 'três': 'трейс', 'ilya': 'илья',
  'de': 'джи', 'que': 'ки', 'se': 'си', 'me': 'ми', 'te': 'чи', 'lhe': 'льи',
};

const VOWELS = 'aeiouáàâãéêíóôõúü';
const isV = ch => !!ch && VOWELS.includes(ch);
const isCons = ch => !!ch && /\p{L}/u.test(ch) && !isV(ch);
const FRONT = 'eiéêí';
const VOICED = 'bdglmnrv';

function word(w) {
  if (EXCEPTIONS[w] !== undefined) return EXCEPTIONS[w];
  const n = w.length;
  let out = '';
  let soft = false; // после lh/nh: а→я, о/у→ю
  // безударное конечное e/o (в т. ч. перед конечным -s)
  const finalPlain = (i, ch) => w[i] === ch && (i === n - 1 || (i === n - 2 && w[n - 1] === 's'));
  // следующий звук — [и]: буква i/í или безударное конечное e
  const nextSoundsI = i => w[i] === 'i' || w[i] === 'í' || finalPlain(i, 'e');
  const coda = i => i >= n || (isCons(w[i]) && !(w[i] === 'h'));
  const prevOut = () => out.slice(-1);
  const afterVowelOrStart = () => !out || /[аэиоуыяеёюй]/.test(prevOut());

  for (let i = 0; i < n; i++) {
    const ch = w[i], nx = w[i + 1], nx2 = w[i + 2];

    if (isV(ch)) {
      // носовые гласные: V + m/n в конце слога (но не nh)
      if ((nx === 'm' || nx === 'n') && nx2 !== 'h' && coda(i + 2) && !(nx === 'n' && isV(nx2))) {
        const tail = w.slice(i + 2);
        if (ch === 'e' && (tail === '' || tail === 's')) { out += (afterVowelOrStart() ? 'э' : 'е') + 'йн' + (tail ? 'с' : ''); i = n; continue; }
        if (ch === 'a' && nx === 'm' && (tail === '' || tail === 's')) { out += 'аун' + (tail ? 'с' : ''); i = n; continue; }
        const base = { a: 'а', 'â': 'а', 'á': 'а', e: afterVowelOrStart() ? 'э' : 'е', 'ê': 'е', 'é': 'е',
          i: 'и', 'í': 'и', o: 'о', 'ô': 'о', 'ó': 'о', u: 'у', 'ú': 'у' }[ch] || '';
        out += base + ((nx2 === 'p' || nx2 === 'b') ? 'м' : 'н');
        i++; soft = false; continue;
      }
      if (ch === 'ã') {
        if (nx === 'o') { out += 'аун'; i++; }
        else if (nx === 'e') { out += 'айн'; i++; }
        else out += 'ан';
        soft = false; continue;
      }
      if (ch === 'õ') { out += nx === 'e' ? 'ойн' : 'он'; if (nx === 'e') i++; soft = false; continue; }

      let v;
      if (ch === 'a' || ch === 'á' || ch === 'à' || ch === 'â') v = soft ? 'я' : 'а';
      else if (ch === 'e') v = finalPlain(i, 'e') ? 'и' : (afterVowelOrStart() && !soft ? 'э' : 'е');
      else if (ch === 'é' || ch === 'ê') v = afterVowelOrStart() && !soft ? 'э' : 'е';
      else if (ch === 'i') v = (/[аэеоу]/.test(prevOut()) && !isV(nx)) ? 'й' : 'и';
      else if (ch === 'í') v = 'и';
      else if (ch === 'o') v = finalPlain(i, 'o') ? (soft ? 'ю' : 'у') : 'о';
      else if (ch === 'ó' || ch === 'ô') v = 'о';
      else v = soft ? 'ю' : 'у'; // u ú ü
      // начальное безударное es-/ex-/des- читается через [и]
      if (ch === 'e' && i === 0 && (nx === 's' || nx === 'x') && isCons(nx2)) v = 'и';
      if (ch === 'e' && i === 1 && w[0] === 'd' && nx === 's' && isCons(nx2)) v = 'и';
      out += v; soft = false; continue;
    }
    soft = false;

    switch (ch) {
      case 'b': out += 'б'; break;
      case 'f': out += 'ф'; break;
      case 'v': out += 'в'; break;
      case 'p': out += 'п'; break;
      case 'k': out += 'к'; break;
      case 'w': out += 'у'; break;
      case 'y': out += 'и'; break;
      case 'j': out += 'ж'; break;
      case 'h': break;
      case 'ç': out += 'с'; break;
      case 'c':
        if (nx === 'h') { out += 'ш'; i++; }
        else out += FRONT.includes(nx || '') ? 'с' : 'к';
        break;
      case 'd': out += nextSoundsI(i + 1) ? 'дж' : 'д'; break;
      case 't': out += nextSoundsI(i + 1) ? 'ч' : 'т'; break;
      case 'g':
        if (nx === 'u' && FRONT.includes(nx2 || '')) { out += 'г'; i++; }
        else out += FRONT.includes(nx || '') ? 'ж' : 'г';
        break;
      case 'q':
        if (nx === 'u' && FRONT.includes(nx2 || '')) { out += 'к'; i++; }
        else if (nx === 'u') { out += 'ку'; i++; }
        else out += 'к';
        break;
      case 'l':
        if (nx === 'h') { out += 'ль'; i++; soft = true; }
        else out += coda(i + 1) ? 'у' : 'л';
        break;
      case 'n':
        if (nx === 'h') { out += 'нь'; i++; soft = true; }
        else out += 'н';
        break;
      case 'm': out += 'м'; break;
      case 'r':
        if (nx === 'r') { out += 'х'; i++; }
        else if (i === 0 || 'nls'.includes(w[i - 1]) || coda(i + 1)) out += 'х';
        else out += 'р';
        break;
      case 's':
        if (nx === 's') { out += 'с'; i++; }
        else if (nx === 'c' && FRONT.includes(nx2 || '')) { out += 'с'; i++; }
        else if (nx === 'ç') { out += 'с'; i++; }
        else if (i > 0 && isV(w[i - 1]) && isV(nx)) out += 'з';
        else if (nx && VOICED.includes(nx)) out += 'з';
        else out += 'с';
        break;
      case 'z': out += i === n - 1 ? 'с' : 'з'; break;
      case 'x':
        if (i === n - 1) out += 'кс';
        else if (i === 1 && w[0] === 'e' && isV(nx)) out += 'з';
        else if (i === 1 && w[0] === 'e') out += 'с';
        else out += 'ш';
        break;
      default: out += ch;
    }
  }
  // «ь» перед й/и не нужен, «ьё» → «ьо» читается так же
  return out.replace(/ьй/g, 'й').replace(/ьи/g, 'ьи');
}

export function ptToRu(text) {
  return String(text).normalize('NFC').toLowerCase()
    .replace(/[\p{L}]+(?:-[\p{L}]+)*/gu, m => m.split('-').map(word).join('-'));
}

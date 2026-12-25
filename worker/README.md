# Кнопка «Добавить»: Cloudflare Worker

Сайт лежит на GitHub Pages и работает целиком в браузере, поэтому ключ ИИ нельзя хранить в коде сайта.
Его хранит этот Worker. Сайт отправляет ему текст и PIN, Worker:

1. просит Gemini сделать карточку и/или фразу и выбрать набор или тему;
2. если такой португальский текст уже озвучен в библиотеке `audio/`, берёт готовый mp3;
   иначе озвучивает голосом Antonio (pt-BR-AntonioNeural, Microsoft Edge), как и вся библиотека;
3. одним коммитом дописывает всё в `decks.json`, `phrases.json`, `conj.json`, `pics.json`,
   `translit.json` и `audio/`. GitHub Pages обновляет сайт сам через пару минут.

Если озвучка не получилась даже после повторов, mp3 не добавляется: GitHub Action «Edge voice for new audio» озвучит недостающий файл. Голос Google и голос браузера сайт не использует.

Сразу после коммита GitHub Action `.github/workflows/edge-voice.yml` переозвучивает новые mp3
голосом edge-tts pt-BR-AntonioNeural, как и всю библиотеку (`make_edge_audio.py`).

## Что понадобится

- **Ключ Gemini API** из Google AI Studio. На бесплатном тарифе есть дневные лимиты,
  и Google может использовать запросы бесплатного тарифа для улучшения своих продуктов.
- **Токен GitHub** (fine-grained personal access token):
  GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
  - Repository access: Only select repositories → `portuguese-trainer`.
  - Permissions → Repository permissions → Contents: **Read and write**.
- **PIN**: любые цифры, которые ты будешь вводить на сайте. Без него Worker никому не отвечает.

## Шаги (на компьютере, в папке репозитория)

1. `cd worker`
2. `npx wrangler login` — откроется браузер, войди в свой Cloudflare.
3. `npx wrangler deploy` — в конце будет адрес вида `https://portuguese-trainer-add.ИМЯ.workers.dev`.
4. Задай три секрета, каждый раз вставляя значение, когда спросит:
   - `npx wrangler secret put GEMINI_API_KEY`
   - `npx wrangler secret put GITHUB_TOKEN`
   - `npx wrangler secret put APP_PIN`
5. В `index.html` найди строку `const ADD_API = '';` и впиши адрес из шага 3 с `/add` на конце:
   `const ADD_API = 'https://portuguese-trainer-add.ИМЯ.workers.dev/add';`
   Закоммить и отправь в main.
6. На сайте: главный экран → «Добавить» → введи слово → «Создать». PIN спросит один раз.

Модель Gemini задаётся в `wrangler.toml` (`GEMINI_MODEL`), запасная на случай перегрузки — `GEMINI_FALLBACK_MODEL`. После правки снова `npx wrangler deploy`.

## Важно

`make_decks.py` собирает `decks.json` заново из файлов Anki. Если его запустить,
карточки, добавленные через кнопку, пропадут из `decks.json`. Перед запуском сохрани их отдельно.

## Озвучка реплик «Диалога» (/tts)

`POST /tts {pin, text}` возвращает mp3 с голосом `pt-BR-AntonioNeural`, тем же, что у GitHub Action. Worker озвучивает текст через Microsoft Edge (`edgetts.js` — перенос библиотеки edge-tts 7.4.2 на JavaScript) и хранит готовый mp3 в кэше Cloudflare 30 дней. Доступ неофициальный: если Microsoft его изменит, сайт будет читать реплики голосом браузера, а `edgetts.js` нужно будет сверить с новой версией edge-tts. Проверка без PIN: `GET /tts/selftest` должен вернуть `{"ok":true,...}`.

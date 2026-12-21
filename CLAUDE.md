# Правила работы с этим репозиторием

Сайт правится из двух мест: из Claude Code на компьютере и из Claude в облаке (через pull request в GitHub). Чтобы изменения не расходились, соблюдай порядок ниже.

## Перед началом любой работы

1. `git checkout main`
2. `git pull`

Так ты начинаешь с самой свежей версии main, включая уже принятые pull request.

## После работы

1. `git add` изменённых файлов
2. `git commit` с понятным описанием
3. `git push`

## Где работает сайт

Сайт (pt.nexorvip.trade) отдаёт Cloudflare, а не GitHub Pages. После push в main его загружает
GitHub Action `.github/workflows/deploy-site.yml` (секрет `CLOUDFLARE_API_TOKEN`).
Вручную: `npx wrangler deploy -c site.wrangler.jsonc` в корне репозитория.
Worker кнопки «Добавить», картинок и синхронизации загружается отдельно: `npx wrangler deploy` в папке `worker`.

## Если push отклонён

Это значит, что в GitHub появились изменения, которых у тебя ещё нет. Ничего не теряется:

1. `git pull`
2. `git push`

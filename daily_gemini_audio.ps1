# Daily run: re-voice the next batch of clips with Gemini (free tier ~20/day) and push them.
Set-Location $PSScriptRoot
# Log of the last run, outside the repo
Start-Transcript -Path (Join-Path $PSScriptRoot '..\gemini_audio.log') | Out-Null
git checkout main
git pull
python make_gemini_audio.py
git add audio gemini_audio_done.json
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    git commit -m "Gemini voice: next batch of audio"
    git push
}

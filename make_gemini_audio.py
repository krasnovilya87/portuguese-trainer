"""Re-voice the audio library with Gemini TTS (pt-BR) instead of Google Translate.

Usage (key is read from the environment, never stored in the repo):
    $env:GEMINI_API_KEY = '...'
    python make_gemini_audio.py            # all files not yet done
    python make_gemini_audio.py --limit 1  # just one, to listen first

Progress is kept in gemini_audio_done.json, so the script can be re-run
after hitting the daily free-tier limit and continues where it stopped.
"""
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

import lameenc

BASE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.environ.get("GEMINI_TTS_MODEL", "gemini-3.1-flash-tts-preview")
VOICE = os.environ.get("GEMINI_TTS_VOICE", "Kore")
DONE_FILE = os.path.join(BASE, "gemini_audio_done.json")


def load(name):
    with open(os.path.join(BASE, name), encoding="utf-8") as f:
        return json.load(f)


def norm(s):
    return re.sub(r"[^\w]+", "", s.lower())


def jobs():
    """(audio path, Portuguese text) for every clip the site plays."""
    decks, phrases, conj = load("decks.json"), load("phrases.json"), load("conj.json")
    conj_n = {norm(k): v for k, v in conj.items()}
    out = []
    for d in decks:
        for c in d["cards"]:
            if c.get("a"):
                out.append((f"audio/{c['a']}_f.mp3", c["front"]))
                m = re.search(r"<i>(.*?)</i>", c.get("ex") or "")
                if m:
                    out.append((f"audio/{c['a']}_e.mp3", re.sub(r"<[^>]+>", "", m.group(1)).strip()))
            f = conj_n.get(norm(c["front"]))
            if c.get("cj") and f:
                out.append((f"audio/{c['cj']}.mp3", f"eu {f[0]}, você {f[1]}, a gente {f[2]}, eles {f[3]}"))
    for t, topic in enumerate(phrases, start=1):
        for i, it in enumerate(topic["items"], start=1):
            out.append((f"audio/ph_{t:02d}_{i:02d}.mp3", it["pt"]))
    return out


def tts(text, key):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
    body = {
        "contents": [{"parts": [{"text": f"Leia em português do Brasil, de forma clara e natural: {text}"}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": VOICE}}},
        },
    }
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = json.load(r)
    part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
    rate = int((re.search(r"rate=(\d+)", part.get("mimeType", "")) or [0, 24000])[1])
    return base64.b64decode(part["data"]), rate


def to_mp3(pcm, rate):
    enc = lameenc.Encoder()
    enc.set_bit_rate(64)
    enc.set_in_sample_rate(rate)
    enc.set_channels(1)
    enc.set_quality(2)
    return enc.encode(pcm) + enc.flush()


def key_from_claude_settings():
    """Fallback for scheduled runs: the key from ~/.claude/settings.json "env"."""
    try:
        with open(os.path.expanduser("~/.claude/settings.json"), encoding="utf-8") as f:
            return json.load(f).get("env", {}).get("GEMINI_API_KEY")
    except (OSError, ValueError):
        return None


def main():
    key = os.environ.get("GEMINI_API_KEY") or key_from_claude_settings()
    if not key:
        sys.exit("Set GEMINI_API_KEY first")
    limit = int(sys.argv[sys.argv.index("--limit") + 1]) if "--limit" in sys.argv else None
    done = json.load(open(DONE_FILE, encoding="utf-8")) if os.path.exists(DONE_FILE) else {}
    todo = [(p, t) for p, t in jobs() if done.get(p) != t]
    print(f"{len(todo)} to do")
    for n, (path, text) in enumerate(todo[:limit] if limit else todo, start=1):
        for attempt in range(5):
            try:
                pcm, rate = tts(text, key)
                break
            except urllib.error.HTTPError as e:
                msg = e.read().decode(errors="replace")[:300]
                if e.code in (429, 500, 503) and attempt < 2:
                    time.sleep(20 * (attempt + 1))
                    continue
                if e.code == 429:
                    print(f"\nLimit reached after {n - 1}. Run again tomorrow.")
                    return
                sys.exit(f"\n{path}: HTTP {e.code} {msg}")
        with open(os.path.join(BASE, path), "wb") as f:
            f.write(to_mp3(pcm, rate))
        done[path] = text
        with open(DONE_FILE, "w", encoding="utf-8") as f:
            json.dump(done, f, ensure_ascii=False, indent=0)
        print(f"\r{n}/{len(todo)} {path}", end="", flush=True)
    print("\ndone")


if __name__ == "__main__":
    main()

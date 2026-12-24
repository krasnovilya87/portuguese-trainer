"""Voice the whole audio library with edge-tts (Microsoft neural voice pt-BR-AntonioNeural).

    python make_edge_audio.py          # every clip the site plays
    python make_edge_audio.py --missing # only clips that do not exist yet
    python make_edge_audio.py --paths audio/a.mp3 audio/b.mp3

No key needed. Writes mp3 under the same names, so the site needs no changes.
"""
import asyncio
import json
import os
import re
import sys

import edge_tts

BASE = os.path.dirname(os.path.abspath(__file__))
VOICE = os.environ.get("EDGE_TTS_VOICE", "pt-BR-AntonioNeural")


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
    # вопросы режима «Диалог»
    if os.path.exists(os.path.join(BASE, "dialogs.json")):
        for t, dlg in enumerate(load("dialogs.json"), start=1):
            for i, q in enumerate(dlg["questions"], start=1):
                out.append((f"audio/dlg_{t:02d}_{i:02d}.mp3", q["q"]))
    return out


async def main():
    todo = jobs()
    if "--missing" in sys.argv:
        todo = [(p, t) for p, t in todo if not os.path.exists(os.path.join(BASE, p))]
    if "--paths" in sys.argv:
        # only the given files (used by the GitHub Action for clips the Worker just added)
        want = {p.replace("\\", "/") for p in sys.argv[sys.argv.index("--paths") + 1:]}
        todo = [(p, t) for p, t in todo if p in want]
    for n, (path, text) in enumerate(todo, start=1):
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, VOICE).save(os.path.join(BASE, path))
                break
            except Exception as e:
                if attempt == 2:
                    sys.exit(f"\n{path}: {e}")
                await asyncio.sleep(5)
        print(f"\r{n}/{len(todo)}", end="", flush=True)
    print("\ndone")


if __name__ == "__main__":
    asyncio.run(main())

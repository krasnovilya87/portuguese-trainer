import os
import re
import sys
from gtts import gTTS

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "audio")
os.makedirs(OUT, exist_ok=True)

SOURCES = {
    "etap1": os.path.join(BASE, "..", "pt-br_etap1_anki.txt"),
    "etap2": os.path.join(BASE, "..", "pt-br_etap2_anki.txt"),
}


def strip_html(s):
    return re.sub(r"<[^>]+>", "", s).strip()


def cards(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line.strip() or line.startswith("#") or "\t" not in line:
                continue
            front, back = line.split("\t", 1)
            parts = back.split("<br>")
            example = ""
            for p in parts[1:]:
                if "<i>" in p:
                    m = re.search(r"<i>(.*?)</i>", p)
                    if m:
                        example = strip_html(m.group(1))
            yield strip_html(front), example


def speak(text, fname):
    path = os.path.join(OUT, fname)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    gTTS(text=text, lang="pt", tld="com.br", slow=False).save(path)


count = 0
for stage, src in SOURCES.items():
    for i, (front, example) in enumerate(cards(src), start=1):
        speak(front, f"{stage}_{i:03d}_f.mp3")
        count += 1
        if example:
            speak(example, f"{stage}_{i:03d}_e.mp3")
            count += 1
        sys.stdout.write(f"\r{stage} {i}")
        sys.stdout.flush()
    print()
print("done", count)

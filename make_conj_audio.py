import json
import os
import re
from gtts import gTTS

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "audio")
os.makedirs(OUT, exist_ok=True)

with open(os.path.join(BASE, "conj.json"), encoding="utf-8") as f:
    conj = json.load(f)


def norm(s):
    return re.sub(r"[^\w]+", "", s.lower())


conj = {norm(k): v for k, v in conj.items()}

SOURCES = {
    "etap1": os.path.join(BASE, "..", "pt-br_etap1_anki.txt"),
    "etap2": os.path.join(BASE, "..", "pt-br_etap2_anki.txt"),
}

count = 0
for stage, src in SOURCES.items():
    n = 0
    with open(src, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line.strip() or line.startswith("#") or "\t" not in line:
                continue
            n += 1
            front = line.split("\t", 1)[0].strip()
            forms = conj.get(norm(front))
            if not forms:
                continue
            eu, voce, gente, eles = forms
            text = f"eu {eu}, você {voce}, a gente {gente}, eles {eles}"
            path = os.path.join(OUT, f"conj_{stage}_{n:03d}.mp3")
            if not os.path.exists(path):
                gTTS(text=text, lang="pt", tld="com.br").save(path)
            count += 1
print("done", count)

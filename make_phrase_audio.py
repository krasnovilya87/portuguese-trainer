import json
import os
from gtts import gTTS

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "audio")
os.makedirs(OUT, exist_ok=True)

with open(os.path.join(BASE, "phrases.json"), encoding="utf-8") as f:
    topics = json.load(f)

count = 0
for t, topic in enumerate(topics, start=1):
    for i, item in enumerate(topic["items"], start=1):
        path = os.path.join(OUT, f"ph_{t:02d}_{i:02d}.mp3")
        if not os.path.exists(path):
            gTTS(text=item["pt"], lang="pt", tld="com.br").save(path)
        count += 1
print("done", count)

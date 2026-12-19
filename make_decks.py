import json
import os
import re

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(BASE, "..")

with open(os.path.join(BASE, "assoc.json"), encoding="utf-8") as f:
    ASSOC = json.load(f)

with open(os.path.join(BASE, "conj.json"), encoding="utf-8") as f:
    conj = {re.sub(r"[^\w]+", "", k.lower()): v for k, v in json.load(f).items()}

NUMBERS = {"zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez",
           "onze", "doze", "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito",
           "dezenove", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta",
           "oitenta", "noventa", "cem"}
NOUNS = {"casa", "água", "café", "cerveja", "pão", "banheiro", "dinheiro", "carro", "dia",
         "pessoa", "homem", "mulher", "amigo", "família", "filho", "filha", "mãe", "pai",
         "trabalho", "cidade", "rua", "loja", "mercado", "restaurante", "hotel", "ônibus",
         "táxi", "metrô", "hoje", "amanhã", "ontem", "agora", "hora", "semana", "ano", "manhã",
         "noite", "comida", "arroz", "feijão", "carne", "frango", "leite", "banana", "conta",
         "troco", "cartão", "celular", "endereço", "trânsito", "porta", "janela", "chave"}
ADJ = {"bom", "bonito", "grande", "pequeno", "novo", "velho", "ruim", "caro", "barato",
       "rápido", "quente", "frio", "cansado", "feliz", "triste", "ótimo", "legal"}

TOPICS = [
    {"id": "numbers", "title": "Числа", "cards": []},
    {"id": "verbs", "title": "Глаголы", "cards": []},
    {"id": "nouns", "title": "Существительные", "cards": []},
    {"id": "adjs", "title": "Прилагательные", "cards": []},
    {"id": "phrases", "title": "Фразы", "cards": []},
]


def strip(s):
    return re.sub(r"<[^>]+>", "", s).strip()


def classify(front):
    k = re.sub(r"[^\w]+", "", front.lower())
    if k in {re.sub(r"[^\w]+", "", n) for n in NUMBERS}:
        return 0
    if k in conj:
        return 1
    if k in {re.sub(r"[^\w]+", "", n) for n in NOUNS}:
        return 2
    if k in {re.sub(r"[^\w]+", "", n) for n in ADJ}:
        return 3
    return 4


for stage, fname in [("etap1", "pt-br_etap1_anki.txt"), ("etap2", "pt-br_etap2_anki.txt")]:
    n = 0
    with open(os.path.join(ROOT, fname), encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line.strip() or line.startswith("#") or "\t" not in line:
                continue
            n += 1
            front, back = line.split("\t", 1)
            front = front.strip()
            parts = back.split("<br>")
            rest = parts[1:]
            ex = next((l for l in rest if "<i>" in l), "")
            assoc = " ".join(strip(l) for l in rest if "<i>" not in l)
            assoc = ASSOC.get(front, assoc)
            k = re.sub(r"[^\w]+", "", front.lower())
            card = {
                "front": front,
                "tr": strip(parts[0]),
                "assoc": assoc,
                "ex": ex,
                "a": f"{stage}_{n:03d}",
                "cj": f"conj_{stage}_{n:03d}" if k in conj else "",
            }
            TOPICS[classify(front)]["cards"].append(card)

with open(os.path.join(BASE, "decks.json"), "w", encoding="utf-8") as f:
    json.dump(TOPICS, f, ensure_ascii=False)

print({t["id"]: len(t["cards"]) for t in TOPICS})

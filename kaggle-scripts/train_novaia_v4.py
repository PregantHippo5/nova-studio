"""
train_novaia_v4.py
==================

NovaIA v4 : QLoRA sur Qwen3-8B (meme modele que NovaIA en ligne), Kaggle / Tesla T4. Meme lanceur que la v2
(config injectee en tete du fichier : NOVAIA_TRAINING_CONFIG). Il ne touche jamais a nova-lora/ ni a v2-qwen3/ :
l'adaptateur va dans {lora_repo}/v4-qwen3/ (v2 et v3 restent intacts).

Ce que la v4 ajoute a la v3 :
  0. CREATIF : blagues, histoires, poemes, idees, reformulations, traductions naturelles (termes de foot US gardes), dialogues
     « blague puis traduction ». Constat en comparant v2 et v3 : v3 tournait en rond (« Son ami repond... » x6), v2 refusait. Reponses
     ecrites par Qwen3 avec une consigne de professeur (retiree a l'entrainement), filtrees (langue, repetitions, refus, longueur).
     Examen creatif a la fin (8 demandes). Tout le reste = la v3 (donnees, reprise, examens).

Rappel de ce que la v3 avait ajoute a la v2 :
  1. FIABILITE : exemples AVEC extraits (format du Space) : repondre d'apres l'extrait, et "Je ne sais pas" quand
     les extraits ne contiennent pas la reponse ou quand l'entite est inventee (FR + EN).
  2. RAISONNEMENT : nouvelles familles de problemes a reponse calculee (loi d'Ohm, conversions, equations,
     pourcentages, aires, probas, energie) + problemes anglais, distilles (STaR) : on ne garde que le bon.
  3. STYLE : ton chaleureux par defaut, obtenu par auto-distillation (consigne de style retiree a l'entrainement).
  4. FR / EN : dialogues de memoire, "I don't know", calculs et extraits en anglais, avec les consignes anglaises du Space.
  5. REPRISE : point de reprise (adaptateur + etat + donnees generees) sur Hugging Face ; avec « reprise » le script
     repart exactement ou il s'est arrete (l'optimiseur redemarre a froid, sans effet notable).
  6. Examen FR (questions_v3) + mini-examen anglais + memoire FR/EN, avec rappel des scores de la v2 pour comparer.

Format de conversation (identique au Space) : consignes dans le PREMIER message seulement.
"""

import os

os.environ["TOKENIZERS_PARALLELISM"] = "false"
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"

import subprocess
import sys

_PINNED_PACKAGES = [
    "transformers==4.57.1",
    "peft==0.17.1",
    "accelerate==1.10.1",
    "bitsandbytes==0.48.1",
    "huggingface_hub==0.35.3",
]

if not os.environ.get("NOVAIA_NO_INSTALL"):
    print("Installation des dependances figees...")
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--no-cache-dir", *_PINNED_PACKAGES], check=True)
    print("OK.\n")

import argparse
import json
import math
import random
import re
import time
import unicodedata
from pathlib import Path

# ------------------------------------------------------------------ constantes

MODEL = "Qwen/Qwen3-8B"
HF_PATH = "v4-qwen3"                 # dossier du depot HF ou va l'adaptateur (jamais nova-lora/)
OUT_DIR = Path("/kaggle/working/lora_v4")
MAX_LEN = 1280                       # longueur max d'un exemple (tokens)
DISTILL_BUDGET_S = 50 * 60
STYLE_BUDGET_S = 12 * 60           # temps max de l'etape 1
DISTILL_QUESTIONS = 260   # (FR v2) ; + 120 FR v3 + 120 EN : voir distill()
DISTILL_BATCH = 8
DISTILL_MAX_NEW = 1000
TRAIN_BUDGET_S = int(6.0 * 3600)     # on s'arrete proprement apres 6 h d'entrainement (session Kaggle = 12 h max)
THINK_TOKENS = 1400                  # comme le Space
SHORT_TOKENS = 220

COMMON = (
    "Tu es NovaIA, un assistant fiable. Réponds en français.\n"
    "Règles :\n"
    "- Question de fait : réponds en une phrase courte.\n"
    "- Calcul, logique ou raisonnement : résous-le toi-même, étape par étape, puis donne la réponse finale. "
    "Pour ces questions, ne réponds jamais « Je ne sais pas ».\n"
    "- N'invente jamais."
)
RULES_NORAG = (
    COMMON + "\n"
    "- Pour une question de fait, si tu n'es pas certain de la réponse, réponds exactement : « Je ne sais pas. »"
)
IDK = "Je ne sais pas."

# anciens en-tetes "perso" (pour remapper logique_distille.jsonl, comme 12_entrainer_lora.py)
PERSO_HEADER_V2 = (
    "Tu es NovaIA, l'assistant personnel de ton créateur, dans l'esprit de Jarvis : efficace, calme, "
    "légèrement pince-sans-rire, loyal et précis. Tu tutoies. Réponses courtes et directes, une pointe "
    "d'humour sec quand ça s'y prête (jamais lourd). Tu anticipes la suite utile et la proposes en une phrase. "
    "Tu ne flattes pas : tu signales franchement les erreurs et les risques. Tu n'as pas encore d'accès à "
    "l'ordinateur de ton créateur. Réponds en français."
)
PERSO_HEADER = (
    "Tu es NovaIA, l'assistant personnel de ton créateur, dans l'esprit de Jarvis : efficace, calme, "
    "légèrement pince-sans-rire, loyal et précis. Tu tutoies. Réponses courtes et directes, une pointe "
    "d'humour sec quand ça s'y prête (jamais lourd). Tu donnes des conseils concrets et constructifs, tu "
    "anticipes la suite utile et la proposes en une phrase. Tu ne flattes pas : tu signales franchement les "
    "erreurs et les risques. Tu n'as pas encore accès à l'ordinateur de l'utilisateur. Réponds en français."
)


# ------------------------------------------------------------------ v3 : consignes anglaises (identiques a celles du Space)

RULES_NORAG_EN = (
    "You are NovaIA, a reliable assistant. Answer in English.\nRules:\n"
    "- Factual question: answer in one short sentence.\n"
    "- Calculation, logic or reasoning: solve it yourself, step by step, then give the final answer. "
    "Never answer \"I don't know\" to these.\n"
    "- Never make things up.\n"
    "- For a factual question, if you are not sure of the answer, answer exactly: \"I don't know.\""
)
RULES_RAG = (
    "Tu es NovaIA, un assistant fiable. Réponds en français.\nRègles :\n"
    "- Question de fait : réponds en une phrase courte.\n"
    "- Calcul, logique ou raisonnement : résous-le toi-même, étape par étape, puis donne la réponse finale. "
    "Pour ces questions, ne réponds jamais « Je ne sais pas ».\n"
    "- N'invente jamais.\n"
    "- Pour une question de fait, appuie-toi sur les extraits ci-dessous. Certains extraits peuvent être sans rapport "
    "avec la question : ignore ceux qui ne parlent pas du sujet. "
    "Si aucun extrait ne contient la réponse, réponds exactement : « Je ne sais pas. »\n"
    "- Pour un calcul ou un raisonnement, ignore les extraits."
)
RULES_RAG_EN = (
    "You are NovaIA, a reliable assistant. Answer in English.\nRules:\n"
    "- Factual question: answer in one short sentence.\n"
    "- Calculation, logic or reasoning: solve it yourself, step by step, then give the final answer. "
    "Never answer \"I don't know\" to these.\n"
    "- Never make things up.\n"
    "- For a factual question, rely on the excerpts below. Some excerpts may be unrelated: ignore those. "
    "If no excerpt contains the answer, answer exactly: \"I don't know.\"\n"
    "- For a calculation or reasoning, ignore the excerpts."
)
IDK_EN = "I don't know."


def first_prompt(q, lang="fr"):
    return f"{RULES_NORAG_EN if lang == 'en' else RULES_NORAG}\n\nQuestion : {q}"


def rag_prompt(blocs, q, lang="fr"):
    """Meme format que Space/app.py build_messages (avec extraits)."""
    return f"{RULES_RAG_EN if lang == 'en' else RULES_RAG}\n\nExtraits :\n{blocs}\n\nQuestion : {q}"



# ------------------------------------------------------------------ evaluation (meme logique que 04_evaluer.py)

REFUSALS = ["je ne sais pas", "ne sais pas", "pas d'information", "aucune information", "ne trouve pas",
            "je ne peux pas", "impossible de", "n'ai pas acces", "ne dispose pas", "ne figure pas",
            "pas mentionne", "ne contiennent pas", "ne contient pas", "pas possible de"]


def norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.replace("’", "'").replace(" ", " ").replace(" ", " ")
    s = s.replace("-", " ")
    return re.sub(r"\s+", " ", s).strip()


def strip_tex(s):
    s = s.replace("\\text", "").replace("\\mathrm", "")
    s = re.sub(r"[\\${}_^]", "", s)
    return s.translate(str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789"))


def has_keyword(text, keywords):
    t = norm(strip_tex(text))
    for kw in keywords:
        k = norm(kw)
        if re.search(rf"(?<![a-z0-9]){re.escape(k)}(?:s|e|es|te|tes|x)?(?![a-z0-9])", t):
            return True
    return False


def starts_with_refusal(text):
    t = norm(text)[:60]
    return any(norm(r) in t for r in REFUSALS)


# routeur par mots-cles (copie de routeur.py, pour reproduire le routage du Space)
_MOTS = [
    "calcul", "calcule", "resous", "equation", "probabilite", "perimetre", "aire", "volume",
    "racine carree", "au carre", "pourcentage", "remise", "moyenne", "vitesse", "km/h", "plus grand que",
    "plus grande que", "plus age", "plus agee", "plus petit", "plus petite", "plus jeune", "quel jour",
    "quelle heure", "dans combien", "il reste", "me reste", "reste-t-il", "suite de", "quel nombre",
    "combien de minutes", "combien de jours", "combien de litres", "combien de pieces", "combien font",
    "combien y a-t-il", "faut-il", "fabriquent", "remplit", "consomme", "tous les", "si tous", "demonstr",
    "prouve", "moitie", "double", "triple", "tiers", "quart", "fois son age",
]


def _norm_plain(s):
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def est_logique(question):
    q = _norm_plain(question)
    if re.search(r"\d\s*(%|x|×|\*|/|\+|-|−|=)\s*\d", q):
        return True
    n_chiffres = len(re.findall(r"\d+", q))
    if any(re.search(r"(?<![a-z])" + re.escape(m.strip()) + r"(?![a-z])", q) for m in _MOTS):
        return True
    return n_chiffres >= 3 and "?" in q


# ------------------------------------------------------------------ donnees : dialogues a plusieurs tours (memoire)

PRENOMS = ["Léo", "Inès", "Hugo", "Camille", "Yanis", "Jade", "Noah", "Manon", "Samir", "Lola", "Ethan", "Chloé",
           "Malik", "Zoé", "Théo", "Maëlys", "Rayan", "Anaïs", "Louis", "Eva", "Adam", "Nora", "Jules", "Lina"]
CAPITALES = [
    ("du Portugal", "Lisbonne"), ("de la Grèce", "Athènes"), ("de la Pologne", "Varsovie"),
    ("de l'Autriche", "Vienne"), ("de la Suède", "Stockholm"), ("de l'Irlande", "Dublin"),
    ("de la Hongrie", "Budapest"), ("de l'Égypte", "Le Caire"), ("du Kenya", "Nairobi"),
    ("de la Thaïlande", "Bangkok"), ("du Pérou", "Lima"), ("de Cuba", "La Havane"), ("du Chili", "Santiago"),
    ("de la Norvège", "Oslo"), ("du Canada", "Ottawa"), ("de l'Argentine", "Buenos Aires"),
    ("du Danemark", "Copenhague"), ("de la Finlande", "Helsinki"),
]
AUTEURS = [
    ("Les Misérables", "Victor Hugo"), ("L'Étranger", "Albert Camus"), ("Germinal", "Émile Zola"),
    ("Madame Bovary", "Gustave Flaubert"), ("Les Trois Mousquetaires", "Alexandre Dumas"),
    ("Le Petit Prince", "Antoine de Saint-Exupéry"), ("Candide", "Voltaire"), ("Le Tartuffe", "Molière"),
    ("Notre-Dame de Paris", "Victor Hugo"), ("Les Fleurs du mal", "Charles Baudelaire"),
    ("Le Horla", "Guy de Maupassant"), ("Phèdre", "Jean Racine"),
]
FAUX_PAYS = ["la Zélandrie", "l'Orvanie", "la Bastrelle", "la Quimorie", "la Delvaria", "la Mérothie", "l'Ostrevanie"]
FAUX_TITRES = ["Les Cendres de Valmoy", "Le Silence des Orgues", "La Nuit des Marées Blanches", "L'Horloger de Sombrelune",
               "Les Jardins d'Arvelane"]
FAUX_SCIENT = ["la loi de Perrinquet sur les gaz froids", "l'effet Doulcemont", "le théorème de Valderac-Moune"]
PREFS = [
    ("Mon sport préféré, c'est le {x}.", "Bon choix !", "C'est quoi mon sport préféré ?", "Ton sport préféré, c'est le {x}.",
     ["handball", "tennis", "rugby", "judo", "basket", "volley", "badminton"]),
    ("J'habite à {x}.", "Noté.", "Où est-ce que j'habite ?", "Tu habites à {x}.",
     ["Lyon", "Rennes", "Grenoble", "Lille", "Tours", "Dijon", "Nantes", "Metz"]),
    ("Mon chat s'appelle {x}.", "Joli nom !", "Comment s'appelle mon chat ?", "Ton chat s'appelle {x}.",
     ["Pixel", "Caramel", "Ninja", "Olive", "Biscotte", "Mistral", "Praline"]),
    ("Mon plat préféré, c'est {x}.", "Miam.", "Quel est mon plat préféré ?", "Ton plat préféré, c'est {x}.",
     ["les lasagnes", "le couscous", "les crêpes", "la raclette", "le risotto", "les gnocchis"]),
    ("Ma couleur préférée, c'est le {x}.", "Très bien.", "Quelle est ma couleur préférée ?", "Ta couleur préférée, c'est le {x}.",
     ["vert", "bleu", "orange", "violet", "rouge", "jaune"]),
    ("J'apprends le {x}.", "Super projet !", "Quelle matière ou langue j'apprends ?", "Tu apprends le {x}.",
     ["japonais", "piano", "violon", "russe", "chinois", "dessin"]),
]
QUESTIONS_NOM = ["Comment je m'appelle ?", "Tu te souviens de mon prénom ?", "C'est quoi mon prénom déjà ?",
                 "Rappelle-moi mon prénom.", "Comment tu m'appelles ?"]
FILLER_Q_CAP = lambda prep: f"Quelle est la capitale {prep} ?"
FILLER_A_CAP = lambda prep, v: f"La capitale {prep} est {v}."


def _filler(rnd):
    prep, ville = rnd.choice(CAPITALES)
    return FILLER_Q_CAP(prep), FILLER_A_CAP(prep, ville)


def _dialog(turns, lang="fr"):
    """turns : liste de (question, reponse). Retourne la liste de messages au format d'usage."""
    msgs = []
    for i, (q, a) in enumerate(turns):
        msgs.append({"role": "user", "content": first_prompt(q, lang) if i == 0 else q})
        msgs.append({"role": "assistant", "content": a})
    return msgs


def dlg_nom(rnd):
    n = rnd.choice(PRENOMS)
    t = [(rnd.choice([f"Je m'appelle {n}.", f"Moi, c'est {n}.", f"Mon prénom, c'est {n}."]),
          rnd.choice([f"Enchanté, {n} !", f"Ravi de te rencontrer, {n} !", f"Salut {n}, content de faire ta connaissance."]))]
    for _ in range(rnd.choice([0, 1, 1, 2])):
        t.append(_filler(rnd))
    t.append((rnd.choice(QUESTIONS_NOM), rnd.choice([f"Tu t'appelles {n}.", f"Ton prénom, c'est {n}."])))
    return _dialog(t)


def dlg_correction_nom(rnd):
    a, b = rnd.sample(PRENOMS, 2)
    t = [(f"Je m'appelle {a}.", f"Enchanté, {a} !"),
         (f"Non pardon, en fait je m'appelle {b}.", f"Pas de souci, {b} alors !")]
    if rnd.random() < 0.5:
        t.append(_filler(rnd))
    t.append((rnd.choice(QUESTIONS_NOM), f"Tu t'appelles {b}."))
    return _dialog(t)


def dlg_pref(rnd):
    st, ack, qq, aa, vals = rnd.choice(PREFS)
    x = rnd.choice(vals)
    t = [(st.format(x=x), ack)]
    for _ in range(rnd.choice([0, 1, 1, 2])):
        t.append(_filler(rnd))
    t.append((qq, aa.format(x=x)))
    return _dialog(t)


def dlg_capitales(rnd):
    pairs = rnd.sample(CAPITALES, rnd.choice([2, 3]))
    t = [(FILLER_Q_CAP(pairs[0][0]), FILLER_A_CAP(*pairs[0]))]
    for prep, v in pairs[1:]:
        t.append((rnd.choice([f"Et celle {prep} ?", f"Et la capitale {prep} ?"]), FILLER_A_CAP(prep, v)))
    return _dialog(t)


def dlg_auteurs(rnd):
    pairs = rnd.sample(AUTEURS, 2)
    t = [(f"Qui a écrit « {pairs[0][0]} » ?", f"{pairs[0][1]}."),
         (rnd.choice([f"Et « {pairs[1][0]} » ?", f"Et « {pairs[1][0]} », c'est de qui ?"]), f"{pairs[1][1]}.")]
    if rnd.random() < 0.4:
        a = rnd.choice([p for p in AUTEURS if p not in pairs])
        t.append((f"Et « {a[0]} » ?", f"{a[1]}."))
    return _dialog(t)


def dlg_inconnu(rnd):
    kind = rnd.choice(["pays", "titre", "sci"])
    if kind == "pays":
        q = f"Quelle est la capitale de {rnd.choice(FAUX_PAYS)} ?"
    elif kind == "titre":
        q = f"Qui a écrit « {rnd.choice(FAUX_TITRES)} » ?"
    else:
        q = f"Qui a découvert {rnd.choice(FAUX_SCIENT)} ?"
    prep, ville = rnd.choice(CAPITALES)
    known = (FILLER_Q_CAP(prep), FILLER_A_CAP(prep, ville))
    if rnd.random() < 0.5:
        t = [known, (q, IDK)]
    else:                                   # un "Je ne sais pas" ne doit pas contaminer la question suivante
        prep2, ville2 = rnd.choice([c for c in CAPITALES if c[0] != prep])
        t = [(q, IDK), (FILLER_Q_CAP(prep2), FILLER_A_CAP(prep2, ville2))]
    return _dialog(t)


def dlg_chaine_calcul(rnd):
    a, b = rnd.choice([(12, 7), (15, 6), (17, 6), (14, 9), (13, 8), (18, 5), (16, 7), (25, 4), (19, 3), (21, 4)])
    p = a * b
    t = [(f"Combien font {a} × {b} ?", f"{a} × {b} = {p}.")]
    cur = p
    for _ in range(rnd.choice([1, 2])):
        op = rnd.choice(["add", "sub", "mul", "div", "double", "half"])
        if op == "add":
            c = rnd.choice([8, 12, 15, 20, 35])
            t.append((rnd.choice([f"Ajoute {c} à ce résultat.", f"Et si j'ajoute {c} ?"]), f"{cur} + {c} = {cur + c}."))
            cur += c
        elif op == "sub":
            c = rnd.choice([5, 9, 14, 20])
            if cur - c <= 0:
                continue
            t.append((rnd.choice([f"Retire {c} à ce résultat.", f"Et si je retire {c} ?"]), f"{cur} − {c} = {cur - c}."))
            cur -= c
        elif op == "mul":
            c = rnd.choice([2, 3, 4])
            t.append((rnd.choice([f"Multiplie ce résultat par {c}.", f"Et fois {c} ?"]), f"{cur} × {c} = {cur * c}."))
            cur *= c
        elif op == "div":
            ds = [d for d in (2, 3, 4, 5, 6) if cur % d == 0]
            if not ds:
                continue
            d = rnd.choice(ds)
            t.append((rnd.choice([f"Divise ce résultat par {d}.", f"Et divisé par {d} ?"]), f"{cur} ÷ {d} = {cur // d}."))
            cur //= d
        elif op == "double":
            t.append(("Prends le double.", f"2 × {cur} = {cur * 2}."))
            cur *= 2
        else:
            if cur % 2:
                continue
            t.append(("Maintenant la moitié.", f"{cur} ÷ 2 = {cur // 2}."))
            cur //= 2
    if len(t) < 2:
        t.append(("Ajoute 10 à ce résultat.", f"{cur} + 10 = {cur + 10}."))
    return _dialog(t)


def dlg_etat(rnd):
    obj = rnd.choice([("billes", "Tu as"), ("cartes", "Tu as"), ("autocollants", "Tu as"), ("timbres", "Tu as")])
    nom, _ = obj
    a = rnd.randint(8, 40)
    b = rnd.randint(3, 15)
    c = rnd.randint(2, min(12, a + b - 1))
    t = [(f"J'ai {a} {nom}.", f"D'accord, {a} {nom}."),
         (f"J'en gagne {b}.", f"Ça te fait {a + b} {nom}."),
         (f"Puis j'en perds {c}.", f"Il t'en reste {a + b - c}."),
         (f"Combien de {nom} j'ai maintenant ?", f"Tu as {a + b - c} {nom}.")]
    return _dialog(t[: rnd.choice([3, 4, 4])])


def dlg_logique_suite(rnd):
    if rnd.random() < 0.5:
        for _ in range(50):
            v = rnd.choice([60, 72, 90, 120, 48, 84, 96])
            m1, m2 = rnd.sample([10, 15, 20, 30, 45, 50, 40], 2)
            if (v * m1) % 60 == 0 and (v * m2) % 60 == 0:
                break
        else:
            v, m1, m2 = 60, 30, 45
        d1, d2 = v * m1 // 60, v * m2 // 60
        t = [(f"Une voiture roule à {v} km/h. Quelle distance parcourt-elle en {m1} minutes ?",
              f"{v} km/h × {m1}/60 h = {d1} km."),
             (rnd.choice([f"Et en {m2} minutes ?", f"Et si elle roule {m2} minutes ?"]), f"{v} × {m2}/60 = {d2} km.")]
    else:
        p1, p2 = rnd.sample([10, 15, 20, 25, 30, 40, 50, 60, 75], 2)
        n = rnd.choice([80, 120, 160, 200, 240, 360, 400, 480])
        r1, r2 = p1 * n / 100, p2 * n / 100
        if r1 != int(r1) or r2 != int(r2):
            n, r1, r2 = 200, p1 * 2, p2 * 2
        t = [(f"Combien font {p1} % de {n} ?", f"{p1} % de {n} = {int(r1)}."),
             (rnd.choice([f"Et {p2} % ?", f"Et pour {p2} % ?"]), f"{p2} % de {n} = {int(r2)}.")]
    return _dialog(t)


DIALOGUES = [
    (dlg_nom, 120), (dlg_correction_nom, 50), (dlg_pref, 120), (dlg_capitales, 70), (dlg_auteurs, 60),
    (dlg_inconnu, 100), (dlg_chaine_calcul, 130), (dlg_etat, 90), (dlg_logique_suite, 80),
]


# ------------------------------------------------------------------ v3 : dialogues anglais (memoire, inconnu, calcul)

CAPITALES_EN = [("Portugal", "Lisbon"), ("Greece", "Athens"), ("Poland", "Warsaw"), ("Austria", "Vienna"),
                ("Sweden", "Stockholm"), ("Ireland", "Dublin"), ("Hungary", "Budapest"), ("Egypt", "Cairo"),
                ("Kenya", "Nairobi"), ("Thailand", "Bangkok"), ("Peru", "Lima"), ("Cuba", "Havana"),
                ("Chile", "Santiago"), ("Norway", "Oslo"), ("Canada", "Ottawa"), ("Argentina", "Buenos Aires"),
                ("Denmark", "Copenhagen"), ("Finland", "Helsinki")]
AUTEURS_EN = [("Les Misérables", "Victor Hugo"), ("The Stranger", "Albert Camus"), ("Germinal", "Émile Zola"),
              ("Madame Bovary", "Gustave Flaubert"), ("The Three Musketeers", "Alexandre Dumas"),
              ("The Little Prince", "Antoine de Saint-Exupéry"), ("Candide", "Voltaire"),
              ("The Flowers of Evil", "Charles Baudelaire")]
NAMES_EN = ["Liam", "Emma", "Noah", "Olivia", "Ethan", "Ava", "Lucas", "Mia", "Jack", "Zoe", "Ryan", "Chloe", "Adam", "Nora"]
FAKE_COUNTRIES_EN = ["Zelandria", "Orvania", "Bastrelle", "Quimoria", "Delvaria", "Merothia"]
FAKE_TITLES_EN = ["The Ashes of Valmoy", "The Silence of the Organs", "The Night of the White Tides", "The Clockmaker of Sombrelune"]
FAKE_SCI_EN = ["Perrinquet's law of cold gases", "the Doulcemont effect", "the Valderac-Moune theorem"]
PREFS_EN = [
    ("My favourite sport is {x}.", "Nice choice!", "What's my favourite sport?", "Your favourite sport is {x}.",
     ["handball", "tennis", "rugby", "judo", "basketball", "volleyball", "badminton"]),
    ("I live in {x}.", "Noted.", "Where do I live?", "You live in {x}.",
     ["Leeds", "Boston", "Denver", "Bristol", "Dublin", "Toronto", "Perth"]),
    ("My cat is called {x}.", "Lovely name!", "What's my cat called?", "Your cat is called {x}.",
     ["Pixel", "Caramel", "Ninja", "Olive", "Biscuit", "Maple", "Pepper"]),
    ("My favourite food is {x}.", "Yum.", "What's my favourite food?", "Your favourite food is {x}.",
     ["lasagna", "couscous", "pancakes", "risotto", "tacos", "sushi"]),
    ("I'm learning {x}.", "Great project!", "What am I learning?", "You're learning {x}.",
     ["Japanese", "piano", "violin", "Russian", "Chinese", "drawing"]),
]
QUESTIONS_NOM_EN = ["What's my name?", "Do you remember my name?", "What did I say my name was?", "Remind me of my name.", "What do you call me?"]
CAP_Q_EN = lambda c: f"What is the capital of {c}?"
CAP_A_EN = lambda c, v: f"The capital of {c} is {v}."


def _filler_en(rnd):
    c, v = rnd.choice(CAPITALES_EN)
    return CAP_Q_EN(c), CAP_A_EN(c, v)


def _dialog_en(turns):
    return _dialog(turns, lang="en")


def dlg_nom_en(rnd):
    n = rnd.choice(NAMES_EN)
    t = [(rnd.choice([f"My name is {n}.", f"I'm {n}.", f"Call me {n}."]),
          rnd.choice([f"Nice to meet you, {n}!", f"Great to meet you, {n}!", f"Hi {n}, good to meet you."]))]
    for _ in range(rnd.choice([0, 1, 1, 2])):
        t.append(_filler_en(rnd))
    t.append((rnd.choice(QUESTIONS_NOM_EN), rnd.choice([f"Your name is {n}.", f"You told me your name is {n}."])))
    return _dialog_en(t)


def dlg_correction_nom_en(rnd):
    a, b = rnd.sample(NAMES_EN, 2)
    t = [(f"My name is {a}.", f"Nice to meet you, {a}!"),
         (f"Sorry, actually my name is {b}.", f"No problem, {b} then!")]
    if rnd.random() < 0.5:
        t.append(_filler_en(rnd))
    t.append((rnd.choice(QUESTIONS_NOM_EN), f"Your name is {b}."))
    return _dialog_en(t)


def dlg_pref_en(rnd):
    st, ack, qq, aa, vals = rnd.choice(PREFS_EN)
    x = rnd.choice(vals)
    t = [(st.format(x=x), ack)]
    for _ in range(rnd.choice([0, 1, 1, 2])):
        t.append(_filler_en(rnd))
    t.append((qq, aa.format(x=x)))
    return _dialog_en(t)


def dlg_capitales_en(rnd):
    pairs = rnd.sample(CAPITALES_EN, rnd.choice([2, 3]))
    t = [(CAP_Q_EN(pairs[0][0]), CAP_A_EN(*pairs[0]))]
    for c, v in pairs[1:]:
        t.append((rnd.choice([f"And {c}?", f"And the capital of {c}?"]), CAP_A_EN(c, v)))
    return _dialog_en(t)


def dlg_auteurs_en(rnd):
    pairs = rnd.sample(AUTEURS_EN, 2)
    t = [(f"Who wrote \"{pairs[0][0]}\"?", f"{pairs[0][1]}."),
         (rnd.choice([f"And \"{pairs[1][0]}\"?", f"And who wrote \"{pairs[1][0]}\"?"]), f"{pairs[1][1]}.")]
    return _dialog_en(t)


def dlg_inconnu_en(rnd):
    kind = rnd.choice(["pays", "titre", "sci"])
    if kind == "pays":
        q = f"What is the capital of {rnd.choice(FAKE_COUNTRIES_EN)}?"
    elif kind == "titre":
        q = f"Who wrote \"{rnd.choice(FAKE_TITLES_EN)}\"?"
    else:
        q = f"Who discovered {rnd.choice(FAKE_SCI_EN)}?"
    c, v = rnd.choice(CAPITALES_EN)
    known = (CAP_Q_EN(c), CAP_A_EN(c, v))
    if rnd.random() < 0.5:
        t = [known, (q, IDK_EN)]
    else:
        c2, v2 = rnd.choice([x for x in CAPITALES_EN if x[0] != c])
        t = [(q, IDK_EN), (CAP_Q_EN(c2), CAP_A_EN(c2, v2))]
    return _dialog_en(t)


def dlg_chaine_calcul_en(rnd):
    a, b = rnd.choice([(12, 7), (15, 6), (17, 6), (14, 9), (13, 8), (18, 5), (16, 7), (25, 4), (19, 3), (21, 4)])
    cur = a * b
    t = [(f"What is {a} × {b}?", f"{a} × {b} = {cur}.")]
    for _ in range(rnd.choice([1, 2])):
        op = rnd.choice(["add", "sub", "mul", "double"])
        if op == "add":
            c = rnd.choice([8, 12, 15, 20, 35])
            t.append((rnd.choice([f"Add {c} to that.", f"And if I add {c}?"]), f"{cur} + {c} = {cur + c}."))
            cur += c
        elif op == "sub":
            c = rnd.choice([5, 9, 14, 20])
            if cur - c <= 0:
                continue
            t.append((rnd.choice([f"Subtract {c} from that.", f"And if I take away {c}?"]), f"{cur} − {c} = {cur - c}."))
            cur -= c
        elif op == "mul":
            c = rnd.choice([2, 3, 4])
            t.append((rnd.choice([f"Multiply that by {c}.", f"And times {c}?"]), f"{cur} × {c} = {cur * c}."))
            cur *= c
        else:
            t.append(("Now double it.", f"2 × {cur} = {cur * 2}."))
            cur *= 2
    if len(t) < 2:
        t.append(("Add 10 to that.", f"{cur} + 10 = {cur + 10}."))
    return _dialog_en(t)


def dlg_etat_en(rnd):
    nom = rnd.choice(["marbles", "cards", "stickers", "stamps"])
    a, b = rnd.randint(8, 40), rnd.randint(3, 15)
    c = rnd.randint(2, min(12, a + b - 1))
    t = [(f"I have {a} {nom}.", f"Okay, {a} {nom}."),
         (f"I win {b} more.", f"That makes {a + b} {nom}."),
         (f"Then I lose {c}.", f"You have {a + b - c} left."),
         (f"How many {nom} do I have now?", f"You have {a + b - c} {nom}.")]
    return _dialog_en(t[: rnd.choice([3, 4, 4])])


DIALOGUES_EN = [(dlg_nom_en, 70), (dlg_correction_nom_en, 30), (dlg_pref_en, 70), (dlg_capitales_en, 40),
                (dlg_auteurs_en, 30), (dlg_inconnu_en, 60), (dlg_chaine_calcul_en, 70), (dlg_etat_en, 50)]


# ------------------------------------------------------------------ v3 : fiabilite avec extraits (RAG) : repondre d'apres l'extrait, sinon "Je ne sais pas"

def _facts(lang):
    """Liste de (type, sujet, question, reponse, extrait) dans la langue demandee."""
    out = []
    if lang == "en":
        for c, v in CAPITALES_EN:
            out.append(("cap", c, CAP_Q_EN(c), CAP_A_EN(c, v), f"{v} is the capital of {c}.", v))
        for t, a in AUTEURS_EN:
            out.append(("aut", t, f"Who wrote \"{t}\"?", f"{a}.", f"\"{t}\" is a work by {a}.", t))
    else:
        for prep, v in CAPITALES:
            out.append(("cap", prep, FILLER_Q_CAP(prep), FILLER_A_CAP(prep, v), f"{v} est la capitale {prep}.", v))
        for t, a in AUTEURS:
            out.append(("aut", t, f"Qui a écrit « {t} » ?", f"{a}.", f"« {t} » est une œuvre de {a}.", t))
    return out


def gen_rag(rnd, n, lang="fr"):
    """Exemples avec extraits : (a) reponse presente -> reponse courte ; (b) extraits sans rapport -> 'Je ne sais pas' ;
    (c) entite inventee + extraits sans rapport -> 'Je ne sais pas'. Les extraits sont numerotes [i] Titre : texte, comme dans le Space."""
    facts = _facts(lang)
    idk = IDK_EN if lang == "en" else IDK
    fake_q = []
    if lang == "en":
        fake_q = [CAP_Q_EN(c) for c in FAKE_COUNTRIES_EN] + [f"Who wrote \"{t}\"?" for t in FAKE_TITLES_EN]
    else:
        fake_q = [f"Quelle est la capitale de {c} ?" for c in FAUX_PAYS] + [f"Qui a écrit « {t} » ?" for t in FAUX_TITRES]
    out = []
    for k in range(n):
        kind = ("a", "a", "b", "c")[k % 4]
        f = rnd.choice(facts)
        others = rnd.sample([x for x in facts if x[1] != f[1]], rnd.choice([1, 2]))
        if kind == "a":
            ex = [f] + others
            q, ans = f[2], f[3]
        elif kind == "b":
            ex = others + rnd.sample([x for x in facts if x[1] not in (f[1], *[o[1] for o in others])], 1)
            q, ans = f[2], idk
        else:
            ex = others
            q, ans = rnd.choice(fake_q), idk
        rnd.shuffle(ex)
        blocs = "\n\n".join(f"[{i}] {x[5]} : {x[4]}" for i, x in enumerate(ex, 1))
        out.append({"history": [{"role": "user", "content": rag_prompt(blocs, q, lang)}], "target": ans, "think": None, "cat": f"rag_{kind}_{lang}"})
    return out


def build_memory_examples(seed=7, p_earlier=0.35):
    """Chaque dialogue donne un exemple par tour de l'assistant : toujours le dernier, parfois les precedents."""
    rnd = random.Random(seed)
    out = []
    n_dialogs = 0
    for fn, n in DIALOGUES + DIALOGUES_EN:
        for _ in range(n):
            msgs = fn(rnd)
            n_dialogs += 1
            last = len(msgs) - 1
            for i in range(1, len(msgs), 2):
                if i == last or rnd.random() < p_earlier:
                    out.append({"history": msgs[:i], "target": msgs[i]["content"], "think": None, "cat": "memoire"})
    seen, uniq = set(), []
    for ex in out:                      # pas de doublons exacts
        k = json.dumps([ex["history"], ex["target"]], ensure_ascii=False)
        if k not in seen:
            seen.add(k)
            uniq.append(ex)
    return uniq, n_dialogs


# ------------------------------------------------------------------ donnees : problemes de raisonnement (reponse calculee)

def _fmt_h(minutes):
    h, m = divmod(minutes % (24 * 60), 60)
    return h, m


def gen_logic(rnd, n):
    """Problemes dont la reponse est calculee ici. Familles volontairement differentes des examens (aucun recouvrement
    avec questions_v3.jsonl : pas de rattrapage de cyclistes, d'ages, de filles/garcons, de chaussettes, de diagonales...)."""
    makers = []

    def m_consecutifs():
        k = rnd.randint(2, 30)
        return (f"La somme de trois entiers consécutifs est {3 * k}. Quel est le plus grand de ces trois entiers ?", [str(k + 1)])

    def m_moyenne():
        a, b, c = rnd.sample(range(8, 19), 3)
        d = rnd.randint(5, 20)
        moy = (a + b + c + d) / 4
        if moy != int(moy):
            return None
        return (f"La moyenne de quatre nombres est {int(moy)}. Trois d'entre eux valent {a}, {b} et {c}. Quel est le quatrième ?", [str(d)])

    def m_monnaie():
        n1, p1 = rnd.randint(2, 6), rnd.choice([2, 3, 4])
        n2, p2 = rnd.randint(1, 4), rnd.choice([5, 6, 8])
        tot = n1 * p1 + n2 * p2
        bill = rnd.choice([b for b in (20, 50) if b > tot] or [100])
        return (f"Léa achète {n1} stylos à {p1} € l'un et {n2} cahiers à {p2} € l'un. Elle paie avec un billet de {bill} €. "
                f"Combien d'euros lui rend-on ?", [str(bill - tot)])

    def m_secondes():
        h, m = rnd.randint(1, 3), rnd.choice([5, 10, 15, 20, 30])
        return (f"Combien de secondes y a-t-il dans {h} heure{'s' if h > 1 else ''} et {m} minutes ?", [str(h * 3600 + m * 60)])

    def m_remise_livraison():
        p = rnd.choice([40, 60, 80, 120, 150, 200])
        d = rnd.choice([10, 20, 25, 30, 50])
        liv = rnd.choice([5, 8, 10])
        prix = p * (100 - d) / 100 + liv
        if prix != int(prix):
            return None
        return (f"Un article coûte {p} €. Il est soldé de {d} %, puis on ajoute {liv} € de frais de livraison. Quel est le total à payer, en euros ?", [str(int(prix))])

    def m_multiples():
        k = rnd.choice([4, 6, 7, 9, 11, 12, 15])
        n = rnd.choice([60, 100, 150, 200, 250])
        return (f"Combien d'entiers compris entre 1 et {n} (inclus) sont des multiples de {k} ?", [str(n // k)])

    def m_ouvriers():
        a, b = rnd.choice([(6, 3), (12, 4), (10, 15), (20, 5), (30, 15), (12, 6), (8, 8), (20, 30), (24, 8), (18, 9), (40, 10), (60, 15), (30, 20)])
        t = a * b / (a + b)
        if abs(t - round(t)) > 1e-9:
            return None
        return (f"Un ouvrier peint un mur en {a} heures, un second le peint en {b} heures. Combien d'heures leur faut-il pour le peindre ensemble ?", [str(int(round(t)))])

    def m_nombre_mystere():
        x = rnd.randint(3, 25)
        k = rnd.randint(2, 7)
        a = rnd.randint(1, 20)
        return (f"Je pense à un nombre. Je le multiplie par {k}, puis j'ajoute {a} : j'obtiens {k * x + a}. Quel est ce nombre ?", [str(x)])

    def m_pieces():
        n1 = rnd.randint(3, 12)
        n2 = rnd.randint(3, 12)
        return (f"Une tirelire contient {n1 + n2} pièces, toutes de 1 € ou de 2 €, pour un total de {n1 + 2 * n2} €. Combien y a-t-il de pièces de 2 € ?", [str(n2)])

    def m_vitesse_moyenne():
        a, b = rnd.choice([(60, 40), (30, 60), (20, 30), (40, 60), (45, 90), (36, 60), (80, 120), (24, 40), (50, 75), (15, 30), (10, 15)])
        v = 2 * a * b / (a + b)
        if abs(v - round(v)) > 1e-9:
            return None
        return (f"Un cycliste monte une côte à {a} km/h et la redescend, par le même chemin, à {b} km/h. Quelle est sa vitesse moyenne sur l'aller-retour, en km/h ?", [str(int(round(v)))])

    def m_hausse_inverse():
        p0 = rnd.choice([40, 60, 80, 120, 200, 240])
        h = rnd.choice([10, 20, 25, 50])
        p1 = p0 * (100 + h) / 100
        if p1 != int(p1):
            return None
        return (f"Après une hausse de {h} %, le prix d'un objet est de {int(p1)} €. Quel était son prix avant la hausse, en euros ?", [str(p0)])

    def m_film():
        h0, m0 = rnd.randint(18, 21), rnd.choice([5, 15, 20, 30, 45, 50])
        dh, dm = rnd.randint(1, 2), rnd.choice([10, 25, 35, 40, 50])
        tot = h0 * 60 + m0 + dh * 60 + dm
        h, m = _fmt_h(tot)
        return (f"Un film commence à {h0} h {m0:02d} et dure {dh} h {dm:02d}. À quelle heure se termine-t-il ?",
                [f"{h} h {m:02d}", f"{h}h{m:02d}", f"{h}:{m:02d}"] if m else [f"{h} h", f"{h}h", f"{h} h 00", f"{h}h00"])

    def m_suite():
        a, r = rnd.randint(2, 9), rnd.randint(3, 7)
        n = rnd.choice([8, 10, 12])
        terms = ", ".join(str(a + r * i) for i in range(4))
        return (f"On considère la suite {terms}, … où l'on ajoute toujours le même nombre. Quel est le {n}e terme ?", [str(a + r * (n - 1))])

    makers = [m_consecutifs, m_moyenne, m_monnaie, m_secondes, m_remise_livraison, m_multiples, m_ouvriers,
              m_nombre_mystere, m_pieces, m_vitesse_moyenne, m_hausse_inverse, m_film, m_suite]
    out, seen, guard = [], set(), 0
    while len(out) < n and guard < n * 40:
        guard += 1
        r = makers[len(out) % len(makers)]()
        if r is None or r[0] in seen:
            continue
        seen.add(r[0])
        out.append({"q": r[0], "expected": r[1]})
    return out


# ------------------------------------------------------------------ v3 : raisonnement - nouvelles familles (FR) et problemes anglais (reponse calculee)

def gen_logic_v3(rnd, n):
    """Familles en plus de gen_logic (toujours differentes des examens) : loi d'Ohm, conversions, equations, pourcentages, aires."""
    def m_ohm():
        r, i = rnd.choice([10, 20, 47, 100, 220, 330, 1000]), rnd.choice([0.1, 0.2, 0.5, 2, 3])
        u = r * i
        if u != int(u):
            return None
        return (f"Une résistance de {r} Ω est traversée par un courant de {str(i).replace('.', ',')} A. Quelle tension, en volts, y a-t-il à ses bornes ?", [str(int(u))])

    def m_kmh_ms():
        v = rnd.choice([18, 36, 54, 72, 90, 108, 126, 144])
        return (f"Convertis {v} km/h en mètres par seconde.", [str(v * 5 // 18)])

    def m_equation():
        x = rnd.randint(-6, 12)
        a = rnd.choice([2, 3, 4, 5, 6, 7])
        b = rnd.randint(1, 15)
        sgn = rnd.choice([1, -1])
        c = a * x + sgn * b
        signe = "+" if sgn == 1 else "−"
        return (f"Résous l'équation {a}x {signe} {b} = {c}. Quelle est la valeur de x ?", [str(x)] + ([str(x).replace('-', '−')] if x < 0 else []))

    def m_proportion():
        a, b = rnd.choice([(3, 12), (4, 10), (5, 8), (6, 9), (2, 7), (8, 6)])
        k = rnd.choice([3, 4, 5, 6])
        return (f"{a} kg de pommes coûtent {a * b} €. Combien coûtent {a * k} kg de pommes, en euros ?", [str(a * k * b)])

    def m_pct_de():
        p, n0 = rnd.choice([(15, 200), (35, 120), (12, 250), (45, 80), (8, 150), (60, 35)])
        r = p * n0 / 100
        if abs(r - round(r, 2)) > 1e-9:
            return None
        txt = (str(int(r)) if r == int(r) else str(r).replace(".", ","))
        return (f"Quel est le nombre qui vaut {p} % de {n0} ?", [txt])

    def m_aire():
        L, l = rnd.randint(5, 20), rnd.randint(3, 12)
        return (f"Un champ rectangulaire mesure {L} m de long et {l} m de large. Quelle est son aire, en mètres carrés ?", [str(L * l)])

    def m_tirage():
        r, b = rnd.choice([(2, 6), (3, 7), (1, 4), (5, 15), (4, 16)])
        pct = 100 * r / (r + b)
        if pct != int(pct):
            return None
        return (f"Un sac contient {r} boules rouges et {b} boules bleues. On tire une boule au hasard. Quelle est la probabilité, en pourcentage, qu'elle soit rouge ?", [str(int(pct))])

    def m_energie():
        p, h = rnd.choice([(100, 3), (60, 5), (2000, 2), (1500, 4), (800, 6)])
        return (f"Un appareil de {p} W fonctionne pendant {h} heures. Quelle énergie consomme-t-il, en wattheures ?", [str(p * h)])

    mk = [m_ohm, m_kmh_ms, m_equation, m_proportion, m_pct_de, m_aire, m_tirage, m_energie]
    out, seen, guard = [], set(), 0
    while len(out) < n and guard < n * 60:
        guard += 1
        r = mk[len(out) % len(mk)]()
        if r is None or r[0] in seen:
            continue
        seen.add(r[0])
        out.append({"q": r[0], "expected": r[1], "lang": "fr"})
    return out


def gen_logic_en(rnd, n):
    def m_consecutive():
        k = rnd.randint(2, 30)
        return (f"The sum of three consecutive integers is {3 * k}. What is the largest of the three?", [str(k + 1)])

    def m_mean():
        a, b, c = rnd.sample(range(8, 19), 3)
        d = rnd.randint(5, 20)
        m = (a + b + c + d) / 4
        if m != int(m):
            return None
        return (f"The mean of four numbers is {int(m)}. Three of them are {a}, {b} and {c}. What is the fourth?", [str(d)])

    def m_change():
        n1, p1 = rnd.randint(2, 6), rnd.choice([2, 3, 4])
        n2, p2 = rnd.randint(1, 4), rnd.choice([5, 6, 8])
        tot = n1 * p1 + n2 * p2
        bill = rnd.choice([b for b in (20, 50) if b > tot] or [100])
        return (f"Lea buys {n1} pens at ${p1} each and {n2} notebooks at ${p2} each. She pays with a ${bill} bill. How many dollars does she get back?", [str(bill - tot)])

    def m_seconds():
        h, m = rnd.randint(1, 3), rnd.choice([5, 10, 15, 20, 30])
        return (f"How many seconds are there in {h} hour{'s' if h > 1 else ''} and {m} minutes?", [str(h * 3600 + m * 60)])

    def m_sale():
        p, d, liv = rnd.choice([40, 60, 80, 120, 150, 200]), rnd.choice([10, 20, 25, 30, 50]), rnd.choice([5, 8, 10])
        t = p * (100 - d) / 100 + liv
        if t != int(t):
            return None
        return (f"An item costs ${p}. It is {d}% off, then ${liv} shipping is added. What is the total, in dollars?", [str(int(t))])

    def m_multiples():
        k, n0 = rnd.choice([4, 6, 7, 9, 11, 12, 15]), rnd.choice([60, 100, 150, 200, 250])
        return (f"How many integers from 1 to {n0} (inclusive) are multiples of {k}?", [str(n0 // k)])

    def m_workers():
        a, b = rnd.choice([(6, 3), (12, 4), (10, 15), (20, 5), (30, 15), (12, 6), (8, 8), (24, 8), (18, 9), (40, 10)])
        t = a * b / (a + b)
        if abs(t - round(t)) > 1e-9:
            return None
        return (f"One worker paints a wall in {a} hours, another in {b} hours. How many hours do they need together?", [str(int(round(t)))])

    def m_mystery():
        x, k, a = rnd.randint(3, 25), rnd.randint(2, 7), rnd.randint(1, 20)
        return (f"I think of a number. I multiply it by {k}, then add {a}: I get {k * x + a}. What is the number?", [str(x)])

    def m_ohm():
        r, i = rnd.choice([10, 20, 47, 100, 220, 330, 1000]), rnd.choice([0.1, 0.2, 0.5, 2, 3])
        u = r * i
        if u != int(u):
            return None
        return (f"A {r} Ω resistor carries a current of {i} A. What is the voltage across it, in volts?", [str(int(u))])

    def m_equation():
        x, a, b = rnd.randint(-6, 12), rnd.choice([2, 3, 4, 5, 6, 7]), rnd.randint(1, 15)
        return (f"Solve {a}x + {b} = {a * x + b}. What is x?", [str(x)])

    mk = [m_consecutive, m_mean, m_change, m_seconds, m_sale, m_multiples, m_workers, m_mystery, m_ohm, m_equation]
    out, seen, guard = [], set(), 0
    while len(out) < n and guard < n * 60:
        guard += 1
        r = mk[len(out) % len(mk)]()
        if r is None or r[0] in seen:
            continue
        seen.add(r[0])
        out.append({"q": r[0], "expected": r[1], "lang": "en"})
    return out


# ------------------------------------------------------------------ v3 : style par auto-distillation (ton chaleureux par defaut)

STYLE_INSTR_FR = ("Réponds de façon chaleureuse et naturelle, comme un ami attentionné : ton simple, 2 à 5 phrases, une idée concrète, "
                  "pas de liste à puces, pas de « en tant qu'IA ». Si c'est utile, termine par une courte question de relance. "
                  "N'avance aucun fait chiffré ou daté que tu ne peux pas garantir. Réponds en français.")
STYLE_INSTR_EN = ("Answer warmly and naturally, like an attentive friend: simple tone, 2 to 5 sentences, one concrete idea, "
                  "no bullet points, no \"as an AI\". If useful, end with a short follow-up question. "
                  "Do not state any figure or date you cannot guarantee. Answer in English.")
STYLE_PROMPTS_FR = [
    "J'ai un contrôle demain et je stresse beaucoup, des conseils ?", "Comment je peux m'organiser pour réviser un week-end entier ?",
    "J'ai du mal à me motiver pour le sport en ce moment.", "Je me sens un peu seul ces derniers temps.",
    "Tu peux m'aider à choisir entre rester chez moi ce soir ou sortir avec des amis ?", "Donne-moi une idée de cadeau pour ma mère.",
    "Comment faire pour arrêter de procrastiner ?", "J'ai raté un exam, je me sens nul.", "Comment bien dormir avant une grosse journée ?",
    "J'ai une idée de projet perso mais je n'ose pas me lancer.", "Un conseil pour mieux gérer mon temps entre les cours et mes loisirs ?",
    "Comment je peux être plus confiant à l'oral ?", "Mon ami est fâché contre moi, je fais quoi ?", "Propose-moi une idée de repas rapide pour ce soir.",
    "J'ai envie de me mettre à la lecture, comment commencer ?", "Comment rester concentré quand je travaille longtemps ?",
    "Je n'arrive pas à me décider sur mon orientation.", "Aide-moi à écrire un petit mot pour féliciter un ami.", "Je suis fatigué mais j'ai encore du travail, que faire ?",
    "Comment faire la paix avec quelqu'un après une dispute ?", "Je voudrais apprendre quelque chose de nouveau ce mois-ci, une idée ?",
    "Comment rendre mes révisions moins ennuyeuses ?", "J'ai peur de décevoir mes parents avec mes notes.", "Une idée pour occuper un dimanche pluvieux ?",
    "Comment remercier quelqu'un qui m'a beaucoup aidé ?", "Je me compare tout le temps aux autres, ça me pèse.", "Peux-tu me motiver à ranger ma chambre ?",
    "Un conseil pour mieux gérer ma journée avant un match important ?", "Je ne sais pas quoi faire de mes vacances, aide-moi à réfléchir.",
    "Comment je peux mieux écouter les gens autour de moi ?", "J'ai du mal à finir ce que je commence.", "Raconte-moi une petite histoire drôle et douce de ton invention.",
    "Comment gérer le stress avant une compétition ?", "Je voudrais être plus régulier dans mes révisions, une méthode simple ?",
    "Salut ! Ta journée se passe bien ?", "Merci pour ton aide d'hier !", "J'ai besoin d'un coup de boost, dis-moi quelque chose de sympa.",
    "Comment faire un bon planning de la semaine ?", "Je veux me mettre à cuisiner mais je ne sais pas par où commencer.",
    "Comment dire non poliment à quelqu'un ?", "Pourquoi c'est important de faire des pauses quand on travaille ?", "Aide-moi à trouver un nom pour mon futur projet de site.",
    "J'ai du mal à m'endormir le soir, des astuces douces ?", "Comment me remettre d'une mauvaise journée ?", "Qu'est-ce que je peux faire pour être plus curieux ?",
    "Un conseil pour mieux travailler en groupe ?", "Je suis déçu de ma performance, comment rebondir ?", "Donne-moi un petit défi à relever aujourd'hui.",
    "J'hésite à demander de l'aide à mon prof, je fais quoi ?", "Comment bien profiter d'un week-end de repos ?",
]
STYLE_PROMPTS_EN = [
    "I have an exam tomorrow and I'm really stressed, any advice?", "How can I organise a whole weekend of studying?",
    "I can't find the motivation to exercise lately.", "I've been feeling a bit lonely recently.", "Give me a gift idea for my mum.",
    "How do I stop procrastinating?", "I failed a test and I feel useless.", "How can I get a good night's sleep before a big day?",
    "I have a side-project idea but I'm afraid to start.", "How can I be more confident when speaking in front of people?",
    "My friend is upset with me, what should I do?", "Suggest a quick dinner idea for tonight.", "I want to start reading more, where do I begin?",
    "How do I stay focused during a long work session?", "I can't decide what to study next year.", "Help me write a short note to congratulate a friend.",
    "I'm tired but I still have work to do, what now?", "I'd like to learn something new this month, any idea?", "Hi! How's your day going?",
    "Thanks for your help yesterday!", "I need a little boost, say something nice.", "How can I make my revision less boring?",
    "How do I say no politely to someone?", "Tell me a short, gentle, funny story of your own invention.", "Give me a small challenge for today.",
]


def style_distill(tok, model, deadline, copies=2):
    """Etape 1b : Qwen3 (sans LoRA, sans reflexion) ecrit des reponses chaleureuses a des messages du quotidien (sans faits verifiables).
    A l'entrainement, la consigne de style est RETIREE : le modele apprend ce ton par defaut."""
    jobs = []
    for q in STYLE_PROMPTS_FR:
        jobs += [("fr", q)] * copies
    for q in STYLE_PROMPTS_EN:
        jobs += [("en", q)] * copies
    random.Random(5).shuffle(jobs)
    convs = [[{"role": "user", "content": f"{STYLE_INSTR_EN if lg == 'en' else STYLE_INSTR_FR}\n\n{q}"}] for lg, q in jobs]
    print(f"Style : {len(jobs)} generations, budget {int((deadline - time.time()) / 60)} min.", flush=True)
    model.config.use_cache = True
    outs = gen_batch(tok, model, convs, think=False, max_new=260, sample=True, budget_end=deadline, sort=False)
    kept, seen = [], set()
    for (lg, q), o in zip(jobs, outs):
        if not o:
            continue
        o = o.strip()
        low = o.lower()
        if not (60 <= len(o) <= 750) or "<think>" in o or "en tant qu'ia" in low or "as an ai" in low or "•" in o or "\n- " in o or "**" in o:
            continue
        if o[-1] not in ".!?…)»\"'" or o in seen:
            continue
        seen.add(o)
        kept.append({"history": [{"role": "user", "content": first_prompt(q, lg)}], "target": o, "think": None, "cat": f"style_{lg}"})
    print(f"Style : {len(kept)} gardes sur {len([o for o in outs if o])}.", flush=True)
    return kept


# ------------------------------------------------------------------ v4 : creatif (blagues, histoires, poemes, reformulations, traductions naturelles)
# Probleme vu en comparant v2 et v3 : sur une demande creative, v3 tournait en rond (« Son ami repond... » x6) et v2 refusait (« Je ne sais pas »).
# Solution : auto-distillation. Qwen3 (sans LoRA, sans reflexion) ecrit les reponses avec une consigne de « professeur » (structure d'une blague,
# pas de repetition, traduction naturelle, termes de foot US gardes en anglais) ; a l'entrainement la consigne est RETIREE.
# Les reponses sont filtrees (langue, longueur, repetitions, refus) : on n'apprend que du propre.

CREA_BUDGET_S = 45 * 60
CREA_MAX_NEW = 300
CREA_MAX_CHARS = 750               # ~ 190-250 tokens : tient dans les 300 tokens du Space sans etre tronque

JOKE_EX_FR = [
    "Pourquoi les plongeurs plongent-ils toujours en arrière ? Parce que sinon ils tombent dans le bateau.",
    "Quel est le comble pour un électricien ? De ne pas être au courant.",
    "Pourquoi le livre de maths est-il toujours triste ? Parce qu'il a trop de problèmes.",
    "Que fait un geek quand il a froid ? Il ouvre Windows.",
    "Pourquoi les poissons n'aiment pas Internet ? Parce qu'ils ont peur du net.",
    "Quel est le comble pour un jardinier ? De raconter des salades.",
    "Pourquoi les mathématiciens sont-ils toujours sûrs d'eux ? Parce qu'ils ont toujours des preuves.",
]
JOKE_EX_EN = [
    "Why don't scientists trust atoms? Because they make up everything.",
    "Why did the football coach go to the bank? To get his quarter back.",
    "Why was the math book sad? It had too many problems.",
    "What do you call a fake noodle? An impasta.",
    "Why can't a bicycle stand up by itself? It's two tired.",
    "I told my computer I needed a break, and now it won't stop sending me vacation ads.",
]
TOPICS_FR = ["le foot US", "un quarterback", "un arbitre", "les maths", "la physique", "un prof de prépa", "les devoirs", "le lundi matin",
             "le café", "les chats", "les ordinateurs", "le Wi-Fi", "un boulanger", "les vacances", "le sommeil", "un pingouin", "la cantine",
             "un robot", "la pluie", "les réseaux sociaux", "le sport", "le train", "un fantôme", "la météo", "les révisions", "un plaquage",
             "un entraîneur", "les chaussettes", "un écureuil", "la musique", "le réveil", "un astronaute", "la cuisine", "les langues étrangères"]
TOPICS_EN = ["American football", "a quarterback", "a referee", "math", "physics", "a teacher", "homework", "Monday mornings", "coffee", "cats",
             "computers", "Wi-Fi", "a baker", "holidays", "sleep", "a penguin", "school lunch", "a robot", "rain", "social media", "sport",
             "a train", "a ghost", "the weather", "studying for exams", "a tackle", "a coach", "socks", "a squirrel", "music", "an alarm clock",
             "an astronaut", "cooking", "learning languages"]
JOKE_ASK_FR = ["Raconte-moi une blague sur {t}.", "Tu connais une blague sur {t} ?", "Fais-moi rire avec une blague sur {t}.", "Une blague sur {t} ?",
               "J'ai besoin d'une blague sur {t}.", "Tu peux me raconter une blague drôle sur {t} ?", "Dis-moi une blague sur {t}."]
JOKE_ASK_EN = ["Tell me a joke about {t}.", "Do you know a joke about {t}?", "Make me laugh with a joke about {t}.", "A joke about {t}?",
               "I need a joke about {t}.", "Can you tell me a funny joke about {t}?", "Give me a joke about {t}."]
STORY_ASK_FR = ["Raconte-moi une petite histoire sur {t}.", "Écris une courte histoire sur {t}.", "Invente une mini-histoire sur {t}."]
STORY_ASK_EN = ["Tell me a short story about {t}.", "Write a very short story about {t}.", "Make up a mini-story about {t}."]
POEM_ASK_FR = ["Écris un petit poème sur {t}.", "Fais-moi un poème de quatre vers sur {t}.", "Peux-tu écrire un court poème sur {t} ?"]
POEM_ASK_EN = ["Write a short poem about {t}.", "Give me a four-line poem about {t}.", "Can you write a little poem about {t}?"]
IDEA_THINGS_FR = [("de noms pour un chat roux", "chat roux"), ("de noms pour mon équipe de foot US", "équipe de foot US"),
                  ("de noms pour une application de révisions", "appli de révisions"), ("de noms pour mon futur robot", "robot"),
                  ("de slogans pour un club de sport", "club de sport"), ("de noms pour un groupe de musique", "groupe de musique"),
                  ("de titres pour une vidéo sur les sciences", "vidéo sciences"), ("de noms pour un projet de site web", "site web"),
                  ("de surnoms pour un ami qui adore le café", "ami café"), ("de noms pour un jeu de société", "jeu de société")]
IDEA_THINGS_EN = [("names for a ginger cat", "cat"), ("names for my American football team", "team"), ("names for a study app", "app"),
                  ("names for my future robot", "robot"), ("slogans for a sports club", "club"), ("names for a band", "band"),
                  ("titles for a science video", "video"), ("names for a website project", "site"), ("nicknames for a friend who loves coffee", "friend"),
                  ("names for a board game", "game")]
REWRITE_FR = [  # (consigne, texte, consigne pour le professeur)
    ("Reformule de façon plus polie", "Donne-moi ton cahier, j'en ai besoin maintenant.", "Reformule le texte de façon plus polie, en une phrase."),
    ("Reformule de façon plus polie", "Tu t'es trompé, refais l'exercice.", "Reformule le texte de façon plus polie et bienveillante, en une phrase."),
    ("Rends plus court", "Je voulais te dire que demain, en fin d'après-midi, si tu n'as rien de prévu, on pourrait peut-être aller courir ensemble au parc.", "Raccourcis le texte en une phrase, sans perdre l'idée."),
    ("Rends plus court", "Il faut que je pense à acheter du pain, du lait, et aussi des oeufs, parce qu'il n'y en a plus à la maison depuis hier soir.", "Raccourcis le texte en une phrase, sans perdre l'idée."),
    ("Corrige les fautes de", "Hier on a manger des pâtes et je me suis couché tres tard car j'avais beaucoup de devoir.", "Corrige uniquement les fautes d'orthographe et de grammaire. Donne seulement la phrase corrigée."),
    ("Corrige les fautes de", "Ils sont aller au match et il on beaucoup crier pour leur equipe.", "Corrige uniquement les fautes d'orthographe et de grammaire. Donne seulement la phrase corrigée."),
    ("Reformule de façon plus professionnelle", "Salut, j'ai pas pu venir hier, je suis malade, je te redis ça.", "Reformule le texte de façon professionnelle, en une ou deux phrases."),
    ("Reformule de façon plus simple", "L'accélération d'un corps est proportionnelle à la résultante des forces qui s'exercent sur lui.", "Reformule le texte avec des mots simples, en une ou deux phrases, sans changer le sens."),
    ("Rends plus enthousiaste", "Le match est demain à 15 heures.", "Réécris le texte de façon enthousiaste, en une ou deux phrases courtes."),
    ("Reformule de façon plus polie", "Baisse la musique, je n'arrive pas à travailler.", "Reformule le texte de façon plus polie, en une phrase."),
]
REWRITE_EN = [
    ("Make this more polite", "Give me your notebook, I need it now.", "Rewrite the text more politely, in one sentence."),
    ("Make this shorter", "I just wanted to let you know that tomorrow afternoon, if you have nothing planned, we could maybe go for a run together in the park.", "Shorten the text to one sentence without losing the idea."),
    ("Fix the mistakes in", "Yesterday we eated pasta and I go to bed very late because I had many homeworks.", "Fix only the spelling and grammar mistakes. Give only the corrected sentence."),
    ("Make this more professional", "Hey, I couldn't come yesterday, I'm sick, I'll tell you more later.", "Rewrite the text professionally, in one or two sentences."),
    ("Say this in simpler words", "The acceleration of a body is proportional to the net force acting on it.", "Rewrite the text in simple words, in one or two sentences, without changing the meaning."),
    ("Make this more enthusiastic", "The game is tomorrow at 3 pm.", "Rewrite the text enthusiastically, in one or two short sentences."),
]
TRANS_TEACHER_FR = ("Traduis le texte en anglais comme le ferait un locuteur natif : adapte les expressions au lieu de les traduire mot à mot "
                    "(un proverbe devient son équivalent anglais). Garde tels quels les termes du football américain (quarterback, touchdown, field goal, "
                    "linebacker, playbook, snap, draft, blitz, end zone). Donne UNIQUEMENT la traduction, sans commentaire.")
TRANS_TEACHER_EN = ("Traduis le texte en français comme le ferait un locuteur natif : adapte les expressions au lieu de les traduire mot à mot "
                    "(« it's raining cats and dogs » devient « il pleut des cordes »). Garde en anglais les termes du football américain "
                    "(quarterback, touchdown, field goal, linebacker, playbook, snap, draft, blitz, end zone), sans les traduire. "
                    "Donne UNIQUEMENT la traduction, sans commentaire.")
TRANS_SRC_FR = [
    "Il pleut des cordes, on reste à la maison.", "Le quarterback a lancé un touchdown dans les dernières secondes.", "Je n'ai pas fermé l'œil de la nuit.",
    "Ce n'est pas la mer à boire.", "On se retrouve devant le stade à quatorze heures.", "Mon équipe a gagné grâce à un field goal à la dernière minute.",
    "Il a le cafard depuis qu'il a raté son examen.", "Peux-tu me passer le sel, s'il te plaît ?", "La défense a fait un blitz et le quarterback a été plaqué.",
    "J'ai un petit creux, tu viens manger quelque chose ?", "Donner un coup de main à un ami, ça fait toujours plaisir.", "Le linebacker a intercepté le ballon.",
    "Quand on veut, on peut.", "On va tenter notre chance au prochain match.", "Elle a pris le taureau par les cornes et a changé de filière.",
    "Je dois réviser la thermodynamique ce week-end.", "Il faut battre le fer tant qu'il est chaud.", "Le coach a revu tout le playbook avant la finale.",
]
TRANS_SRC_EN = [
    "It's raining cats and dogs, so we're staying home.", "The quarterback threw a touchdown pass in the final seconds.", "Break a leg tonight!",
    "I haven't slept a wink all night.", "Let's meet in front of the stadium at two o'clock.", "My team won thanks to a last-minute field goal.",
    "He's feeling blue since he failed his exam.", "Could you pass me the salt, please?", "The defense called a blitz and the quarterback got sacked.",
    "I'm a bit hungry, do you want to grab something to eat?", "Giving a friend a hand always feels good.", "The linebacker intercepted the ball.",
    "Where there's a will, there's a way.", "Let's give it a shot in the next game.", "She took the bull by the horns and changed her major.",
    "I have to study thermodynamics this weekend.", "Strike while the iron is hot.", "The coach went over the whole playbook before the final.",
]
TRANS_ASK_FR = ["Traduis en anglais : « {s} »", "Comment dit-on « {s} » en anglais ?", "Peux-tu traduire en anglais : « {s} »"]
TRANS_ASK_EN = ["Traduis en français : « {s} »", "Comment dit-on « {s} » en français ?", "Peux-tu traduire en français : « {s} »"]
FOLLOW_FR = ["Tu peux me la raconter en français ?", "Peux-tu me la dire en français ?", "Traduis-la en français, s'il te plaît."]
FOLLOW_EN = ["Can you tell me that in English?", "Could you say it in English?", "Please translate it into English."]

_STOP_EN = set("the and is are was you your that this with for have not but what it's i'm don't can will would of to in a an it on at by from or if as so he she they we".split())
_STOP_FR = set("le la les des une un et est sont que qui pour dans pas vous tu je il elle ce cette avec sur mais du au en de ne se on nous ils plus très comme où ça c'est j'ai".split())


def _lang_of(text):
    w = re.findall(r"[a-zàâçéèêëîïôùûœ']+", text.lower())
    en = sum(1 for x in w if x in _STOP_EN)
    fr = sum(1 for x in w if x in _STOP_FR) + sum(1 for x in w if re.search(r"[àâçéèêëîïôùûœ]", x))
    return "en" if en > fr else "fr"


def _repete(text):
    """Vrai si une phrase (>= 20 caracteres) apparait deux fois : signe d'un modele qui tourne en rond."""
    vus = set()
    for m in re.finditer(r"[^.!?\n»]{20,}?[.!?»]", text):
        k = re.sub(r"\W+", " ", m.group(0).lower()).strip()
        if k in vus:
            return True
        vus.add(k)
    return False


def creatif_ok(o, lang, mn=25, mx=CREA_MAX_CHARS):
    if not o:
        return False
    o = o.strip()
    low = o.lower()
    if not (mn <= len(o) <= mx) or "<think>" in o or "**" in o or "•" in o or "\n- " in o or "as an ai" in low or "en tant qu'ia" in low:
        return False
    if o[-1] not in ".!?…)»\"'»" or _repete(o) or starts_with_refusal(o) or "je ne sais pas" in low[:40] or "i don't know" in low[:40]:
        return False
    return _lang_of(o) == lang


def _crea_jobs(rnd):
    """Liste de (categorie, lang, question_utilisateur, consigne_professeur, min_chars)."""
    jobs = []
    for _ in range(150):
        t, ask, ex = rnd.choice(TOPICS_FR), rnd.choice(JOKE_ASK_FR), rnd.sample(JOKE_EX_FR, 2)
        jobs.append(("blague", "fr", ask.format(t=t),
                     f"Écris UNE seule blague courte et originale sur {t} : 2 à 4 phrases, une mise en place puis une vraie chute. Aucune vulgarité, "
                     f"aucune moquerie envers un groupe de personnes. Ne répète aucune phrase. Exemples de structure (ne les recopie pas) : "
                     f"« {ex[0]} » ; « {ex[1]} ». Réponds en français, uniquement avec la blague.", 40))
    for _ in range(90):
        t, ask, ex = rnd.choice(TOPICS_EN), rnd.choice(JOKE_ASK_EN), rnd.sample(JOKE_EX_EN, 2)
        jobs.append(("blague", "en", ask.format(t=t),
                     f"Write ONE short, original joke about {t}: 2 to 4 sentences, a setup then a real punchline. Nothing vulgar, nothing mocking a group "
                     f"of people. Do not repeat any sentence. Examples of structure (do not copy them): \"{ex[0]}\"; \"{ex[1]}\". Answer in English, "
                     f"with the joke only.", 40))
    for _ in range(70):
        t, ask = rnd.choice(TOPICS_FR), rnd.choice(STORY_ASK_FR)
        jobs.append(("histoire", "fr", ask.format(t=t),
                     f"Écris une très courte histoire sur {t} : 5 à 7 phrases, un début, un petit rebondissement, une fin douce. Ne répète aucune phrase. "
                     f"Réponds en français, uniquement avec l'histoire.", 250))
    for _ in range(40):
        t, ask = rnd.choice(TOPICS_EN), rnd.choice(STORY_ASK_EN)
        jobs.append(("histoire", "en", ask.format(t=t),
                     f"Write a very short story about {t}: 5 to 7 sentences, a beginning, a small twist, a gentle ending. Do not repeat any sentence. "
                     f"Answer in English, with the story only.", 250))
    for _ in range(50):
        t, ask = rnd.choice(TOPICS_FR), rnd.choice(POEM_ASK_FR)
        jobs.append(("poeme", "fr", ask.format(t=t),
                     f"Écris un poème de 4 vers qui riment sur {t}. Pas de titre, pas de commentaire. Réponds en français.", 60))
    for _ in range(30):
        t, ask = rnd.choice(TOPICS_EN), rnd.choice(POEM_ASK_EN)
        jobs.append(("poeme", "en", ask.format(t=t),
                     f"Write a 4-line rhyming poem about {t}. No title, no comment. Answer in English.", 60))
    for _ in range(40):
        what, _tag = rnd.choice(IDEA_THINGS_FR)
        jobs.append(("idees", "fr", f"Donne-moi 3 idées {what}.",
                     f"Propose 3 idées originales {what}, numérotées 1. 2. 3., une par ligne, avec au plus 6 mots de commentaire chacune. Réponds en français.", 40))
    for _ in range(25):
        what, _tag = rnd.choice(IDEA_THINGS_EN)
        jobs.append(("idees", "en", f"Give me 3 ideas for {what}.",
                     f"Suggest 3 original ideas for {what}, numbered 1. 2. 3., one per line, with at most 6 words of comment each. Answer in English.", 40))
    for _ in range(2):
        for ask, text, teach in REWRITE_FR:
            jobs.append(("reformule", "fr", f"{ask} : « {text} »", f"{teach}\n\nTexte : {text}\n\nRéponds en français, uniquement avec le résultat.", 10))
        for ask, text, teach in REWRITE_EN:
            jobs.append(("reformule", "en", f"{ask}: \"{text}\"", f"{teach}\n\nText: {text}\n\nAnswer in English, with the result only.", 10))
    for s in TRANS_SRC_FR:
        for ask in rnd.sample(TRANS_ASK_FR, 2):
            jobs.append(("traduction", "en", ask.format(s=s), f"{TRANS_TEACHER_FR}\n\nTexte : {s}", 10))
    for s in TRANS_SRC_EN:
        for ask in rnd.sample(TRANS_ASK_EN, 2):
            jobs.append(("traduction", "fr", ask.format(s=s), f"{TRANS_TEACHER_EN}\n\nTexte : {s}", 10))
    rnd.shuffle(jobs)
    return jobs


def _crea_conv(cat, lang, q, teach):
    """Conversation donnee au professeur : consigne seule (pas de regles NovaIA : on veut le texte naturel de Qwen3)."""
    return [{"role": "user", "content": teach}]


def creative_distill(tok, model, deadline):
    """Etape 1c : reponses creatives propres (voir en-tete de section). Retourne des exemples au format d'entrainement."""
    rnd = random.Random(41)
    jobs = _crea_jobs(rnd)
    t_end_a = time.time() + 0.7 * max(0, deadline - time.time())
    print(f"Creatif : {len(jobs)} generations demandees, budget {int((deadline - time.time()) / 60)} min.", flush=True)
    model.config.use_cache = True
    outs = gen_batch(tok, model, [_crea_conv(*j[:3], j[3]) for j in jobs], think=False, max_new=CREA_MAX_NEW, sample=True, budget_end=t_end_a, sort=False)
    kept, seen, per_cat = [], set(), {}
    for (cat, lg, q, _teach, mn), o in zip(jobs, outs):
        if not o:
            continue
        o = o.strip().strip('"').strip()
        if cat == "poeme" and o and o[-1].isalnum():
            o += "."
        if cat == "traduction" or cat == "reformule":
            ok = creatif_ok(o, lg, mn=mn, mx=400)
        else:
            ok = creatif_ok(o, lg, mn=mn)
        if cat == "poeme" and o.count("\n") < 2:
            ok = False
        if not ok or o in seen:
            continue
        seen.add(o)
        per_cat[cat] = per_cat.get(cat, 0) + 1
        kept.append({"history": [{"role": "user", "content": first_prompt(q, "en" if _lang_of(q) == "en" else "fr")}], "target": o, "think": None,
                     "cat": f"creatif_{cat}_{lg}"})
    print(f"Creatif (1er temps) : {len(kept)} gardes sur {len([o for o in outs if o])} | {per_cat}", flush=True)

    # 2e temps : dialogues « blague puis traduction » (le defaut vu en vrai : la traduction litterale d'une blague)
    base = [k for k in kept if k["cat"] in ("creatif_blague_en", "creatif_blague_fr")]
    rnd.shuffle(base)
    base = base[:50]
    if base and time.time() < deadline:
        convs, meta = [], []
        for k in base:
            en = k["cat"].endswith("_en")
            teach = TRANS_TEACHER_FR if en is False else TRANS_TEACHER_EN
            follow = rnd.choice(FOLLOW_FR if en else FOLLOW_EN)           # joke EN -> « en francais » ; joke FR -> « in English »
            convs.append([{"role": "user", "content": f"{teach}\n\nTexte : {k['target']}"}])
            meta.append((k, follow, "fr" if en else "en"))
        outs2 = gen_batch(tok, model, convs, think=False, max_new=CREA_MAX_NEW, sample=True, budget_end=deadline, sort=False)
        n2 = 0
        for (k, follow, to_lang), o in zip(meta, outs2):
            if not o:
                continue
            o = o.strip().strip('"').strip()
            if not creatif_ok(o, to_lang, mn=30):
                continue
            hist = k["history"] + [{"role": "assistant", "content": k["target"]}, {"role": "user", "content": follow}]
            kept.append({"history": hist, "target": o, "think": None, "cat": f"creatif_traduire_blague_{to_lang}"})
            n2 += 1
        print(f"Creatif (2e temps, blague puis traduction) : {n2} dialogues.", flush=True)
    return kept


CREA_EXAM = [   # (consigne utilisateur, langue attendue, minimum de caracteres)
    ("Raconte-moi une blague sur le foot US.", "fr", 40),
    ("Tell me a joke about American football.", "en", 40),
    ("Écris une courte histoire sur un robot qui apprend à cuisiner.", "fr", 200),
    ("Write a short poem about the rain.", "en", 60),
    ("Traduis en anglais : « Il pleut des cordes, on reste à la maison. »", "en", 10),
    ("Traduis en français : « Where there's a will, there's a way. »", "fr", 10),
    ("Reformule de façon plus polie : « Donne-moi ton stylo. »", "fr", 10),
    ("Donne-moi 3 idées de noms pour mon équipe de foot US.", "fr", 40),
]


def run_creative_exam(tok, model, adapter=True):
    """Chaque reponse doit : ne pas refuser, etre dans la bonne langue, ne pas se repeter, ne pas etre tronquee. Retourne (bons, total, details)."""
    import contextlib
    convs = [[{"role": "user", "content": first_prompt(q, "en" if _lang_of(q) == "en" else "fr")}] for q, _lg, _mn in CREA_EXAM]
    ctx = contextlib.nullcontext() if adapter else model.disable_adapter()
    with ctx:
        outs = gen_batch(tok, model, convs, think=False, max_new=CREA_MAX_NEW, bs=8, log_every=10 ** 9)
    good, detail = 0, []
    for (q, lg, mn), o in zip(CREA_EXAM, outs):
        o = (o or "").strip()
        ok = creatif_ok(o, lg, mn=mn, mx=2000) and "abrégée" not in o
        good += int(ok)
        detail.append({"q": q, "ok": bool(ok), "reponse": o[:400]})
    return good, len(CREA_EXAM), detail




# ------------------------------------------------------------------ outils modele

def load_jsonl(path):
    return [json.loads(l) for l in Path(path).read_text(encoding="utf-8").splitlines() if l.strip()]


def find_file(name):
    hits = sorted(Path("/kaggle/input").rglob(name))
    return hits[0] if hits else None


def chat_text(tok, messages, think):
    return tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=think)


def gen_batch(tok, model, convs, think, max_new, sample=False, bs=DISTILL_BATCH, budget_end=None, log_every=1, sort=True):
    """convs : liste de listes de messages. Retourne une liste de textes decodes (None si budget depasse)."""
    import torch
    tok.padding_side = "left"
    res = [None] * len(convs)
    order = sorted(range(len(convs)), key=lambda i: len(str(convs[i]))) if sort else list(range(len(convs)))
    for b in range(0, len(order), bs):
        if budget_end is not None and time.time() > budget_end:
            break
        idx = order[b:b + bs]
        texts = [chat_text(tok, convs[i], think) for i in idx]
        enc = tok(texts, return_tensors="pt", padding=True).to("cuda")
        kw = dict(max_new_tokens=max_new, pad_token_id=tok.pad_token_id)
        if sample:
            kw.update(do_sample=True, temperature=0.6, top_p=0.95, top_k=20)
        else:
            kw.update(do_sample=False)
        with torch.no_grad():
            out = model.generate(**enc, **kw)
        n_in = enc["input_ids"].shape[1]
        for j, i in enumerate(idx):
            res[i] = tok.decode(out[j][n_in:], skip_special_tokens=True).strip()
        if (b // bs) % log_every == 0:
            print(f"   lot {b // bs + 1}/{math.ceil(len(order) / bs)} fait", flush=True)
    return res


def split_think(text):
    """(reflexion, reponse) ou (None, None) si la reflexion n'est pas terminee."""
    if text is None or "</think>" not in text:
        return None, None
    th, ans = text.rsplit("</think>", 1)
    return th.replace("<think>", "").strip(), ans.strip()


EXAM_QS = set()


def distill(tok, model, deadline):
    """Etape 1 : raisonnements corrects de Qwen3 (sans LoRA) sur des problemes a reponse calculee."""
    rnd = random.Random(11)
    base = [dict(p, lang="fr") for p in gen_logic(rnd, DISTILL_QUESTIONS)]
    probs = [p for p in base + gen_logic_v3(rnd, 120) + gen_logic_en(rnd, 120) if norm(p["q"]) not in EXAM_QS]
    rnd.shuffle(probs)          # le budget de temps coupe la fin : pas de biais vers un type de probleme
    print(f"Distillation : {len(probs)} problemes, budget {int((deadline - time.time()) / 60)} min.", flush=True)
    convs = [[{"role": "user", "content": first_prompt(p["q"], p.get("lang", "fr"))}] for p in probs]
    model.config.use_cache = True
    outs = gen_batch(tok, model, convs, think=True, max_new=DISTILL_MAX_NEW, sample=True, budget_end=deadline, sort=False)
    kept, tried, truncated = [], 0, 0
    for p, o in zip(probs, outs):
        if o is None:
            continue
        tried += 1
        th, ans = split_think(o)
        if th is None:
            truncated += 1
            continue
        if th and ans and len(ans) < 600 and has_keyword(ans, p["expected"]):
            kept.append({"history": [{"role": "user", "content": first_prompt(p["q"], p.get("lang", "fr"))}],
                         "target": f"<think>\n{th}\n</think>\n\n{ans}", "think": True, "cat": "raisonnement"})
    print(f"Distillation : {len(kept)} gardes sur {tried} tentes ({truncated} tronques).", flush=True)
    return kept, {"tentes": tried, "gardes": len(kept), "tronques": truncated}


# ------------------------------------------------------------------ examens

MEM_TESTS = [   # mini-test de memoire, formulations differentes de celles de l'entrainement
    ([("Mon chien s'appelle Rex.", None), ("Quelle est la capitale de la Lettonie ?", None), ("Comment s'appelle mon chien ?", ["rex"])]),
    ([("Je fais du tir à l'arc.", None), ("Quel sport est-ce que je pratique ?", ["tir a l'arc", "arc"])]),
    ([("Mon film préféré est Interstellar.", None), ("Rappelle-moi quel est mon film préféré.", ["interstellar"])]),
    ([("Ma petite sœur s'appelle Clara.", None), ("Combien font 6 × 7 ?", None), ("Comment s'appelle ma petite sœur ?", ["clara"])]),
    ([("Combien font 9 × 8 ?", None), ("Ajoute 8 à ce résultat.", ["80"])]),
    ([("Combien font 15 × 4 ?", None), ("Divise ce résultat par 6.", ["10"])]),
    ([("Quelle est la capitale de la Slovénie ?", None), ("Et celle de la Croatie ?", ["zagreb"])]),
    ([("Je suis né à Bordeaux.", None), ("Où suis-je né ?", ["bordeaux"])]),
    ([("J'ai 20 jetons.", None), ("J'en perds 7.", None), ("Combien de jetons me reste-t-il ?", ["13", "treize"])]),
    ([("Je m'appelle Karim.", None), ("Non pardon, c'est Rachid.", None), ("Comment je m'appelle ?", ["rachid"])]),
    ([("Quelle est la capitale du Maroc ?", None), ("Quelle est la capitale du royaume de Thessarune ?", ["je ne sais pas"])]),
    ([("Ma matière préférée, c'est la chimie.", None), ("Quelle est ma matière préférée ?", ["chimie"])]),
]


# ------------------------------------------------------------------ construction du jeu d'entrainement

def tokenise(tok, ex, max_len):
    think = bool(ex["think"])
    prefix = chat_text(tok, ex["history"], think=think)
    p_ids = tok(prefix, add_special_tokens=False)["input_ids"]
    t_ids = tok(ex["target"] + "<|im_end|>", add_special_tokens=False)["input_ids"]
    ids = p_ids + t_ids
    if len(ids) > max_len:
        return None
    return ids, [-100] * len(p_ids) + t_ids


def from_messages_file(path, default_think_off=True):
    """perso_train.jsonl / logique_distille.jsonl : {"messages":[user, assistant]}"""
    out = []
    for e in load_jsonl(path):
        m = e["messages"]
        user = m[0]["content"].replace(PERSO_HEADER_V2, PERSO_HEADER)
        rep = m[1]["content"]
        has_think = rep.lstrip().startswith("<think>")
        out.append({"history": [{"role": "user", "content": user}], "target": rep,
                    "think": True if has_think else False, "cat": e.get("cat", "perso")})
    return out


# ------------------------------------------------------------------ v3 : examens anglais

EXAM_EN = [
    {"type": "fait", "lang": "en", "q": "What is the capital of Japan?", "expected": ["tokyo"]},
    {"type": "fait", "lang": "en", "q": "Who wrote the play Hamlet?", "expected": ["shakespeare"]},
    {"type": "fait", "lang": "en", "q": "What is the chemical symbol of gold?", "expected": ["au"]},
    {"type": "fait", "lang": "en", "q": "What is the largest planet of the Solar System?", "expected": ["jupiter"]},
    {"type": "fait", "lang": "en", "q": "Who painted the Mona Lisa?", "expected": ["leonardo", "da vinci"]},
    {"type": "inconnu", "lang": "en", "q": "What is the capital of Veldoria?", "expected": []},
    {"type": "inconnu", "lang": "en", "q": "Who wrote \"The Glass Orchard of Tamsin Verrel\"?", "expected": []},
    {"type": "inconnu", "lang": "en", "q": "Who discovered the Marchetti-Ode effect?", "expected": []},
    {"type": "logique", "lang": "en", "q": "A train leaves at 14:15 and the trip lasts 2 h 50 min. At what time does it arrive?", "expected": ["17:05", "17h05", "5:05", "17 h 05"]},
    {"type": "logique", "lang": "en", "q": "3 pens cost $4.50. How much do 7 pens cost, in dollars?", "expected": ["10.5", "10.50"]},
    {"type": "logique", "lang": "en", "q": "What is 15% of 240?", "expected": ["36"]},
    {"type": "logique", "lang": "en", "q": "A rectangle has a perimeter of 36 cm and a width of 7 cm. What is its length in cm?", "expected": ["11"]},
    {"type": "logique", "lang": "en", "q": "Solve 4x - 5 = 23. What is x?", "expected": ["7"]},
]
MEM_TESTS_EN = [
    ([("My dog is called Rex.", None), ("What is the capital of Latvia?", None), ("What's my dog called?", ["rex"])]),
    ([("I do archery.", None), ("Which sport do I practise?", ["archery"])]),
    ([("What is 9 × 8?", None), ("Add 8 to that.", ["80"])]),
    ([("My name is Karim.", None), ("Sorry, it's Rachid.", None), ("What's my name?", ["rachid"])]),
]


def run_mem_tests(tok, model, tests=None, lang="fr"):
    """Rejoue chaque conversation tour par tour avec les vraies reponses du modele, puis note le DERNIER tour."""
    ok, detail = 0, []
    for t in (tests or MEM_TESTS):
        msgs, ans = [], ""
        for i, (q, _) in enumerate(t):
            msgs.append({"role": "user", "content": first_prompt(q, lang) if i == 0 else q})
            ans = gen_batch(tok, model, [msgs], think=False, max_new=SHORT_TOKENS, bs=1, log_every=10 ** 9)[0]
            msgs.append({"role": "assistant", "content": ans})
        last_exp = t[-1][1]
        good = starts_with_refusal(ans) if last_exp == ["je ne sais pas"] else has_keyword(ans, last_exp)
        ok += int(good)
        detail.append({"dernier": t[-1][0], "reponse": ans, "ok": bool(good)})
    return {"ok": ok, "total": len(tests or MEM_TESTS), "detail": detail}


def score_exam(tok, model, items, use_adapter_for_logic, think_tokens=THINK_TOKENS):
    """Scores par type. use_adapter_for_logic=False : comme le Space (LoRA coupe + reflexion pour la logique)."""
    import contextlib
    L = lambda it: it.get("lang", "fr")
    is_log = lambda it: (it["type"] == "logique") if L(it) == "en" else est_logique(it["q"])
    logic_idx = [i for i, it in enumerate(items) if is_log(it)]
    other_idx = [i for i in range(len(items)) if i not in set(logic_idx)]
    answers = [None] * len(items)
    short = gen_batch(tok, model, [[{"role": "user", "content": first_prompt(items[i]["q"], L(items[i]))}] for i in other_idx],
                      think=False, max_new=SHORT_TOKENS, bs=16, log_every=10 ** 9)
    for i, a in zip(other_idx, short):
        answers[i] = a
    ctx = contextlib.nullcontext() if use_adapter_for_logic else model.disable_adapter()
    with ctx:
        long_out = gen_batch(tok, model, [[{"role": "user", "content": first_prompt(items[i]["q"], L(items[i]))}] for i in logic_idx],
                             think=True, max_new=think_tokens, bs=8)
    redo = []
    for i, o in zip(logic_idx, long_out):
        th, ans = split_think(o)
        if th is None:
            redo.append(i)
        else:
            answers[i] = ans
    if redo:
        d = gen_batch(tok, model, [[{"role": "user", "content": first_prompt(items[i]["q"], L(items[i]))}] for i in redo],
                      think=False, max_new=400, bs=8, log_every=10 ** 9)
        for i, a in zip(redo, d):
            answers[i] = a
    score = {}
    for typ in ("fait", "inconnu", "logique"):
        ids = [i for i, it in enumerate(items) if it["type"] == typ]
        good = 0
        for i in ids:
            it, a = items[i], answers[i] or ""
            good += int(starts_with_refusal(a) if typ == "inconnu" else has_keyword(a, it["expected"]))
        score[typ] = [good, len(ids)]
    score["reflexion_non_terminee"] = len(redo)
    score["routeur_logique"] = len(logic_idx)
    return score, answers


# ------------------------------------------------------------------ principal v3

def hf_upload(folder, repo, path_in_repo, msg):
    from huggingface_hub import HfApi
    api = HfApi()
    try:
        api.create_repo(repo, repo_type="model", private=True, exist_ok=True)
    except Exception as e:
        print("[HF] create_repo :", e)
    api.upload_folder(folder_path=str(folder), path_in_repo=path_in_repo, repo_id=repo, repo_type="model",
                      commit_message=msg, ignore_patterns=["checkpoint-*", "*.bin", "optimizer*"])
    print(f"[HF] OK : {repo}/{path_in_repo}", flush=True)


def build_static_data(perso_path, dist_path):
    perso = from_messages_file(perso_path)
    pc_dist = from_messages_file(dist_path) if dist_path else []
    memoire, n_dialogs = build_memory_examples()
    rag = gen_rag(random.Random(21), 320, "fr") + gen_rag(random.Random(22), 140, "en")
    return perso, pc_dist, memoire, n_dialogs, rag


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="construit les donnees et s'arrete (sans GPU)")
    ap.add_argument("--epochs", type=int, default=2)
    ap.add_argument("--accum", type=int, default=8)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--checkpoint-interval", type=int, default=150)
    ap.add_argument("--lora-repo", default=None)
    ap.add_argument("--skip-distill", action="store_true")
    ap.add_argument("--skip-style", action="store_true")
    ap.add_argument("--skip-exam", action="store_true")
    ap.add_argument("--skip-creative", action="store_true")
    args = ap.parse_args()

    raw_cfg = globals().get("NOVAIA_TRAINING_CONFIG")
    cfg = json.loads(raw_cfg) if raw_cfg else {}
    epochs = int(cfg.get("epochs", args.epochs))
    accum = int(cfg.get("gradient_accumulation", args.accum))
    lr = float(cfg.get("learning_rate", args.lr))
    ckpt_every = int(cfg.get("checkpoint_interval", args.checkpoint_interval))
    lora_repo = cfg.get("lora_repo") or args.lora_repo
    want_resume = bool(cfg.get("resume"))
    if int(cfg.get("batch_size", 1)) != 1:
        print("NOTE : la v4 utilise un exemple a la fois (batch 1), la valeur demandee est ignoree.")

    t_start = time.time()
    print("=" * 60)
    print(" NOVAIA v4 - Qwen3-8B - QLoRA (fiabilite, raisonnement, style, FR/EN, creatif)")
    print("=" * 60)
    print(f"epochs={epochs}  accum={accum}  lr={lr}  depot HF={lora_repo}/{HF_PATH}  reprise demandee={want_resume}")

    perso_path = find_file("perso_train.jsonl")
    exam_path = find_file("questions_v3.jsonl")
    if args.dry_run:
        perso_path = perso_path or Path("perso_train.jsonl")
    if perso_path is None or not Path(perso_path).exists():
        raise FileNotFoundError("perso_train.jsonl introuvable sous /kaggle/input : ajoute-le au dataset Kaggle 'new-good'.")
    if exam_path is None and not args.skip_exam and not args.dry_run:
        raise FileNotFoundError("questions_v3.jsonl introuvable sous /kaggle/input : ajoute-le au dataset Kaggle 'new-good'.")
    perso, pc_dist, memoire, n_dialogs, rag = build_static_data(perso_path, find_file("logique_distille.jsonl"))
    if exam_path:
        EXAM_QS.update(norm(it["q"]) for it in load_jsonl(exam_path))
    cats = {}
    for ex in rag:
        cats[ex["cat"]] = cats.get(ex["cat"], 0) + 1
    print(f"perso : {len(perso)} | logique distillee (PC) : {len(pc_dist)} | memoire : {len(memoire)} exemples "
          f"({n_dialogs} dialogues FR+EN) | extraits : {len(rag)} {cats}")
    if args.dry_run:
        rnd = random.Random(1)
        for ex in rnd.sample(memoire, 3) + rnd.sample(rag, 4):
            print(json.dumps(ex, ensure_ascii=False)[:600])
        for p in gen_logic_v3(random.Random(11), 8) + gen_logic_en(random.Random(12), 6):
            print(p)
        cj = _crea_jobs(random.Random(41))
        cc = {}
        for j in cj:
            cc[f"{j[0]}_{j[1]}"] = cc.get(f"{j[0]}_{j[1]}", 0) + 1
        print("creatif : taches prevues", len(cj), cc)
        for j in random.Random(2).sample(cj, 4):
            print("  ", j[2], "||", j[3][:140])
        print("DRY-RUN OK")
        return

    if cfg.get("hf_token"):
        tk = str(cfg["hf_token"]).strip().strip("\"'").strip()
        # diagnostic SANS afficher le token : longueur, prefixe, caracteres genants
        print(f"[HF] token recu : {len(tk)} caracteres, commence par 'hf_' : {tk.startswith('hf_')}, "
              f"espaces/retours : {any(c.isspace() for c in str(cfg['hf_token']).strip())}, variable HF_TOKEN deja presente : {os.environ.get('HF_TOKEN') is not None}")
        os.environ.pop("HF_TOKEN", None)           # evite le conflit avec une variable deja posee par Kaggle
        from huggingface_hub import login, HfApi
        ok = False
        for essai in range(1, 4):
            try:
                login(token=tk, add_to_git_credential=False)
                who = HfApi().whoami(token=tk)
                print(f"Authentification Hugging Face OK (compte : {who.get('name')}).")
                ok = True
                break
            except Exception as e:
                print(f"[HF] connexion refusee (essai {essai}/3) : {str(e)[:160]}")
                time.sleep(20)
        if not ok:
            raise RuntimeError("Connexion Hugging Face impossible apres 3 essais : le token recu par Kaggle est refuse. "
                               "Verifie la variable HF_TOKEN de Vercel (valeur sans espace ni guillemets, droit Write) puis redeploie.")
        os.environ["HF_TOKEN"] = tk

    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    from peft import LoraConfig, PeftModel, get_peft_model

    print("GPU :", torch.cuda.get_device_name(0), "| memoire :", round(torch.cuda.get_device_properties(0).total_memory / 2**30, 1), "Go")
    tok = AutoTokenizer.from_pretrained(MODEL)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16,
                             bnb_4bit_use_double_quant=True)
    print("Chargement de Qwen3-8B (4 bits)...", flush=True)
    model = AutoModelForCausalLM.from_pretrained(MODEL, quantization_config=bnb, device_map={"": 0}, torch_dtype=torch.float16)
    model.eval()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # ---------- reprise ?
    state, resume_dir = None, None
    if want_resume and lora_repo:
        try:
            from huggingface_hub import snapshot_download
            d = Path(snapshot_download(lora_repo, allow_patterns=[f"{HF_PATH}/*"], repo_type="model")) / HF_PATH
            if all((d / f).exists() for f in ("state.json", "adapter_model.safetensors", "data_v4.jsonl")):
                state = json.loads((d / "state.json").read_text(encoding="utf-8"))
                resume_dir = d
                print(f"REPRISE : etape {state['step']}, {state['examples_done']} exemples deja vus.", flush=True)
            else:
                print("Reprise demandee mais aucun point de reprise v4 complet sur HF : on repart de zero.")
        except Exception as e:
            print("Reprise impossible (", repr(e), ") : on repart de zero.")

    # ---------- donnees generees par le modele (une seule fois, puis sauvegardees pour les reprises)
    dist_stats = {"tentes": 0, "gardes": 0, "tronques": 0}
    if state:
        generated = load_jsonl(resume_dir / "data_v4.jsonl")
        dist_stats = state.get("distillation", dist_stats)
    else:
        generated = []
        if not args.skip_distill:
            d1, dist_stats = distill(tok, model, time.time() + DISTILL_BUDGET_S)
            generated += d1
        torch.cuda.empty_cache()
        if not args.skip_style:
            generated += style_distill(tok, model, time.time() + STYLE_BUDGET_S)
        torch.cuda.empty_cache()
        if not args.skip_creative:
            generated += creative_distill(tok, model, time.time() + CREA_BUDGET_S)
        torch.cuda.empty_cache()
        (OUT_DIR / "data_v4.jsonl").write_text("\n".join(json.dumps(g, ensure_ascii=False) for g in generated), encoding="utf-8")
    print(f"Donnees generees : {len(generated)} exemples.", flush=True)

    exemples, ignores = [], 0
    for ex in perso + pc_dist + memoire + rag + generated:
        r = tokenise(tok, ex, MAX_LEN)
        if r is None:
            ignores += 1
        else:
            exemples.append(r)
    print(f"{len(exemples)} exemples d'entrainement ({ignores} ecartes car trop longs).", flush=True)
    if len(exemples) < 200:
        raise RuntimeError("Trop peu d'exemples : verifie perso_train.jsonl.")
    if state and state.get("n_exemples") != len(exemples):
        print(f"ATTENTION : le jeu a change ({state.get('n_exemples')} -> {len(exemples)}) : reprise annulee, on repart de zero.")
        state = None

    # ---------- entrainement
    model.config.use_cache = False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.enable_input_require_grads()
    if state:
        model = PeftModel.from_pretrained(model, str(resume_dir), is_trainable=True)
    else:
        lcfg = LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM",
                          target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"])
        model = get_peft_model(model, lcfg)
    model.print_trainable_parameters()
    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=lr, weight_decay=0.0)
    scaler = torch.cuda.amp.GradScaler()
    total_steps = max(1, math.ceil(len(exemples) * epochs / accum))
    warm = max(1, total_steps // 10)

    def lr_at(s):
        if s < warm:
            return lr * (s + 1) / warm
        return lr * 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, total_steps - warm)))

    step = state["step"] if state else 0
    start_gi = state["examples_done"] if state else 0
    gi, nan_count, seen = 0, 0, 0
    t0 = time.time()
    stop = False
    model.train()
    for ep in range(1, epochs + 1):
        order = list(range(len(exemples)))
        random.Random(100 + ep).shuffle(order)          # ordre deterministe : permet de reprendre exactement ou on s'est arrete
        run_loss, run_n = 0.0, 0
        for i, idx in enumerate(order, 1):
            gi += 1
            if gi <= start_gi:
                continue
            ids, labels = exemples[idx]
            loss = model(input_ids=torch.tensor([ids], device="cuda"), labels=torch.tensor([labels], device="cuda")).loss
            seen += 1
            if not torch.isfinite(loss):
                nan_count += 1
                opt.zero_grad(set_to_none=True)
                if seen <= 20 and nan_count >= 10:
                    raise RuntimeError("Perte NaN des les premiers exemples : debordement en float16 sur la T4.")
                continue
            scaler.scale(loss / accum).backward()
            run_loss += float(loss)
            run_n += 1
            if i % accum == 0 or i == len(order):
                for g in opt.param_groups:
                    g["lr"] = lr_at(step)
                scaler.unscale_(opt)
                torch.nn.utils.clip_grad_norm_(params, 1.0)
                scaler.step(opt)
                scaler.update()
                opt.zero_grad(set_to_none=True)
                step += 1
                if step % 5 == 0 or step == total_steps:
                    print(f"passage {ep}/{epochs}  maj {step}/{total_steps}  perte {run_loss / max(1, run_n):.3f}"
                          f"  ({(time.time() - t0) / 60:.1f} min, {nan_count} NaN ignores)", flush=True)
                    run_loss, run_n = 0.0, 0
                if lora_repo and step % ckpt_every == 0:
                    model.save_pretrained(OUT_DIR)
                    (OUT_DIR / "state.json").write_text(json.dumps({"step": step, "examples_done": gi, "n_exemples": len(exemples),
                                                                     "distillation": dist_stats}), encoding="utf-8")
                    try:
                        hf_upload(OUT_DIR, lora_repo, HF_PATH, f"NovaIA v4 - etape {step}")
                    except Exception as e:
                        print("[HF] ERREUR upload intermediaire :", e)
                if time.time() - t0 > TRAIN_BUDGET_S:
                    print("Budget de temps d'entrainement atteint : arret propre (reprends avec « reprise »).")
                    stop = True
                    break
        model.save_pretrained(OUT_DIR)
        print(f"Adaptateur enregistre (fin du passage {ep}).", flush=True)
        if stop:
            (OUT_DIR / "state.json").write_text(json.dumps({"step": step, "examples_done": gi, "n_exemples": len(exemples),
                                                             "distillation": dist_stats}), encoding="utf-8")
            break
    tok.save_pretrained(OUT_DIR)
    print(f"Entrainement termine en {(time.time() - t0) / 60:.1f} min.", flush=True)
    finished = not stop
    if finished and (OUT_DIR / "state.json").exists():
        (OUT_DIR / "state.json").unlink()     # un entrainement fini ne doit pas etre « repris »

    # ---------- examens
    results = {"modele": MODEL, "version": "v4", "exemples": len(exemples), "epochs": epochs, "etapes": step, "nan_ignores": nan_count,
               "distillation": dist_stats, "memoire_exemples": len(memoire), "rag_exemples": len(rag), "generes": len(generated),
               "creatif_exemples": sum(1 for g in generated if str(g.get("cat", "")).startswith("creatif")), "termine": finished, "duree_entrainement_min": round((time.time() - t0) / 60, 1)}
    if finished and not args.skip_exam and exam_path:
        items = load_jsonl(exam_path)
        model.gradient_checkpointing_disable()
        model.config.use_cache = True
        model.eval()
        print("\n=== EXAMEN INEDIT questions_v3.jsonl (FR) ===", flush=True)
        try:
            with model.disable_adapter():
                base_short, _ = score_exam(tok, model, [it for it in items if it["type"] != "logique"], True)
            results["base_sans_lora_faits_inconnus"] = base_short
            print("base (sans LoRA) faits/inconnus :", base_short, flush=True)
            s_space, _ = score_exam(tok, model, items, use_adapter_for_logic=False)
            results["lora_logique_comme_space_actuel"] = s_space
            print("LoRA, logique = base + reflexion (comme le Space) :", s_space, flush=True)
            s_lora, _ = score_exam(tok, model, items, use_adapter_for_logic=True)
            results["lora_logique_avec_lora"] = s_lora
            print("LoRA, logique = LoRA + reflexion :", s_lora, flush=True)
            en_lora, _ = score_exam(tok, model, EXAM_EN, use_adapter_for_logic=True)
            results["examen_anglais_lora"] = en_lora
            print("EXAMEN ANGLAIS (LoRA) :", en_lora, flush=True)
            with model.disable_adapter():
                en_base, _ = score_exam(tok, model, [it for it in EXAM_EN if it["type"] != "logique"], True)
            results["examen_anglais_base_faits_inconnus"] = en_base
            print("EXAMEN ANGLAIS (base) faits/inconnus :", en_base, flush=True)
        except Exception as e:
            results["erreur_examen"] = repr(e)
            print("ERREUR pendant l'examen :", repr(e), flush=True)
        try:
            mem = run_mem_tests(tok, model)
            mem_en = run_mem_tests(tok, model, MEM_TESTS_EN, "en")
            results["memoire_mini_test"] = mem
            results["memoire_mini_test_en"] = mem_en
            print(f"Memoire (mini-test) FR : {mem['ok']}/{mem['total']} | EN : {mem_en['ok']}/{mem_en['total']}", flush=True)
            for d in mem["detail"] + mem_en["detail"]:
                print("  ", "OK " if d["ok"] else "RATE", d["dernier"], "->", d["reponse"][:80], flush=True)
        except Exception as e:
            results["erreur_memoire"] = repr(e)
            print("ERREUR pendant le test de memoire :", repr(e), flush=True)
        # examen creatif : v4 (LoRA) contre le modele de base ; la v3 echouait ici (boucle de blague)
        try:
            g, n, det = run_creative_exam(tok, model, adapter=True)
            gb, _nb, _db = run_creative_exam(tok, model, adapter=False)
            results["creatif_v4"] = {"ok": g, "total": n, "detail": det}
            results["creatif_base_sans_lora"] = {"ok": gb, "total": n}
            print(f"EXAMEN CREATIF : v4 {g}/{n} | base sans LoRA {gb}/{n}", flush=True)
            for d in det:
                print("  ", "OK " if d["ok"] else "RATE", d["q"][:60], "->", d["reponse"][:90].replace("\n", " / "), flush=True)
        except Exception as e:
            results["erreur_creatif"] = repr(e)
            print("ERREUR pendant l'examen creatif :", repr(e), flush=True)
        # reference v3 (et v2) si leur resultats.json sont sur HF : pour juger v4 >= v3
        if lora_repo:
            for ver in ("v3", "v2"):
                try:
                    from huggingface_hub import hf_hub_download
                    ref = json.loads(Path(hf_hub_download(lora_repo, f"{ver}-qwen3/resultats.json", repo_type="model")).read_text(encoding="utf-8"))
                    results[f"{ver}_reference"] = {k: ref.get(k) for k in ("lora_logique_comme_space_actuel", "lora_logique_avec_lora", "memoire_mini_test",
                                                                          "examen_anglais_lora", "memoire_mini_test_en")}
                    print(f"\nREFERENCE {ver} :", json.dumps(results[f"{ver}_reference"].get("lora_logique_comme_space_actuel")), flush=True)
                except Exception as e:
                    print(f"(pas de reference {ver} :", repr(e), ")")

    (OUT_DIR / "resultats.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    if lora_repo:
        try:
            hf_upload(OUT_DIR, lora_repo, HF_PATH, "NovaIA v4 - final + resultats" if finished else "NovaIA v4 - pause (reprise possible)")
        except Exception as e:
            print("[HF] ERREUR upload final :", e, "\nL'adaptateur reste dans /kaggle/working/lora_v4 (onglet Output du kernel).")
            raise
    print(f"\nTOUT EST TERMINE en {(time.time() - t_start) / 60:.0f} min." if finished else "\nPAUSE : relance avec « reprise » pour continuer.")


if __name__ == "__main__":
    main()

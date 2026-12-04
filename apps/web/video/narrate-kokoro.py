"""
English narration for the free stories with Kokoro, with a start time for every word.

    kvenv/bin/python video/narrate-kokoro.py <model dir> <stories.json> <public dir> <manifest.json>

<model dir> holds kokoro-v1.0.onnx and voices-v1.0.bin from the kokoro-onnx GitHub release
"model-files-v1.1" (that export reports durations, so words can be timed). <stories.json> is
[{id, pages: [english text, ...]}]. Writes <public dir>/<id>/<page>.mp3 and a manifest
{id: {page: {url, durationMs, wordTimes}}}, one time per word of text.split(" ") as the reader
splits it.

Rules: English only (never Amharic). Ethiopic letters inside the English stay silent; pages that
say {name} are skipped (the child's name can't be recorded ahead), so the reader's own voice
reads those with the name.
"""
import json, os, re, subprocess, sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

model_dir, stories_path, public_dir, manifest_path = sys.argv[1:]
VOICE, SPEED = os.environ.get("KOKORO_VOICE", "af_heart"), float(os.environ.get("KOKORO_SPEED", "0.92"))
ETHIOPIC = re.compile("[ሀ-᎟ⶀ-⷟꬀-꬯]")
SAY = [(re.compile(r"\bLali\b"), "Lahlee"), (re.compile(r"\bTsehay\b"), "Tsehai")]
# Sound words with no vowel, which espeak would spell out letter by letter ("S-H-H")
SOUNDS = {"sh": "ʃː", "shh": "ʃːː", "shhh": "ʃːːː", "zzz": "zːːː", "mmm": "mːːː", "brrr": "bɹːːː", "grr": "ɡɹːː", "grrr": "ɡɹːːː"}

k = Kokoro(os.path.join(model_dir, "kokoro-v1.0.onnx"), os.path.join(model_dir, "voices-v1.0.bin"))
vocab = k.tokenizer.vocab


def word_phonemes(word: str) -> str:
    if ETHIOPIC.search(word):
        word = ETHIOPIC.sub("", word)
    if word.isupper() and len(re.sub(r"[^A-Z]", "", word)) > 1:
        word = word.lower()
    for pat, rep in SAY:
        word = pat.sub(rep, word)
    if not re.search(r"[A-Za-z0-9+=]", word):
        # punctuation only: keep the marks the model knows (pauses), no sound of its own
        return "".join(c for c in word if c in vocab and c != " ")
    core = re.sub(r"[^A-Za-z-]", "", word).lower()
    parts = core.split("-") if core else []
    if parts and all(p in SOUNDS for p in parts):
        lead = re.match(r"^[^A-Za-z]*", word).group(0)
        tail = re.search(r"[^A-Za-z]*$", word).group(0)
        keep = lambda x: "".join(c for c in x if c in vocab)
        return keep(lead) + "".join(SOUNDS[p] for p in parts) + keep(tail)
    ph = k.tokenizer.phonemize(word, "en-us")
    return " ".join("".join(c for c in part if c in vocab) for part in ph.split())


def groups(ph: str) -> int:
    return sum(1 for part in ph.split(" ") if re.search(r"[^\W_]", part) or any(c not in ",.!?;:—…\"'()“”" for c in part) and part)


manifest = {}
os.makedirs(public_dir, exist_ok=True)
for story in json.load(open(stories_path)):
    sid, pages = story["id"], story["pages"]
    out_dir = os.path.join(public_dir, sid)
    os.makedirs(out_dir, exist_ok=True)
    manifest[sid] = {}
    for i, text in enumerate(pages):
        if "{name}" in text:
            print(f"{sid} p{i}: skipped ({{name}})")
            continue
        words = text.split(" ")
        per = [word_phonemes(w) for w in words]
        counts = [groups(p) for p in per]
        # a silent word's marks (a colon after Ethiopic letters) join the word before it,
        # so they don't start a spoken group of their own
        chunks = []
        for p, c in zip(per, counts):
            if not p:
                continue
            if c == 0 and chunks:
                chunks[-1] += p
            else:
                chunks.append(p)
        phonemes = " ".join(chunks)
        audio, sr, timing = k.create_timed(phonemes, voice=VOICE, speed=SPEED, is_phonemes=True)
        # a short breath before and after the page
        pad = np.zeros(int(0.25 * sr), dtype=audio.dtype)
        audio = np.concatenate([pad, audio, pad])
        # the start of every spoken group: a group begins after a space phoneme
        starts, prev_space = [], True
        for t in timing:
            if t.phoneme == " ":
                prev_space = True
                continue
            if prev_space:
                starts.append(t.start + 0.25)
            prev_space = False
        times = None
        if sum(counts) == len(starts):
            times, j = [], 0
            for c in counts:
                times.append(None if c == 0 else starts[j])
                j += c
            # silent words share the next word's start (or the last one's)
            nxt = None
            for w in range(len(times) - 1, -1, -1):
                if times[w] is None:
                    times[w] = nxt if nxt is not None else (times[w - 1] if w else 0.25)
                nxt = times[w]
            times = [int(round(x * 1000)) for x in times]
            times = [max(times[: w + 1]) for w in range(len(times))]
        wav = os.path.join(out_dir, f"{i}.wav")
        sf.write(wav, audio, sr)
        mp3 = os.path.join(out_dir, f"{i}.mp3")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", wav, "-ac", "1", "-b:a", "56k", mp3], check=True)
        os.remove(wav)
        manifest[sid][i] = {"url": f"/narration/en/{sid}/{i}.mp3", "durationMs": int(len(audio) / sr * 1000), "wordTimes": times}
        print(f"{sid} p{i}: {len(audio) / sr:.1f}s, words {len(words)}, timed {'yes' if times else 'NO (' + str(sum(counts)) + ' vs ' + str(len(starts)) + ')'}", flush=True)
json.dump(manifest, open(manifest_path, "w"), indent=0)

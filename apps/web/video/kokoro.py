"""
English narration with Kokoro (open-weight text-to-speech, runs locally, no credits).

    python3 -m venv kvenv && kvenv/bin/pip install kokoro-onnx soundfile
    # model files (GitHub releases; Hugging Face is not needed):
    #   https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
    #   https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
    kvenv/bin/python video/kokoro.py <model dir> <out dir> "line one" "line two" ...

Writes line-0.mp3, line-1.mp3 ... (ffmpeg needed). Voice af_heart at 0.95 speed.
Write "Lahlee" for Lali so it is said LAH-lee. English only: never use it for Amharic.
"""
import os, subprocess, sys

import soundfile as sf
from kokoro_onnx import Kokoro

model_dir, out_dir, *lines = sys.argv[1:]
voice = os.environ.get("KOKORO_VOICE", "af_heart")
speed = float(os.environ.get("KOKORO_SPEED", "0.95"))
os.makedirs(out_dir, exist_ok=True)
k = Kokoro(os.path.join(model_dir, "kokoro-v1.0.onnx"), os.path.join(model_dir, "voices-v1.0.bin"))
for i, text in enumerate(lines):
    audio, sr = k.create(text, voice=voice, speed=speed, lang="en-us")
    wav = os.path.join(out_dir, f"line-{i}.wav")
    sf.write(wav, audio, sr)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", wav, "-b:a", "192k", wav[:-4] + ".mp3"], check=True)
    os.remove(wav)
    print(f"line-{i}: {len(audio) / sr:.2f} s")

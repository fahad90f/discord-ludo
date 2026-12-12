#!/usr/bin/env python3
"""
Makes the spoken kill lines in client/src/assets/kill-sounds/.

Each line is spoken by a synthetic voice (Kokoro, an open text-to-speech model
with Hindi voices), so the files are ours to ship: nothing here is cut from
anybody's video. Hindi and Urdu sound the same spoken, so one set of voices
covers both; the Punjabi lines are spoken by the same voices.

To add or change a line, edit LINES and run this again:

    python3 -m venv venv && ./venv/bin/pip install "sherpa-onnx<2" soundfile numpy
    curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2
    tar xjf kokoro-multi-lang-v1_0.tar.bz2
    ./venv/bin/python tools/make-kill-voices.py kokoro-multi-lang-v1_0

It needs ffmpeg. Files it made earlier are replaced; files you added yourself
are left alone.
"""

import json
import pathlib
import subprocess
import sys
import tempfile

import numpy as np
import sherpa_onnx
import soundfile as sf

OUT = pathlib.Path(__file__).resolve().parent.parent / "client/src/assets/kill-sounds"

# The model's Hindi voices: two women, two men.
VOICES = {"alpha": 31, "beta": 32, "omega": 33, "psi": 34}

# What ffmpeg does to a line after it is spoken.
EFFECTS = {
    "": None,
    # Higher and a little quicker: a child, or a tease.
    "small": "asetrate=24000*1.18,aresample=24000,atempo=0.93",
    # Lower, in a big hall: a film villain.
    "villain": "asetrate=24000*0.84,aresample=24000,atempo=1.1,aecho=0.8:0.6:70:0.3",
    # Shouted across a valley.
    "echo": "aecho=0.8:0.7:120|240:0.4|0.2",
}

# name, the line as the voice reads it, the words shown on screen (kept short), what it means, voice, speed, effect
LINES = [
    # Urdu
    ("ur-maaro-mujhe-maaro", "मारो! मुझे मारो!", "Maaro! Mujhe maaro!", "Hit me! Go on, hit me!", "omega", 1.0, ""),
    ("ur-peeche-dekho", "पीछे देखो! पीछे तो देखो!", "Peeche dekho! Peeche to dekho!", "Look behind you! Just look!", "alpha", 1.0, "small"),
    ("ur-bik-gayi-hai-gormint", "ये बिक गई है गोरमिंट!", "Yeh bik gayi hai gormint!", "This government has sold out!", "beta", 1.0, ""),
    ("ur-pawri-ho-rahi-hai", "ये हमारी गोटी है, ये हम हैं, और ये हमारी पावरी हो रही है!", "Yeh hamari pawri ho rahi hai!", "This is our token, this is us, and this is our party going on!", "alpha", 1.05, ""),
    ("ur-pehli-fursat-mein-nikal", "चल, पहली फ़ुरसत में निकल!", "Chal, pehli fursat mein nikal!", "Off you go, first chance you get!", "psi", 1.0, ""),
    ("ur-mujhe-kyun-nikala", "मुझे क्यों निकाला?", "Mujhe kyun nikala?", "Why was I thrown out?", "omega", 0.9, ""),
    ("ur-ghabrana-nahi-hai", "आपने घबराना नहीं है!", "Aap ne ghabrana nahi hai!", "You must not panic!", "psi", 0.95, ""),
    ("ur-do-takay-ki-goti", "दो टके की गोटी!", "Do takay ki goti!", "A two-penny token!", "omega", 0.95, ""),
    ("ur-khel-khatam-goti-hazam", "खेल ख़तम, गोटी हज़म!", "Khel khatam, goti hazam!", "Game over, token swallowed!", "beta", 1.0, ""),
    ("ur-aaye-haye-oye-hoye", "आए हाए! ओए होए! बदो बदी!", "Aaye haye! Oye hoye! Bado badi!", "Oh my, oh my!", "psi", 1.0, ""),
    # Hindi
    ("hi-tumse-na-ho-payega", "बेटा, तुमसे ना हो पाएगा!", "Beta, tumse na ho payega!", "Son, you are not up to it!", "omega", 0.95, ""),
    ("hi-dukh-khatam-nahi-hota", "ये दुख काहे ख़तम नहीं होता!", "Yeh dukh kaahe khatam nahi hota!", "Why does this misery never end!", "psi", 0.95, ""),
    ("hi-arey-bhai-bhai-bhai", "अरे भाई भाई भाई!", "Arey bhai bhai bhai!", "Oh brother, brother, brother!", "omega", 1.15, ""),
    ("hi-itna-sannata-kyun-hai", "इतना सन्नाटा क्यों है भाई?", "Itna sannata kyun hai bhai?", "Why so quiet, brother?", "psi", 0.85, ""),
    ("hi-mogambo-khush-hua", "मोगैम्बो ख़ुश हुआ!", "Mogambo khush hua!", "Mogambo is pleased!", "omega", 0.9, "villain"),
    ("hi-jali-na-teri-jali-na", "जली ना? तेरी जली ना?", "Jali na? Teri jali na?", "That burned, didn't it?", "beta", 1.0, "small"),
    ("hi-bahut-hard", "बहुत हार्ड! बहुत हार्ड!", "Bahut hard! Bahut hard!", "So hard! So hard!", "psi", 1.0, ""),
    ("hi-khatam-tata-bye-bye", "ख़तम! टाटा! बाय बाय!", "Khatam! Tata! Bye bye!", "Finished! Ta-ta! Bye bye!", "alpha", 1.0, ""),
    ("hi-dekh-raha-hai-binod", "देख रहा है बिनोद? कैसे गोटी उड़ाई जा रही है!", "Dekh raha hai Binod?", "Are you watching, Binod? See how the token is sent flying!", "omega", 1.05, ""),
    ("hi-moye-moye", "मोये मोये!", "Moye moye!", "(a sad sigh)", "alpha", 0.8, "echo"),
    ("hi-chin-tapak-dum-dum", "चिन टपाक डम डम!", "Chin tapak dum dum!", "(a magic spell)", "psi", 1.0, ""),
    ("hi-gayi-bhains-paani-mein", "गई भैंस पानी में!", "Gayi bhains paani mein!", "There goes the buffalo into the water!", "beta", 1.0, ""),
    ("hi-nahi-yeh-nahi-ho-sakta", "नहीं! ये नहीं हो सकता!", "Nahi! Yeh nahi ho sakta!", "No! This cannot be!", "omega", 0.85, "echo"),
    ("hi-apna-time-aayega", "अपना टाइम आएगा!", "Apna time aayega!", "My time will come!", "psi", 0.95, ""),
    # Punjabi
    ("pa-hun-aaya-swaad", "हुण आया स्वाद?", "Hun aaya swaad?", "Tasted it now?", "omega", 0.9, ""),
    ("pa-kithe-chaleya-si", "ओए! किथे चलया सी?", "Oye! Kithe chaleya si?", "Oi! Where did you think you were going?", "psi", 1.0, ""),
    ("pa-chak-de-phatte", "चक दे फट्टे!", "Chak de phatte!", "Rip up the floorboards!", "omega", 1.0, ""),
    ("pa-balle-balle-shava-shava", "बल्ले बल्ले! शावा शावा!", "Balle balle! Shava shava!", "Hooray, hooray!", "beta", 1.05, ""),
    ("pa-program-te-warr-gaya", "प्रोग्राम ते वड़ गया!", "Program te warr gaya!", "Well, that plan is wrecked!", "psi", 1.0, ""),
    ("pa-tussi-ja-rahe-ho", "तुस्सी जा रहे हो? तुस्सी ना जाओ!", "Tussi ja rahe ho? Tussi na jao!", "You are leaving? Don't go!", "alpha", 1.0, ""),
    ("pa-thoko-taali", "ठोको ताली!", "Thoko taali!", "Give that a clap!", "omega", 0.95, ""),
    ("pa-ja-ghar-ja-roti-kha", "जा, घर जा! रोटी खा!", "Ja, ghar ja! Roti kha!", "Go home! Eat your roti!", "beta", 1.0, ""),
    ("pa-gandi-aulaad", "गंदी औलाद, ना मज़ा ना स्वाद!", "Gandi aulaad, na maza na swaad!", "Rotten child: no fun and no flavour!", "psi", 1.0, ""),
    ("pa-eh-te-hona-hi-si", "एह ते होणा ही सी!", "Eh te hona hi si!", "That was always going to happen!", "omega", 0.95, ""),
    ("pa-sanu-ki", "सानू की?", "Sanu ki?", "What is it to us?", "alpha", 0.9, ""),
    ("pa-oye-hoye-maar-suttya", "ओए होए होए! मार सुट्टया!", "Oye hoye hoye! Maar suttya!", "Oh ho ho! Knocked flat!", "psi", 1.0, ""),
]

RATE = 24000
LOUDNESS = 0.11  # RMS every line is brought to, so none is much louder than the next
PEAK = 0.89


def trim(x: np.ndarray, quiet: float = 0.012, keep: float = 0.03) -> np.ndarray:
    """Cut the silence before and after the words."""
    loud = np.flatnonzero(np.abs(x) > quiet)
    if loud.size == 0:
        return x
    pad = int(keep * RATE)
    return x[max(0, loud[0] - pad) : min(len(x), loud[-1] + pad)]


def level(x: np.ndarray) -> np.ndarray:
    rms = float(np.sqrt(np.mean(x**2))) or 1.0
    x = x * (LOUDNESS / rms)
    peak = float(np.abs(x).max())
    if peak > PEAK:
        x = x * (PEAK / peak)
    fade = int(0.015 * RATE)
    x[:fade] *= np.linspace(0, 1, fade)
    x[-fade:] *= np.linspace(1, 0, fade)
    return x


def ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    model = pathlib.Path(sys.argv[1])
    config = sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(
            kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
                model=str(model / "model.onnx"),
                voices=str(model / "voices.bin"),
                tokens=str(model / "tokens.txt"),
                data_dir=str(model / "espeak-ng-data"),
                lang="hi",
            ),
            num_threads=4,
        ),
    )
    tts = sherpa_onnx.OfflineTts(config)

    OUT.mkdir(parents=True, exist_ok=True)
    captions_file = OUT / "captions.json"
    old = json.loads(captions_file.read_text()) if captions_file.exists() else {}
    # Lines dropped from the list since the last run.
    names = {line[0] for line in LINES}
    for name in old:
        if name not in names:
            (OUT / f"{name}.mp3").unlink(missing_ok=True)

    captions = {}
    with tempfile.TemporaryDirectory() as tmp:
        raw, shaped = f"{tmp}/raw.wav", f"{tmp}/shaped.wav"
        for name, text, caption, meaning, voice, speed, effect in LINES:
            spoken = tts.generate(text, sid=VOICES[voice], speed=speed)
            x = trim(np.array(spoken.samples, dtype=np.float32))
            sf.write(raw, x, spoken.sample_rate)
            if EFFECTS[effect]:
                ffmpeg("-i", raw, "-af", EFFECTS[effect], "-ar", str(RATE), "-ac", "1", shaped)
                x, _ = sf.read(shaped, dtype="float32")
                x = trim(x, quiet=0.004)
            sf.write(shaped, level(x), RATE)
            ffmpeg("-i", shaped, "-ac", "1", "-ar", str(RATE), "-codec:a", "libmp3lame", "-b:a", "48k", str(OUT / f"{name}.mp3"))
            captions[name] = caption
            print(f"{name}.mp3  {len(x) / RATE:.2f}s  {caption}  ({meaning})")
    captions_file.write_text(json.dumps(captions, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()

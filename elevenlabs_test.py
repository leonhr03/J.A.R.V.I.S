"""
ElevenLabs testen und Stimme aussuchen.

Stimmen auflisten:            python elevenlabs_test.py
Eine Stimme anhören:          python elevenlabs_test.py <stimmen-id>
Eigener Satz:                 python elevenlabs_test.py <stimmen-id> "Guten Abend, Sir."

Deine Lieblings-ID trägst du in jarvis.py bei ELEVENLABS_STIMME ein.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

import numpy as np
import sounddevice as sd

from jarvis import ELEVENLABS_MODELLE, ELEVENLABS_STIMME

SCHLUESSEL = os.environ.get("ELEVENLABS_API_KEY", "").strip()
TESTSATZ = ("Guten Abend, Sir. Alle Systeme laufen einwandfrei. "
            "Ich habe Spotify geöffnet und Ihr GitHub-Projekt aktualisiert – soll ich noch etwas erledigen?")


def anfrage(pfad: str, daten: dict | None = None) -> bytes:
    req = urllib.request.Request(
        f"https://api.elevenlabs.io{pfad}",
        data=json.dumps(daten).encode() if daten else None,
        headers={"xi-api-key": SCHLUESSEL, "Content-Type": "application/json"},
        method="POST" if daten else "GET",
    )
    with urllib.request.urlopen(req, timeout=30) as antwort:
        return antwort.read()


def stimmen_auflisten() -> None:
    stimmen = json.loads(anfrage("/v1/voices"))["voices"]
    print(f"{len(stimmen)} Stimmen in deinem Konto:\n")
    for s in sorted(stimmen, key=lambda s: s["name"]):
        info = s.get("labels", {})
        beschreibung = ", ".join(v for v in (info.get("gender"), info.get("accent"), info.get("age"),
                                             info.get("description") or info.get("descriptive")) if v)
        markierung = "  ← aktuell" if s["voice_id"] == ELEVENLABS_STIMME else ""
        print(f"  {s['voice_id']}   {s['name']:<14} {beschreibung}{markierung}")
    print("\nAnhören:  python elevenlabs_test.py <stimmen-id>")
    print("Mehr Stimmen (auch deutsche) findest du auf elevenlabs.io in der Voice Library → 'Add to my voices'.")


def sprechen(stimme: str, text: str) -> None:
    for modell in ELEVENLABS_MODELLE:
        try:
            start = time.time()
            roh = anfrage(f"/v1/text-to-speech/{stimme}?output_format=pcm_24000",
                          {"text": text, "model_id": modell})
            print(f"Modell: {modell}  ({time.time() - start:.1f} s)")
            audio = np.frombuffer(roh, dtype=np.int16).astype(np.float32) / 32768.0
            sd.play(audio, 24000)
            sd.wait()
            return
        except urllib.error.HTTPError as fehler:
            print(f"{modell}: Fehler {fehler.code} – {fehler.read().decode(errors='ignore')[:200]}")
    print("Kein Modell hat funktioniert.")


def main() -> None:
    if not SCHLUESSEL:
        print("Kein ELEVENLABS_API_KEY gefunden. Trag ihn in die Datei .env ein (siehe README).")
        return
    try:
        if len(sys.argv) < 2:
            stimmen_auflisten()
        else:
            sprechen(sys.argv[1], " ".join(sys.argv[2:]) or TESTSATZ)
    except urllib.error.HTTPError as fehler:
        print(f"Fehler {fehler.code}: {fehler.read().decode(errors='ignore')[:300]}")


if __name__ == "__main__":
    main()

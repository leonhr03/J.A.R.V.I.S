"""
Stimmen-Vergleich für JARVIS.
Spielt denselben Satz mit verschiedenen Stimmen ab, damit du dir die beste aussuchen kannst.

Starten:  python stimmen_test.py
Eigener Satz:  python stimmen_test.py "Öffne bitte Spotify, Sir."
"""

import asyncio
import os
import subprocess
import sys
import tempfile

import edge_tts

from jarvis import AUSSPRACHE, aussprache_anpassen

STIMMEN = [
    "de-DE-FlorianMultilingualNeural",
    "de-DE-ConradNeural",
    "de-DE-KillianNeural",
    "de-AT-JonasNeural",     # österreichisch
    "de-CH-JanNeural",       # schweizerisch
]

TEXT = ("Guten Abend, Sir. Alle Systeme laufen einwandfrei – "
        "abgesehen von Ihrem Kaffee, der ist leider kalt geworden. "
        "Soll ich Jarvis-Protokoll sieben starten?")


async def abspielen(stimme: str, text: str, ordner: str) -> None:
    datei = os.path.join(ordner, f"{stimme}.mp3")
    await edge_tts.Communicate(text, stimme).save(datei)
    subprocess.run(["afplay", datei])


def main() -> None:
    original = " ".join(sys.argv[1:]) or TEXT
    text = aussprache_anpassen(original)
    print(f"Testsatz:       {original}")
    print(f"Stimme liest:   {text}\n")
    with tempfile.TemporaryDirectory() as ordner:
        for nummer, stimme in enumerate(STIMMEN, start=1):
            print(f"{nummer}. {stimme}")
            try:
                asyncio.run(abspielen(stimme, text, ordner))
            except Exception as fehler:
                print(f"   (geht nicht: {fehler})")
    print("\nTrag deinen Favoriten in jarvis.py bei NEURAL_STIMMEN an erster Stelle ein.")
    print(f"Falsche Wörter kannst du in aussprache.txt ergänzen (aktuell {len(AUSSPRACHE)} Einträge).")


if __name__ == "__main__":
    main()

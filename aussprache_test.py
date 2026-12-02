"""
Aussprache-Tester: spielt verschiedene Schreibweisen eines Wortes nacheinander ab,
damit du hörst, welche am besten klingt. Die beste trägst du dann in aussprache.txt ein.

Bekanntes Wort testen:     python aussprache_test.py Sir
Eigene Varianten testen:   python aussprache_test.py Netflix Nettflicks Nett-Flicks Nättflix
"""

import asyncio
import os
import subprocess
import sys
import tempfile

import edge_tts

from jarvis import NEURAL_STIMMEN

# Vorschläge für schwierige Wörter
VARIANTEN = {
    "Sir": ["Söa", "Ssöa", "Söh", "Sör", "Sa", "Sir"],
    "Spotify": ["Sbottifei", "Ss-pottifei", "Sspottifei", "Spottifei", "Spotify"],
    "Steam": ["Sdiem", "Ss-tiem", "Stiem"],
    "Stark": ["Sdark", "Ss-tark", "Stark"],
    "Jarvis": ["Dschaawis", "Dschahrwiss", "Dschaarwis", "Dschawis"],
}

SATZ = "Guten Abend, {wort}. Alles bereit."


async def sprechen(text: str, datei: str) -> None:
    await edge_tts.Communicate(text, NEURAL_STIMMEN[0]).save(datei)


def main() -> None:
    if len(sys.argv) < 2:
        print(__doc__)
        print("Bekannte Wörter:", ", ".join(VARIANTEN))
        return

    wort = sys.argv[1]
    varianten = sys.argv[2:] or VARIANTEN.get(wort) or [wort]

    print(f"Stimme: {NEURAL_STIMMEN[0]}\n")
    with tempfile.TemporaryDirectory() as ordner:
        for nummer, variante in enumerate(varianten, start=1):
            satz = SATZ.format(wort=variante)
            print(f"  {nummer}. {variante:<15}  ({satz})")
            datei = os.path.join(ordner, f"{nummer}.mp3")
            try:
                asyncio.run(sprechen(satz, datei))
                subprocess.run(["afplay", datei])
            except Exception as fehler:
                print(f"     (Fehler: {fehler})")

    print(f"\nTrag deinen Favoriten in aussprache.txt ein, z. B.:  {wort} = {varianten[0]}")
    print(f"Nochmal hören: python aussprache_test.py {wort}")


if __name__ == "__main__":
    main()

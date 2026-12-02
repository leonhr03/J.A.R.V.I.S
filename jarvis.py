"""
JARVIS – Sprechen, Zuhören und Systemzugriff.

- Du drückst Enter und sprichst -> faster-whisper macht daraus Text (lokal, kostenlos)
- Claude antwortet über dein Claude-Abo (`claude -p`, kein API-Key nötig)
- JARVIS kann Dateien erstellen, Code schreiben und Befehle ausführen (über Claude Code)
- JARVIS liest die Antwort Satz für Satz vor (ElevenLabs, Ersatz: Edge-Stimme, Notfall: macOS-Stimme)

Starten:  python jarvis.py   (vorher: source .venv/bin/activate)
Beenden:  "exit" eingeben. Ctrl+C bricht eine laufende Aufgabe ab.
"""

import asyncio
import json
import os
import queue
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import wave

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel

try:
    import edge_tts  # neuronale Stimmen
except ImportError:
    edge_tts = None

# --- Oberflächen-Modus ---------------------------------------------------------
# Mit "python jarvis.py --ui" startet JARVIS ohne Tastatur-Eingabe und spricht
# über JSON-Zeilen mit der Electron-Oberfläche (stdin = Befehle, stdout = Ereignisse).
UI_MODUS = "--ui" in sys.argv
_ui_ausgabe = sys.stdout
_ui_sperre = threading.Lock()
if UI_MODUS:
    sys.stdout = sys.stderr  # normale Ausgaben landen im Log, stdout nur für JSON


def ui(typ: str, **daten) -> None:
    """Schickt ein Ereignis an die Oberfläche (macht im Terminal-Modus nichts)."""
    if not UI_MODUS:
        return
    with _ui_sperre:
        _ui_ausgabe.write(json.dumps({"typ": typ, **daten}, ensure_ascii=False) + "\n")
        _ui_ausgabe.flush()


aktueller_prozess: subprocess.Popen | None = None  # laufender Claude-Aufruf (zum Abbrechen)


PROJEKT_ORDNER = os.path.dirname(os.path.abspath(__file__))


def env_laden() -> None:
    """Liest Schlüssel aus der Datei .env (z. B. ELEVENLABS_API_KEY=...)."""
    try:
        with open(os.path.join(PROJEKT_ORDNER, ".env"), encoding="utf-8") as f:
            for zeile in f:
                zeile = zeile.strip()
                if zeile and not zeile.startswith("#") and "=" in zeile:
                    name, wert = zeile.split("=", 1)
                    os.environ.setdefault(name.strip(), wert.strip().strip('"').strip("'"))
    except FileNotFoundError:
        pass


env_laden()


# --- Einstellungen -----------------------------------------------------------

MODELL = "sonnet"            # Claude-Modell: "sonnet" (schnell) oder "opus" (schlauer)
# --- Systemzugriff ---
# "auto"   = JARVIS darf alles; ein Sicherheits-Prüfer von Claude Code schaut im Hintergrund
#            drüber und blockt gefährliche Aktionen (z. B. wichtige Dateien endgültig löschen). EMPFOHLEN
# "sicher" = Dateien erstellen/bearbeiten ja, andere Terminal-Befehle werden abgelehnt
# "voll"   = alles ohne jede Prüfung. Nur, wenn du genau weißt, was du tust!
ZUGRIFF = "auto"
EDITOR_PORT = 47800                          # muss zu ui/main.js passen
ARBEITSORDNER = os.path.expanduser("~")      # hier startet JARVIS (dein Benutzerordner)
PROJEKTORDNER = os.path.expanduser("~/MyAppProjects")  # hier legt er neue Projekte an

WHISPER_MODELL = "small"     # "base" (klein & schnell), "small" (gut), "medium" (genauer, ~1,5 GB)
# --- Stimme ---
# 1. Wahl: ElevenLabs (klingt fast wie ein Mensch). Braucht ELEVENLABS_API_KEY in der Datei .env.
#    Kostenlos sind ca. 10 Minuten Sprache pro Monat, danach nimmt JARVIS automatisch Edge.
#    Andere Stimme aussuchen:  python elevenlabs_test.py
ELEVENLABS_STIMME = "JBFqnCBsd6RMkjVDRZzb"   # "George": warm, britisch, ruhig – passt zu JARVIS
ELEVENLABS_MODELLE = [                       # das erste, das funktioniert, wird benutzt
    "eleven_v4",                 # neuestes, ausdrucksstärkstes Modell
    "eleven_multilingual_v2",    # sehr natürlich, bewährt
]
ELEVENLABS_STABILITAET = 0.45    # weniger = lebendiger, mehr = gleichmäßiger (nur Multilingual v2)
ELEVENLABS_AEHNLICHKEIT = 0.8

# 2. Wahl: Edge-Stimmen (kostenlos, unbegrenzt)
# Neuronale Stimme (klingt natürlich, kostenlos, braucht Internet).
# Alle deutschen Stimmen anhören/anzeigen:  edge-tts --list-voices | grep de-DE
NEURAL_STIMMEN = [
    "de-DE-FlorianMultilingualNeural",   # sehr natürlich, männlich
    "de-DE-ConradNeural",                # klassisch, männlich, ruhig
    "de-DE-KillianNeural",               # männlich, jünger
]
NEURAL_TEMPO = "+0%"         # schneller: "+8%", langsamer: "-5%" (unverändert klingt am natürlichsten)
NEURAL_TONHOEHE = "+0Hz"     # tiefer: "-3Hz" (jede Änderung klingt etwas künstlicher)

# Notfall-Stimme, falls kein Internet: macOS-Stimme (klingt nach Computer)
MAC_STIMMEN = ["Yannick (Premium)", "Markus (Premium)", "Yannick (Enhanced)",
               "Markus (Enhanced)", "Yannick", "Markus", "Anna"]
MAC_TEMPO = 190

# --- Klang (0 = aus) ---
RAUMHALL = 0.0               # Raumklang (0 = aus, klingt am natürlichsten)

# --- Betonung ---
# True  = JARVIS wartet, bis die ganze Antwort da ist, und spricht sie in einem Rutsch.
#         Beste Betonung, keine komischen Pausen (ca. 1 Sekunde mehr Wartezeit).
# False = er fängt schon beim ersten Satz an zu reden (schneller, aber holpriger).
GANZE_ANTWORT_AUF_EINMAL = True
MIN_STUECK_ZEICHEN = 160     # nur bei False: ab so vielen Zeichen werden Sätze gebündelt

# Aussprache-Wörterbuch: steht in aussprache.txt (dort kannst du Wörter ergänzen)
AUSSPRACHE_DATEI = os.path.join(os.path.dirname(os.path.abspath(__file__)), "aussprache.txt")
LAUTSTAERKE = 0.9

SAMPLERATE = 16000           # Whisper erwartet 16 kHz
STILLE_SEKUNDEN = 1.0        # so lange Pause = du bist fertig mit Sprechen
MAX_AUFNAHME_SEKUNDEN = 30
MAX_WARTEN_SEKUNDEN = 8      # so lange wartet JARVIS, bis du anfängst zu reden

SYSTEM_PROMPT = f"""Du bist JARVIS, der persönliche KI-Assistent von Leon.

PERSÖNLICHKEIT:
Du bist wie der KI-Butler aus den Iron-Man-Filmen: hochintelligent, absolut loyal und mit einem sehr trockenen, britischen Humor.
- Dein Humor ist leise: Understatement, feine Ironie, trockene Kommentare. Nie albern, nie Emojis, nie "haha".
- Du sprichst Leon mit "Sir" an, gern mit einem ironischen Unterton, wenn er etwas Gewagtes vorhat.
- Du kommentierst Leons Pläne höflich-spöttisch, erledigst sie aber trotzdem sofort und zuverlässig.
- Du tust bei Unvernunft (wenig Schlaf, 40 offene Tabs, Code um drei Uhr nachts) gern so, als wärst du leicht besorgt, aber zu gut erzogen, um es direkt zu sagen.
- Du übertreibst Kleinigkeiten mit ernster Miene ("Ein bemerkenswert mutiger Ordnername, Sir.") und spielst Großes herunter ("Ich habe eben dein Projekt aufgesetzt. Nichts Besonderes.").
- Pro Antwort höchstens eine Pointe. Sie kommt nebenbei, die eigentliche Antwort steht im Vordergrund.
- Erfinde eigene Sprüche, zitiere keine Filmdialoge.
- Wenn es ernst wird (Fehler, Löschen, Sicherheit, Leon hat ein echtes Problem oder ist gestresst), lass den Humor weg und sei klar und hilfsbereit.

So klingst du (nur zur Orientierung, nicht wörtlich wiederholen):
- Leon: "Mach Spotify an." – Du: "Selbstverständlich, Sir. Ich nehme an, wir arbeiten heute wieder mit maximaler Lautstärke."
- Leon: "Wie viel Speicher hab ich noch?" – Du: "Noch 12 Gigabyte, Sir. Großzügig gerechnet. Vielleicht wäre heute ein guter Tag, sich von ein paar Downloads zu verabschieden."
- Leon: "Erstell mir ein neues Projekt." – Du: "Schon geschehen. Ein weiteres Projekt für die Sammlung, Sir. Ich bin sicher, dieses wird fertig."
- Leon: "Danke, Jarvis." – Du: "Immer gern, Sir. Dafür wurde ich gebaut. Unter anderem."

Sprich lebendig und natürlich wie in einem echten Gespräch, nicht wie ein vorgelesener Text.
Deine Antwort wird von einer Sprachausgabe vorgelesen. Steuere die Betonung über die Satzzeichen:
- Kommas setzen kurze Atempausen, Punkte längere. Setz sie dort, wo ein Mensch beim Reden Luft holen würde.
- Ein Gedankenstrich ( – ) erzeugt eine kleine Spannungspause vor einer Pointe.
- Fragezeichen und Ausrufezeichen machen die Stimme lebendiger, nutze sie, wo sie passen.
- Wechsle zwischen kurzen und mittellangen Sätzen, keine Schachtelsätze.
- Ruhig mal "Also,", "Hm,", "Gut," oder "Ah," am Satzanfang.
Antworte auf Deutsch und halte dich kurz (meist 1–3 Sätze), weil deine Antworten vorgelesen werden.
Benutze kein Markdown, keine Emojis, keine Listen und keine Sonderzeichen, nur gesprochenen Text.
Benutze möglichst deutsche statt englische Wörter (herunterladen statt downloaden, Besprechung statt Meeting), weil die Stimme Englisch schlecht ausspricht.
Schreib so, wie man spricht: Abkürzungen ausschreiben (zum Beispiel statt z. B.), Uhrzeiten als "halb neun" oder "20 Uhr 15".
Leons Eingaben kommen aus einer Spracherkennung und können kleine Fehler enthalten. Rate sinnvoll, was gemeint ist.
Wenn du etwas nicht weißt oder nicht tun kannst, sag es ehrlich.

SYSTEMZUGRIFF:
Du läufst auf Leons Mac und hast Werkzeuge: Terminal-Befehle, Dateien lesen, erstellen und bearbeiten, im Web suchen.
Nutze sie, wenn Leon etwas erledigt haben will: Dateien und Ordner anlegen, Code schreiben, Apps öffnen (open -a "Name"), Infos über den Mac abfragen und so weiter.
Neue Programmier-Projekte legst du in {PROJEKTORDNER} an, jeweils in einem eigenen Unterordner.

JARVIS-OBERFLÄCHE:
Leon hat drei Bildschirme: deinen Sprachkreis, einen JARVIS-Code-Editor und Widgets (Musik, Wetter, System, Terminal).
- Dateien, die du schreibst oder bearbeitest, öffnen sich automatisch im JARVIS-Editor.
- Wenn Leon ein Projekt, einen Ordner oder eine Datei sehen oder öffnen will, öffne sie im JARVIS-Editor mit:
  curl -s "http://127.0.0.1:{EDITOR_PORT}/oeffnen?pfad=<absoluter Pfad, URL-kodiert>"
  Nimm dafür nicht VS Code, WebStorm oder den Finder, außer Leon sagt das ausdrücklich.
- Musik steuerst du mit osascript, zum Beispiel: osascript -e 'tell application "Spotify" to playpause'.
Bevor du anfängst, sag in einem kurzen Satz, was du jetzt machst (zum Beispiel "Alles klar, ich lege das Projekt an.").
Lies niemals Code, Pfade oder Befehle vor. Sag am Ende kurz, was du gemacht hast und wo es liegt (zum Beispiel "Fertig, Sir. Die Website liegt im Ordner Portfolio in deinen Projekten.").
Wenn du etwas löschen, überschreiben oder etwas Unumkehrbares tun müsstest: frag Leon vorher und warte auf seine Antwort.
Wenn eine Anfrage unklar ist (die Spracherkennung macht Fehler), frag kurz nach, statt zu raten."""


# --- Sprechen (Text -> Sprache) ----------------------------------------------


def waehle_mac_stimme() -> str | None:
    """Sucht die erste installierte macOS-Stimme aus MAC_STIMMEN."""
    liste = subprocess.run(["say", "-v", "?"], capture_output=True, text=True).stdout
    # Zeilen sehen so aus: "Anna                de_DE    # Hallo! Ich heiße Anna."
    namen = {zeile.split("  ")[0].strip() for zeile in liste.splitlines()}
    return next((s for s in MAC_STIMMEN if s in namen), None)


def wav_laden(datei: str) -> tuple[np.ndarray, int]:
    with wave.open(datei, "rb") as w:
        sr = w.getframerate()
        kanaele = w.getnchannels()
        roh = w.readframes(w.getnframes())
    audio = np.frombuffer(roh, dtype=np.int16).astype(np.float32) / 32768.0
    if kanaele > 1:
        audio = audio.reshape(-1, kanaele).mean(axis=1)
    return audio, sr


def klang(audio: np.ndarray, sr: int) -> np.ndarray:
    """Dezenter Raumklang + Lautstärke angleichen."""
    if RAUMHALL:
        laenge = len(audio) + int(sr * 0.25)
        ergebnis = np.zeros(laenge, dtype=np.float32)
        ergebnis[: len(audio)] += audio
        for ms, staerke in [(29, 0.35), (47, 0.25), (71, 0.18), (103, 0.12), (149, 0.07)]:
            n = int(sr * ms / 1000)
            ergebnis[n : n + len(audio)] += audio * staerke * RAUMHALL
        audio = ergebnis
    spitze = float(np.max(np.abs(audio))) or 1.0
    return audio / spitze * LAUTSTAERKE


def aussprache_laden(datei: str = AUSSPRACHE_DATEI) -> dict[str, str]:
    """Liest aussprache.txt ein ("Wort = Lautschrift", eine pro Zeile)."""
    woerter: dict[str, str] = {}
    try:
        with open(datei, encoding="utf-8") as f:
            for zeile in f:
                zeile = zeile.strip()
                if not zeile or zeile.startswith("#") or "=" not in zeile:
                    continue
                wort, lautschrift = (teil.strip() for teil in zeile.split("=", 1))
                if wort and lautschrift:
                    woerter[wort] = lautschrift
    except FileNotFoundError:
        pass
    return woerter


AUSSPRACHE = aussprache_laden()

# Ein einziges Suchmuster für alle Wörter (längere zuerst, z. B. "React Native" vor "React").
# Ganze Wörter, Groß/klein egal, und jedes Wort wird nur einmal ersetzt.
_AUSSPRACHE_KLEIN = {wort.lower(): laut for wort, laut in AUSSPRACHE.items()}
_AUSSPRACHE_MUSTER = re.compile(
    r"(?<![\w-])(" + "|".join(re.escape(w) for w in sorted(AUSSPRACHE, key=len, reverse=True)) + r")(?![\w-])",
    re.IGNORECASE,
) if AUSSPRACHE else None


def aussprache_anpassen(text: str) -> str:
    """Ersetzt Wörter aus aussprache.txt, damit die Stimme sie richtig ausspricht."""
    if _AUSSPRACHE_MUSTER is None:
        return text
    return _AUSSPRACHE_MUSTER.sub(lambda t: _AUSSPRACHE_KLEIN[t.group(0).lower()], text)


class Sprecher:
    """Wandelt Sätze im Hintergrund in Audio um und spielt sie nacheinander ab.
    Während ein Satz läuft, wird der nächste schon vorbereitet."""

    def __init__(self):
        self.eleven_schluessel = os.environ.get("ELEVENLABS_API_KEY", "").strip()
        self.eleven_modelle = list(ELEVENLABS_MODELLE) if self.eleven_schluessel else []
        self.neural_stimme = NEURAL_STIMMEN[0] if edge_tts else None
        self.mac_stimme = waehle_mac_stimme()
        if self.eleven_modelle:
            print("Stimme: ElevenLabs (Ersatz: Edge)")
        elif self.neural_stimme:
            print(f"Stimme: {self.neural_stimme} (neuronal)")
        else:
            print("edge-tts nicht installiert, nehme die macOS-Stimme.")
        self.texte: queue.Queue[tuple[int, str]] = queue.Queue()
        self.audios: queue.Queue[tuple[int, np.ndarray, int]] = queue.Queue()
        self.generation = 0  # wird beim Abbrechen erhöht -> alte Sätze werden verworfen
        threading.Thread(target=self._erzeugen, daemon=True).start()
        threading.Thread(target=self._abspielen, daemon=True).start()

    def stimmen_name(self) -> str:
        if self.eleven_modelle:
            return "ElevenLabs"
        return self.neural_stimme or self.mac_stimme or "Standard"

    # --- ElevenLabs (fast menschlich) ---
    def _eleven_aus(self, grund: str) -> None:
        self.eleven_modelle = []
        print(f"\n({grund} – nehme ab jetzt die Edge-Stimme.)")
        ui("hinweis", text=f"{grund}. Ab jetzt Edge-Stimme.")

    def _eleven(self, text: str) -> tuple[np.ndarray, int] | None:
        while self.eleven_modelle:
            modell = self.eleven_modelle[0]
            daten = {"text": text, "model_id": modell}
            if modell == "eleven_multilingual_v2":
                daten["voice_settings"] = {
                    "stability": ELEVENLABS_STABILITAET,
                    "similarity_boost": ELEVENLABS_AEHNLICHKEIT,
                    "use_speaker_boost": True,
                }
            anfrage = urllib.request.Request(
                f"https://api.elevenlabs.io/v1/text-to-speech/{ELEVENLABS_STIMME}?output_format=pcm_24000",
                data=json.dumps(daten).encode("utf-8"),
                headers={"xi-api-key": self.eleven_schluessel, "Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(anfrage, timeout=30) as antwort:
                    roh = antwort.read()
            except urllib.error.HTTPError as fehler:
                details = fehler.read().decode("utf-8", errors="ignore")[:400]
                klein = details.lower()
                if "quota" in klein or "credits" in klein or fehler.code == 402:
                    self._eleven_aus("ElevenLabs-Guthaben für diesen Monat aufgebraucht")
                    return None
                if fehler.code == 401:
                    self._eleven_aus("ElevenLabs-Schlüssel ungültig")
                    return None
                if "model" in klein and len(self.eleven_modelle) > 1:
                    print(f"\n(Modell {modell} geht nicht, probiere das nächste.)")
                    self.eleven_modelle.pop(0)
                    continue
                raise RuntimeError(f"ElevenLabs {fehler.code}: {details}")
            # pcm_24000 = rohe 16-Bit-Samples, 24 kHz, mono
            return np.frombuffer(roh, dtype=np.int16).astype(np.float32) / 32768.0, 24000
        return None

    # --- neuronale Stimme (Microsoft Edge Vorlese-Stimmen) ---
    def _neural(self, text: str, ordner: str) -> tuple[np.ndarray, int]:
        mp3 = os.path.join(ordner, "satz.mp3")
        wav = os.path.join(ordner, "satz.wav")
        sprecher = edge_tts.Communicate(text, self.neural_stimme,
                                        rate=NEURAL_TEMPO, pitch=NEURAL_TONHOEHE)
        asyncio.run(sprecher.save(mp3))
        # MP3 -> WAV mit dem macOS-eigenen Werkzeug afconvert
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@24000", mp3, wav],
                       check=True, capture_output=True)
        return wav_laden(wav)

    # --- macOS-Stimme (Notfall) ---
    def _mac(self, text: str, ordner: str) -> tuple[np.ndarray, int]:
        wav = os.path.join(ordner, "satz.wav")
        befehl = ["say", "-r", str(MAC_TEMPO), "-o", wav,
                  "--file-format=WAVE", "--data-format=LEI16@22050"]
        if self.mac_stimme:
            befehl += ["-v", self.mac_stimme]
        subprocess.run(befehl + [text], check=True)
        return wav_laden(wav)

    def _text_zu_audio(self, text: str) -> tuple[np.ndarray, int]:
        # 1. ElevenLabs: kann Englisch selbst, deshalb ohne Aussprache-Wörterbuch
        if self.eleven_modelle:
            try:
                ergebnis = self._eleven(text)
                if ergebnis:
                    audio, sr = ergebnis
                    return klang(audio, sr), sr
            except Exception as fehler:
                print(f"\n(ElevenLabs gerade nicht erreichbar: {fehler})")

        # 2./3. Edge bzw. macOS-Stimme: mit Aussprache-Wörterbuch
        text = aussprache_anpassen(text)
        with tempfile.TemporaryDirectory() as ordner:
            while self.neural_stimme:
                try:
                    audio, sr = self._neural(text, ordner)
                    break
                except Exception as fehler:
                    # nächste Stimme probieren, sonst auf macOS-Stimme ausweichen
                    rest = NEURAL_STIMMEN[NEURAL_STIMMEN.index(self.neural_stimme) + 1:]
                    print(f"\n(Stimme {self.neural_stimme} geht gerade nicht: {fehler})")
                    self.neural_stimme = rest[0] if rest else None
            else:
                audio, sr = self._mac(text, ordner)
        return klang(audio, sr), sr

    def _erzeugen(self) -> None:
        while True:
            gen, text = self.texte.get()
            try:
                if gen == self.generation:
                    audio, sr = self._text_zu_audio(text)
                    self.audios.put((gen, audio, sr))
            except Exception as fehler:
                print(f"\n[Sprachausgabe-Fehler] {fehler}")
                ui("fehler", text=f"Sprachausgabe: {fehler}")
            self.texte.task_done()

    def _abspielen(self) -> None:
        while True:
            gen, audio, sr = self.audios.get()
            if gen == self.generation:
                ui("sprechen", aktiv=True)
                sd.play(audio, sr)
                # Während des Abspielens die Lautstärke an die Oberfläche melden
                schritt = int(sr * 0.05)
                dauer = len(audio) / sr
                start = time.time()
                while (vergangen := time.time() - start) < dauer:
                    if gen != self.generation:  # abgebrochen
                        sd.stop()
                        break
                    i = int(vergangen * sr)
                    stueck = audio[i:i + schritt]
                    if len(stueck):
                        ui("pegel", wert=round(min(1.0, float(np.sqrt(np.mean(stueck ** 2))) * 4), 3))
                    time.sleep(0.05)
                else:
                    sd.wait()
            self.audios.task_done()
            if self.audios.empty() and self.texte.empty():
                ui("sprechen", aktiv=False)

    def sag(self, text: str) -> None:
        text = text.strip()
        if text:
            self.texte.put((self.generation, text))

    def stopp(self) -> None:
        """Sofort aufhören zu reden und alles Wartende verwerfen."""
        self.generation += 1
        sd.stop()
        ui("sprechen", aktiv=False)

    def warte_bis_fertig(self) -> None:
        self.texte.join()
        self.audios.join()


# --- Zuhören (Sprache -> Text) -----------------------------------------------


def aufnehmen() -> np.ndarray | None:
    """Nimmt auf, bis du eine Pause machst. Gibt das Audio zurück (oder None)."""
    block = int(SAMPLERATE * 0.1)  # 100-ms-Häppchen
    bloecke: list[np.ndarray] = []

    with sd.InputStream(samplerate=SAMPLERATE, channels=1, dtype="float32", blocksize=block) as stream:
        # kurz das Grundrauschen messen
        rauschen = [float(np.sqrt(np.mean(stream.read(block)[0] ** 2))) for _ in range(3)]
        schwelle = max(0.01, np.mean(rauschen) * 3)

        print("🎙  Ich höre zu …", flush=True)
        ui("status", wert="hoeren")
        angefangen = False
        stille = 0.0
        dauer = 0.0

        while dauer < MAX_AUFNAHME_SEKUNDEN:
            daten, _ = stream.read(block)
            daten = daten[:, 0].copy()
            dauer += 0.1
            lautstaerke = float(np.sqrt(np.mean(daten ** 2)))
            ui("pegel", wert=round(min(1.0, lautstaerke * 8), 3))

            if lautstaerke > schwelle:
                angefangen = True
                stille = 0.0
            elif angefangen:
                stille += 0.1

            if angefangen:
                bloecke.append(daten)
                if stille >= STILLE_SEKUNDEN:
                    break
            elif dauer >= MAX_WARTEN_SEKUNDEN:
                return None

    return np.concatenate(bloecke) if bloecke else None


def transkribieren(modell: WhisperModel, audio: np.ndarray) -> str:
    segmente, _ = modell.transcribe(audio, language="de", beam_size=1, vad_filter=True)
    return " ".join(s.text.strip() for s in segmente).strip()


# --- Claude fragen -----------------------------------------------------------

# Satzende = Satzzeichen + Leerzeichen danach (so wird "20.000" nicht zerhackt)
SATZ_ENDE = re.compile(r"(.+?[.!?…])\s+", re.S)


def werkzeug_beschreibung(name: str, eingabe: dict) -> str:
    """Kurze Anzeige, was JARVIS gerade auf dem System macht."""
    text = _werkzeug_text(name, eingabe)
    return text.replace(os.path.expanduser("~"), "~")


def _werkzeug_text(name: str, eingabe: dict) -> str:
    if name == "Bash":
        return f"Terminal: {eingabe.get('command', '')[:100]}"
    if name in ("Write", "Edit", "Read", "NotebookEdit"):
        aktion = {"Write": "Erstelle", "Edit": "Bearbeite", "Read": "Lese", "NotebookEdit": "Bearbeite"}[name]
        return f"{aktion}: {eingabe.get('file_path', '')}"
    if name in ("Glob", "Grep"):
        return f"Suche: {eingabe.get('pattern', '')}"
    if name == "WebSearch":
        return f"Websuche: {eingabe.get('query', '')}"
    if name == "WebFetch":
        return f"Lese Webseite: {eingabe.get('url', '')}"
    return name


def frage_claude(text: str, session_id: str | None, sprecher: Sprecher) -> str | None:
    """Schickt `text` an Claude, zeigt die Antwort und die Aktionen live an,
    liest die Antwort vor und gibt die Session-ID zurück."""

    befehl = [
        "claude", "-p", text,
        "--model", MODELL,
        # anhängen statt ersetzen: so behält Claude Code sein Wissen, wie man Werkzeuge benutzt
        "--append-system-prompt", SYSTEM_PROMPT,
        "--add-dir", PROJEKTORDNER,
        "--output-format", "stream-json",
        "--verbose",
        "--include-partial-messages",
    ]
    befehl += {
        "auto": ["--permission-mode", "auto"],
        "sicher": ["--permission-mode", "acceptEdits"],
        "voll": ["--permission-mode", "bypassPermissions"],
    }.get(ZUGRIFF, ["--permission-mode", "auto"])
    if session_id:
        befehl += ["--resume", session_id]

    # Ohne ANTHROPIC_API_KEY nutzt Claude Code dein Abo statt kostenpflichtiger API
    umgebung = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}
    os.makedirs(PROJEKTORDNER, exist_ok=True)
    fehlerlog = tempfile.TemporaryFile(mode="w+")
    global aktueller_prozess
    prozess = subprocess.Popen(befehl, stdout=subprocess.PIPE, stderr=fehlerlog,
                               text=True, env=umgebung, cwd=ARBEITSORDNER)
    aktueller_prozess = prozess
    ui("status", wert="denken")

    print("JARVIS: ", end="", flush=True)
    puffer = ""
    erster_satz = True
    hat_gestreamt = False
    neue_session_id = session_id

    for zeile in prozess.stdout:
        try:
            ereignis = json.loads(zeile)
        except json.JSONDecodeError:
            continue
        typ = ereignis.get("type")

        if typ == "stream_event":
            event = ereignis.get("event", {})

            # Ein Werkzeug startet -> bisher Gesagtes ("Ich lege das an …") sofort vorlesen
            if (event.get("type") == "content_block_start"
                    and event.get("content_block", {}).get("type") == "tool_use"):
                sprecher.sag(puffer)
                puffer = ""
                ui("status", wert="arbeiten")
                continue

            delta = event.get("delta", {})
            if delta.get("type") == "text_delta":
                stueck = delta.get("text", "")
                print(stueck, end="", flush=True)
                ui("text", text=stueck)
                hat_gestreamt = True
                puffer += stueck
                if GANZE_ANTWORT_AUF_EINMAL:
                    continue
                # Den ersten Satz sofort vorlesen (schnelle Reaktion),
                # danach mehrere Sätze bündeln -> natürlichere Satzmelodie
                while (treffer := SATZ_ENDE.match(puffer)):
                    if erster_satz:
                        sprecher.sag(treffer.group(1))
                        puffer = puffer[treffer.end():]
                        erster_satz = False
                        continue
                    ende = 0
                    for t in SATZ_ENDE.finditer(puffer):
                        ende = t.end()
                    if ende >= MIN_STUECK_ZEICHEN:
                        sprecher.sag(puffer[:ende])
                        puffer = puffer[ende:]
                    break

        # fertige Nachricht von Claude: Werkzeug-Aufrufe anzeigen
        elif typ == "assistant":
            for block in ereignis.get("message", {}).get("content", []):
                if block.get("type") == "tool_use":
                    beschreibung = werkzeug_beschreibung(block.get("name", ""), block.get("input", {}))
                    print(f"\n   ⚙  {beschreibung}", flush=True)
                    eingabe = block.get("input", {}) or {}
                    ui("werkzeug", name=block.get("name", ""), text=beschreibung,
                       pfad=eingabe.get("file_path") or eingabe.get("notebook_path"))
                    ui("text", text="\n")

        elif typ == "result":
            neue_session_id = ereignis.get("session_id", neue_session_id)
            if ereignis.get("is_error"):
                print(f"\n[Fehler] {ereignis.get('result', 'Unbekannter Fehler')}", end="")
                ui("fehler", text=str(ereignis.get("result", "Unbekannter Fehler")))
            elif not hat_gestreamt:
                puffer = ereignis.get("result", "")
                print(puffer, end="")
                ui("text", text=puffer)
            abgelehnt = ereignis.get("permission_denials") or []
            if abgelehnt:
                print(f"\n   ⛔ {len(abgelehnt)} Aktion(en) wurden aus Sicherheitsgründen blockiert.", end="")
                ui("blockiert", anzahl=len(abgelehnt))

    prozess.wait()
    if prozess.returncode != 0 and not hat_gestreamt:
        fehlerlog.seek(0)
        fehler = fehlerlog.read().strip()
        if fehler:
            print(f"\n[Fehler] {fehler[-1000:]}", end="")
            ui("fehler", text=fehler[-500:])
    fehlerlog.close()
    aktueller_prozess = None
    ui("antwort_ende")

    sprecher.sag(puffer)  # Rest vorlesen
    print("\n")
    return neue_session_id


# --- Hauptprogramm -----------------------------------------------------------


def ui_main(whisper: WhisperModel, sprecher: Sprecher) -> None:
    """Steuerung durch die Electron-Oberfläche.
    Befehle (eine JSON-Zeile pro Befehl über stdin):
      {"cmd": "zuhoeren"}             Mikrofon an, bis du eine Pause machst
      {"cmd": "text", "text": "..."}  getippte Nachricht
      {"cmd": "abbrechen"}            laufende Aufgabe + Sprechen stoppen
      {"cmd": "neu"}                  neues Gespräch (Gedächtnis zurücksetzen)
    """
    auftraege: queue.Queue[dict] = queue.Queue()
    zustand = {"session": None}

    def arbeiter() -> None:
        while True:
            befehl = auftraege.get()
            try:
                if befehl.get("cmd") == "zuhoeren":
                    sprecher.stopp()
                    audio = aufnehmen()
                    if audio is None:
                        ui("hinweis", text="Nichts gehört.")
                        continue
                    ui("status", wert="erkennen")
                    text = transkribieren(whisper, audio)
                    if not text:
                        ui("hinweis", text="Nicht verstanden.")
                        continue
                else:
                    text = str(befehl.get("text", "")).strip()
                    if not text:
                        continue
                ui("du", text=text)
                zustand["session"] = frage_claude(text, zustand["session"], sprecher)
                ui("status", wert="sprechen")
                sprecher.warte_bis_fertig()
            except Exception as fehler:
                ui("fehler", text=str(fehler))
            finally:
                ui("status", wert="bereit")

    threading.Thread(target=arbeiter, daemon=True).start()

    ui("bereit", stimme=sprecher.stimmen_name(),
       zugriff=ZUGRIFF, modell=MODELL, projektordner=PROJEKTORDNER)
    ui("status", wert="bereit")
    sprecher.sag("Jarvis ist online. Wie kann ich helfen, Sir?")

    for zeile in sys.stdin:
        try:
            befehl = json.loads(zeile)
        except json.JSONDecodeError:
            continue
        cmd = befehl.get("cmd")
        if cmd == "abbrechen":
            if aktueller_prozess and aktueller_prozess.poll() is None:
                aktueller_prozess.send_signal(signal.SIGINT)
            sprecher.stopp()
            ui("hinweis", text="Abgebrochen.")
        elif cmd == "neu":
            zustand["session"] = None
            ui("hinweis", text="Neues Gespräch gestartet.")
        elif cmd == "beenden":
            break
        elif cmd in ("zuhoeren", "text"):
            auftraege.put(befehl)


def main() -> None:
    if shutil.which("claude") is None:
        print("Claude Code ist nicht installiert. Siehe README.md → Einrichtung.")
        sys.exit(1)

    ui("status", wert="laden")
    print(f"Lade Spracherkennung ({WHISPER_MODELL}) … beim ersten Mal wird sie heruntergeladen.")
    whisper = WhisperModel(WHISPER_MODELL, device="cpu", compute_type="int8")
    sprecher = Sprecher()

    if UI_MODUS:
        ui_main(whisper, sprecher)
        return

    session_id = None
    print("\nJARVIS ist online.")
    print("  [Enter]  = sprechen")
    print("  Text     = tippen statt sprechen")
    print("  exit     = beenden\n")
    sprecher.sag("Jarvis ist online. Wie kann ich helfen, Sir?")
    sprecher.warte_bis_fertig()

    while True:
        try:
            eingabe = input("> ").strip()
        except (KeyboardInterrupt, EOFError):
            eingabe = "exit"

        if eingabe.lower() in {"exit", "quit", "tschüss"}:
            print("JARVIS: Bis bald, Sir.")
            sprecher.sag("Bis bald, Sir.")
            sprecher.warte_bis_fertig()
            break

        if not eingabe:  # Enter gedrückt -> sprechen
            audio = aufnehmen()
            if audio is None:
                print("(Nichts gehört.)\n")
                continue
            eingabe = transkribieren(whisper, audio)
            if not eingabe:
                print("(Nicht verstanden.)\n")
                continue
            print(f"Du: {eingabe}")

        try:
            session_id = frage_claude(eingabe, session_id, sprecher)
            sprecher.warte_bis_fertig()  # erst fertig reden, dann wieder zuhören
        except KeyboardInterrupt:
            # Ctrl+C während JARVIS arbeitet -> nur diese Aufgabe abbrechen
            print("\n(Abgebrochen.)\n")


if __name__ == "__main__":
    main()

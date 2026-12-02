# JARVIS

Ein eigener Sprachassistent im Stil von Iron Man, mit Claude als Gehirn.
JARVIS nutzt dein **Claude-Abo** über Claude Code (`claude -p`). Du brauchst keinen API-Key und musst keine Tokens kaufen.

## Fahrplan

- [x] **Schritt 1:** Text-Chat mit Claude im Terminal
- [x] **Schritt 2:** JARVIS spricht (natürliche neuronale Stimme über edge-tts, Satz für Satz)
- [x] **Schritt 3:** JARVIS hört zu (faster-whisper, lokal)
- [ ] **Schritt 4:** Wake Word „Hey Jarvis“ (openWakeWord)
- [x] **Schritt 5:** Systemzugriff: Dateien erstellen, Code schreiben, Apps öffnen, Befehle ausführen

## Einrichtung (Mac, einmalig)

1. **Claude Code installieren und einloggen** (falls noch nicht passiert):
   ```bash
   npm install -g @anthropic-ai/claude-code
   claude          # mit Claude-Konto einloggen, dann /exit
   ```
2. **Python-Umgebung und Pakete:**
   ```bash
   cd ~/MyAppProjects/jarvis
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```
3. **Mikrofon erlauben:** Beim ersten Zuhören fragt macOS, ob das Terminal das Mikrofon benutzen darf → Erlauben.
   Falls nicht: Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon → Terminal einschalten.

## Starten

```bash
cd ~/MyAppProjects/jarvis
source .venv/bin/activate
python jarvis.py
```

- **Enter** drücken und sprechen. Wenn du ca. 1 Sekunde Pause machst, schickt JARVIS ab.
- Oder einfach Text eintippen.

## Anpassen (oben in `jarvis.py`)

| Einstellung | Bedeutung |
|---|---|
| `NEURAL_STIMMEN` | neuronale Stimmen, die erste wird benutzt. Alle deutschen anzeigen: `edge-tts --list-voices \| grep de-DE` |
| `NEURAL_TEMPO` | Sprechtempo, z. B. `"+10%"` oder `"-5%"` |
| `NEURAL_TONHOEHE` | Tonhöhe, z. B. `"-6Hz"` (tiefer) |
| `RAUMHALL` | Raumklang (Standard 0 = aus, klingt am natürlichsten) |
| `GANZE_ANTWORT_AUF_EINMAL` | `True` = ganze Antwort in einem Rutsch sprechen (beste Betonung), `False` = schon beim ersten Satz loslegen |
| `MIN_STUECK_ZEICHEN` | ab wie vielen Zeichen Sätze gebündelt vorgelesen werden (größer = natürlicher, aber minimal mehr Wartezeit) |
| `WHISPER_MODELL` | `base` = klein/schnell, `small` = gut (Standard), `medium` = genauer, aber ~1,5 GB |
| `STILLE_SEKUNDEN` | wie lange Pause, bis JARVIS denkt, dass du fertig bist |

**Stimmen vergleichen:** `python stimmen_test.py` spielt denselben Satz mit mehreren Stimmen ab.

**Einzelne Stimme anhören:**
```bash
edge-tts --voice de-DE-ConradNeural --text "Guten Abend, Sir. Alle Systeme laufen." --write-media test.mp3 && afplay test.mp3
```

> Die neuronalen Stimmen kommen von Microsofts kostenlosem Vorlese-Dienst (den auch der Edge-Browser nutzt). Das ist kein offizielles Angebot für eigene Apps und kann sich irgendwann ändern. Ohne Internet nimmt JARVIS automatisch die macOS-Stimme.

## Aussprache verbessern

Englische Wörter spricht die deutsche Stimme oft falsch. In **`aussprache.txt`** steht ein Wörterbuch (z. B. `Spotify = Spottifei`), das vor dem Vorlesen angewendet wird.

- Neues Wort: einfach eine Zeile `Wort = Lautschrift` ergänzen
- Varianten vergleichen: `python aussprache_test.py Sir` spielt mehrere Schreibweisen nacheinander ab
- Ganzen Satz testen: `python stimmen_test.py "Öffne bitte Spotify, Sir."` – zeigt an, was die Stimme liest, und spielt es ab

## Systemzugriff

JARVIS benutzt die Werkzeuge von Claude Code: Terminal-Befehle, Dateien lesen/erstellen/bearbeiten, Websuche.
Was er gerade tut, siehst du im Terminal mit ⚙ davor. **Ctrl+C** bricht eine laufende Aufgabe ab.

Oben in `jarvis.py`:

| Einstellung | Bedeutung |
|---|---|
| `ZUGRIFF = "auto"` | Empfohlen. Alles erlaubt, ein Sicherheits-Prüfer blockt gefährliche Aktionen |
| `ZUGRIFF = "sicher"` | Nur Dateien erstellen/bearbeiten, andere Befehle werden abgelehnt |
| `ZUGRIFF = "voll"` | Alles ohne Prüfung – nicht empfohlen, Spracherkennung kann sich verhören! |
| `PROJEKTORDNER` | Hier legt JARVIS neue Projekte an (Standard: `~/MyAppProjects`) |

Beispiele:
- „Erstell mir eine Website für den Fanfarenzug.“
- „Öffne Spotify.“
- „Wie viel Speicherplatz ist auf meinem Mac noch frei?“
- „Schreib ein Python-Skript, das meine Downloads nach Dateityp sortiert.“

## Oberfläche (HUD)

Die Electron-App liegt im Ordner `ui/`. Sie startet JARVIS automatisch im Hintergrund.

```bash
cd ~/MyAppProjects/jarvis/ui
npm install      # nur beim ersten Mal
npm start
```

Oder im Finder auf **`ui/JARVIS starten.command`** doppelklicken.

- **Leertaste** oder Klick auf den Reaktor: sprechen
- **Esc**: laufende Aufgabe und Sprechen abbrechen
- Unten tippen geht auch
- Farben: Cyan = bereit/spricht, Bernstein = arbeitet am System, Rot = Fehler

## Menschliche Stimme mit ElevenLabs

1. Kostenlosen Account auf **elevenlabs.io** anlegen
2. Profil → **API Keys** → neuen Schlüssel erstellen (Berechtigung „Text to Speech“ und „Voices“ lesen)
3. Im JARVIS-Ordner:
   ```bash
   cp .env.example .env
   open -e .env      # Schlüssel einfügen, speichern
   ```
4. Testen: `python elevenlabs_test.py` listet deine Stimmen, `python elevenlabs_test.py <id>` spielt eine ab
5. JARVIS neu starten

Kostenlos gibt es ca. 10 Minuten Sprache pro Monat. Ist das Guthaben aufgebraucht, nimmt JARVIS automatisch wieder die Edge-Stimme.
Das Aussprache-Wörterbuch wird bei ElevenLabs nicht gebraucht (englische Wörter kann es selbst).

## Drei Fenster (Sprachkreis, Code-Editor, Widgets)

Beim Start öffnet JARVIS drei Fenster:

| Fenster | Bildschirm | Inhalt |
|---|---|---|
| Sprachkreis | Hauptbildschirm (der mit der Menüleiste) | Reaktor, Gespräch, Aktivität |
| Code-Editor | 2. Bildschirm | Monaco-Editor im JARVIS-Stil, Dateibaum, Dateien, die JARVIS schreibt, öffnen sich automatisch |
| Widgets | 3. Bildschirm | Musik (Spotify/Apple Musik), Wetter, Systemverlauf, Terminal |

- Mit 2 Bildschirmen teilen sich Editor und Widgets den zweiten, mit 1 Bildschirm liegen sie hinter dem Sprachkreis.
- Menü **Fenster → Fenster neu anordnen** (⌘⇧A) verteilt alles neu, z. B. nach dem Anstecken eines Bildschirms (passiert auch automatisch).
- ⌘1 / ⌘2 / ⌘3 holen Sprachkreis, Editor bzw. Widgets nach vorne.
- Im Editor: ⌘S speichern, ⌘W Tab schließen.
- JARVIS öffnet Projekte im Editor, wenn du z. B. sagst: „Öffne mein Projekt Spawn im Editor.“
- Musik-Widget: Beim ersten Mal fragt macOS, ob JARVIS (Electron) Spotify/Musik steuern darf → Erlauben.
- Wetter: oben im Widget auf „Ort ändern“ klicken und deine Stadt eintragen.

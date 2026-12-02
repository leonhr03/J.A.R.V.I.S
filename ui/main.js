// JARVIS HUD – Electron-Hauptprozess
//
// Drei Fenster:
//   1. Hauptfenster (Sprachkreis)  -> immer auf dem Hauptbildschirm
//   2. Code-Editor                 -> zweiter Bildschirm
//   3. Widgets (Musik, Terminal …) -> dritter Bildschirm
// Bei weniger Bildschirmen teilen sich Editor und Widgets den Platz.

const { app, BrowserWindow, ipcMain, screen, dialog, shell, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const readline = require("readline");
const { spawn, execFile } = require("child_process");

// Gebaute App: das Projekt liegt fest in ~/MyAppProjects/jarvis. Im Entwicklungsmodus ein Ordner höher.
const PROJEKT = app.isPackaged
  ? path.join(os.homedir(), "MyAppProjects", "jarvis")
  : path.join(__dirname, "..");
const HOME = os.homedir();
const EDITOR_PORT = 47800; // JARVIS öffnet Projekte über http://127.0.0.1:47800/oeffnen?pfad=...

let python = null;
let systemTimer = null;
let musikTimer = null;
let projektordner = path.join(HOME, "MyAppProjects");
let aktuellesProjekt = null;
let projektBeobachter = null;

const fenster = { haupt: null, editor: null, widgets: null };

// --- Hilfen -----------------------------------------------------------------

function alleFenster() {
  return Object.values(fenster).filter((f) => f && !f.isDestroyed());
}

function senden(kanal, daten) {
  for (const f of alleFenster()) f.webContents.send(kanal, daten);
}

function sendenAn(name, kanal, daten) {
  const f = fenster[name];
  if (f && !f.isDestroyed()) f.webContents.send(kanal, daten);
}

function pythonPfad() {
  const venv = path.join(PROJEKT, ".venv", "bin", "python");
  return fs.existsSync(venv) ? venv : "python3";
}

function erweiterterPfad() {
  const extra = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(HOME, ".npm-global", "bin"),
    path.join(HOME, ".local", "bin"),
    path.join(HOME, ".claude", "local"),
  ];
  return [...extra, process.env.PATH || ""].join(":");
}

// Nur Dateien im Benutzerordner dürfen gelesen/geschrieben werden
function sichererPfad(p) {
  if (typeof p !== "string" || !p) return null;
  const voll = path.resolve(p.replace(/^~(?=$|\/)/, HOME));
  return voll === HOME || voll.startsWith(HOME + path.sep) ? voll : null;
}

// --- Python-Backend ---------------------------------------------------------

function starteJarvis() {
  if (python) return;
  python = spawn(pythonPfad(), ["-u", path.join(PROJEKT, "jarvis.py"), "--ui"], {
    cwd: PROJEKT,
    env: { ...process.env, PATH: erweiterterPfad(), PYTHONUNBUFFERED: "1" },
  });

  readline.createInterface({ input: python.stdout }).on("line", (zeile) => {
    let ereignis;
    try {
      ereignis = JSON.parse(zeile);
    } catch {
      senden("log", zeile);
      return;
    }
    jarvisEreignis(ereignis);
    senden("jarvis", ereignis);
  });
  readline.createInterface({ input: python.stderr }).on("line", (zeile) => senden("log", zeile));

  python.on("error", (fehler) => {
    senden("jarvis", { typ: "beendet", text: `Python konnte nicht starten: ${fehler.message}` });
    python = null;
  });
  python.on("exit", (code) => {
    senden("jarvis", { typ: "beendet", text: `Backend beendet (Code ${code}).` });
    python = null;
  });
}

function stoppeJarvis() {
  if (!python) return;
  try {
    python.stdin.write(JSON.stringify({ cmd: "beenden" }) + "\n");
  } catch {}
  const p = python;
  setTimeout(() => p.kill(), 800);
  python = null;
}

// Reagiert auf JARVIS-Ereignisse, z. B. Datei erstellt -> im Editor zeigen
function jarvisEreignis(e) {
  if (e.typ === "bereit" && e.projektordner) projektordner = e.projektordner;
  if (e.typ === "werkzeug" && e.pfad && (e.name === "Write" || e.name === "Edit")) {
    const datei = sichererPfad(e.pfad);
    if (datei) dateiImEditorZeigen(datei, { vonJarvis: true });
  }
}

ipcMain.on("befehl", (_e, befehl) => {
  if (befehl && befehl.cmd === "neustart") {
    stoppeJarvis();
    setTimeout(starteJarvis, 1000);
    return;
  }
  if (python && python.stdin.writable) python.stdin.write(JSON.stringify(befehl) + "\n");
});

// --- Editor: Projekte & Dateien ---------------------------------------------

function projektVon(datei) {
  // Datei in ~/MyAppProjects/<projekt>/... -> Projekt = ~/MyAppProjects/<projekt>
  const rel = path.relative(projektordner, datei);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    const erster = rel.split(path.sep)[0];
    const kandidat = path.join(projektordner, erster);
    if (fs.existsSync(kandidat) && fs.statSync(kandidat).isDirectory()) return kandidat;
  }
  return path.dirname(datei);
}

function projektOeffnen(ordner) {
  if (!ordner || aktuellesProjekt === ordner) {
    sendenAn("editor", "editor", { typ: "projekt", pfad: ordner });
    return;
  }
  aktuellesProjekt = ordner;
  if (projektBeobachter) projektBeobachter.close();
  try {
    let zeitgeber = null;
    const geaendert = new Set();
    projektBeobachter = fs.watch(ordner, { recursive: true }, (_art, datei) => {
      if (!datei || /(^|\/)(node_modules|\.git|\.venv|__pycache__)(\/|$)/.test(datei)) return;
      geaendert.add(path.join(ordner, datei));
      clearTimeout(zeitgeber);
      zeitgeber = setTimeout(() => {
        sendenAn("editor", "editor", { typ: "geaendert", pfade: [...geaendert] });
        geaendert.clear();
      }, 250);
    });
  } catch {
    projektBeobachter = null;
  }
  sendenAn("editor", "editor", { typ: "projekt", pfad: ordner });
}

function dateiImEditorZeigen(ziel, { vonJarvis = false } = {}) {
  let stat;
  try {
    stat = fs.statSync(ziel);
  } catch {
    return false;
  }
  if (stat.isDirectory()) {
    projektOeffnen(ziel);
  } else {
    projektOeffnen(projektVon(ziel));
    sendenAn("editor", "editor", { typ: "datei", pfad: ziel, vonJarvis });
  }
  return true;
}

const VERSTECKT = new Set([".DS_Store", "node_modules", ".git", ".venv", "__pycache__", ".next", "dist", "build"]);

ipcMain.handle("ordner-lesen", (_e, ordner) => {
  const voll = sichererPfad(ordner);
  if (!voll) return [];
  try {
    return fs
      .readdirSync(voll, { withFileTypes: true })
      .filter((d) => !VERSTECKT.has(d.name))
      .map((d) => ({ name: d.name, pfad: path.join(voll, d.name), ordner: d.isDirectory() }))
      .sort((a, b) => (a.ordner === b.ordner ? a.name.localeCompare(b.name, "de") : a.ordner ? -1 : 1));
  } catch {
    return [];
  }
});

ipcMain.handle("datei-lesen", (_e, datei) => {
  const voll = sichererPfad(datei);
  if (!voll) return { fehler: "Kein Zugriff auf diesen Pfad." };
  try {
    const stat = fs.statSync(voll);
    if (stat.size > 3 * 1024 * 1024) return { fehler: "Datei ist zu groß für den Editor (über 3 MB)." };
    const puffer = fs.readFileSync(voll);
    if (puffer.subarray(0, 8000).includes(0)) return { fehler: "Das ist keine Textdatei." };
    return { inhalt: puffer.toString("utf8") };
  } catch (fehler) {
    return { fehler: fehler.message };
  }
});

ipcMain.handle("datei-schreiben", (_e, datei, inhalt) => {
  const voll = sichererPfad(datei);
  if (!voll) return { fehler: "Kein Zugriff auf diesen Pfad." };
  try {
    fs.writeFileSync(voll, inhalt, "utf8");
    return { ok: true };
  } catch (fehler) {
    return { fehler: fehler.message };
  }
});

ipcMain.handle("projekt-waehlen", async () => {
  const ergebnis = await dialog.showOpenDialog(fenster.editor, {
    defaultPath: projektordner,
    properties: ["openDirectory"],
  });
  if (!ergebnis.canceled && ergebnis.filePaths[0]) projektOeffnen(ergebnis.filePaths[0]);
});

ipcMain.handle("im-finder-zeigen", (_e, p) => {
  const voll = sichererPfad(p);
  if (voll) shell.showItemInFolder(voll);
});

ipcMain.handle("editor-start", () => ({ projekt: aktuellesProjekt, projektordner }));

// Lokaler Mini-Server, damit JARVIS (Claude Code) Projekte im Editor öffnen kann:
//   curl -s "http://127.0.0.1:47800/oeffnen?pfad=/Users/leon/MyAppProjects/website"
function starteEditorServer() {
  const server = http.createServer((anfrage, antwort) => {
    const url = new URL(anfrage.url, `http://127.0.0.1:${EDITOR_PORT}`);
    if (url.pathname === "/oeffnen") {
      const ziel = sichererPfad(url.searchParams.get("pfad"));
      const ok = ziel && dateiImEditorZeigen(ziel);
      if (ok && fenster.editor) fenster.editor.showInactive();
      antwort.writeHead(ok ? 200 : 404, { "Content-Type": "text/plain; charset=utf-8" });
      antwort.end(ok ? "Im JARVIS-Editor geöffnet.\n" : "Pfad nicht gefunden oder nicht erlaubt.\n");
      return;
    }
    antwort.writeHead(404);
    antwort.end();
  });
  server.on("error", (fehler) => senden("log", `Editor-Server: ${fehler.message}`));
  server.listen(EDITOR_PORT, "127.0.0.1");
}

// --- Widgets: Terminal ------------------------------------------------------

const terminal = { cwd: HOME, prozess: null };

ipcMain.handle("terminal-start", () => ({ cwd: terminal.cwd.replace(HOME, "~") }));

ipcMain.on("terminal-befehl", (_e, befehl) => {
  befehl = String(befehl || "").trim();
  if (!befehl) return;
  const melden = (daten) => sendenAn("widgets", "terminal", daten);

  // "cd" selbst behandeln, damit der Ordner erhalten bleibt
  const cd = befehl.match(/^cd(?:\s+(.+))?$/);
  if (cd) {
    const ziel = (cd[1] || "~").trim().replace(/^["']|["']$/g, "");
    const neu = path.resolve(terminal.cwd, ziel.replace(/^~(?=$|\/)/, HOME));
    if (fs.existsSync(neu) && fs.statSync(neu).isDirectory()) {
      terminal.cwd = neu;
      melden({ typ: "ende", code: 0, cwd: neu.replace(HOME, "~") });
    } else {
      melden({ typ: "ausgabe", text: `cd: Ordner nicht gefunden: ${ziel}\n`, fehler: true });
      melden({ typ: "ende", code: 1, cwd: terminal.cwd.replace(HOME, "~") });
    }
    return;
  }
  if (befehl === "clear") {
    melden({ typ: "leeren" });
    melden({ typ: "ende", code: 0, cwd: terminal.cwd.replace(HOME, "~") });
    return;
  }

  if (terminal.prozess) terminal.prozess.kill("SIGINT");
  const p = spawn("/bin/zsh", ["-lc", befehl], {
    cwd: terminal.cwd,
    env: { ...process.env, PATH: erweiterterPfad(), TERM: "dumb", CLICOLOR: "0" },
  });
  terminal.prozess = p;
  p.stdout.on("data", (d) => melden({ typ: "ausgabe", text: d.toString() }));
  p.stderr.on("data", (d) => melden({ typ: "ausgabe", text: d.toString(), fehler: true }));
  p.on("close", (code) => {
    if (terminal.prozess === p) terminal.prozess = null;
    melden({ typ: "ende", code, cwd: terminal.cwd.replace(HOME, "~") });
  });
  p.on("error", (fehler) => melden({ typ: "ausgabe", text: fehler.message + "\n", fehler: true }));
});

ipcMain.on("terminal-abbrechen", () => {
  if (terminal.prozess) terminal.prozess.kill("SIGINT");
});

// --- Widgets: Musik (Spotify oder Apple Music) ------------------------------

function osascript(skript) {
  return new Promise((resolve) => {
    execFile("osascript", ["-e", skript], { timeout: 3000 }, (fehler, ausgabe) =>
      resolve(fehler ? null : ausgabe.trim())
    );
  });
}

async function musikStatus() {
  // "is running" startet die App nicht
  for (const player of ["Spotify", "Music"]) {
    const laeuft = await osascript(`application "${player}" is running`);
    if (laeuft !== "true") continue;
    const kunst = player === "Spotify" ? ` & "||" & (artwork url of current track)` : ` & "||" & ""`;
    const daten = await osascript(
      `tell application "${player}"
        if player state is stopped then return "stopped"
        return (player state as string) & "||" & (name of current track) & "||" & (artist of current track) & "||" & (album of current track) & "||" & (duration of current track) & "||" & (player position) & "||" & (sound volume)${kunst}
      end tell`
    );
    if (!daten) continue;
    if (daten === "stopped") return { player, zustand: "stopped" };
    const [zustand, titel, kuenstler, album, dauer, position, lautstaerke, bild] = daten.split("||");
    let sekunden = Number(String(dauer).replace(",", "."));
    if (player === "Spotify") sekunden /= 1000; // Spotify liefert Millisekunden
    return {
      player,
      zustand,
      titel,
      kuenstler,
      album,
      dauer: sekunden,
      position: Number(String(position).replace(",", ".")),
      lautstaerke: Number(lautstaerke),
      bild: bild || null,
    };
  }
  return null;
}

async function musikAktualisieren() {
  if (!fenster.widgets) return;
  sendenAn("widgets", "musik", await musikStatus());
}

ipcMain.handle("musik", async (_e, aktion, wert) => {
  const status = await musikStatus();
  const player = status ? status.player : "Spotify";
  const befehle = {
    abspielen: "playpause",
    weiter: "next track",
    zurueck: "previous track",
  };
  if (aktion === "lautstaerke") {
    await osascript(`tell application "${player}" to set sound volume to ${Math.max(0, Math.min(100, Number(wert) || 0))}`);
  } else if (aktion === "starten") {
    await osascript(`tell application "${player}" to play`);
  } else if (befehle[aktion]) {
    await osascript(`tell application "${player}" to ${befehle[aktion]}`);
  }
  setTimeout(musikAktualisieren, 250);
});

// --- Systemwerte ------------------------------------------------------------

let letzteCpu = os.cpus();

function cpuAuslastung() {
  const jetzt = os.cpus();
  let leer = 0;
  let gesamt = 0;
  jetzt.forEach((kern, i) => {
    const alt = letzteCpu[i] ? letzteCpu[i].times : kern.times;
    const z = kern.times;
    const summe = (t) => t.user + t.nice + t.sys + t.idle + t.irq;
    gesamt += summe(z) - summe(alt);
    leer += z.idle - alt.idle;
  });
  letzteCpu = jetzt;
  return gesamt > 0 ? 1 - leer / gesamt : 0;
}

function befehlAusgabe(befehl, argumente) {
  return new Promise((resolve) => {
    execFile(befehl, argumente, { timeout: 2000 }, (fehler, ausgabe) => resolve(fehler ? "" : ausgabe));
  });
}

async function systemWerte() {
  const werte = {
    cpu: cpuAuslastung(),
    ram: 1 - os.freemem() / os.totalmem(),
    ramGesamt: os.totalmem(),
    rechner: os.hostname().replace(/\.local$/, ""),
    laufzeit: os.uptime(),
    akku: null,
    laedt: false,
    speicher: null,
    speicherFrei: null,
  };

  const akku = await befehlAusgabe("pmset", ["-g", "batt"]);
  const treffer = akku.match(/(\d+)%;\s*([a-zA-Z ]+);/);
  if (treffer) {
    werte.akku = Number(treffer[1]) / 100;
    werte.laedt = /charging|charged|AC attached/i.test(treffer[2]) && !/discharging/i.test(treffer[2]);
  }

  const df = await befehlAusgabe("df", ["-k", "/System/Volumes/Data"]);
  const zeile = df.trim().split("\n")[1];
  if (zeile) {
    const teile = zeile.split(/\s+/);
    const gesamt = Number(teile[1]);
    const frei = Number(teile[3]);
    if (gesamt > 0) {
      werte.speicher = 1 - frei / gesamt;
      werte.speicherFrei = frei * 1024;
    }
  }
  senden("system", werte);
}

// --- Fenster & Bildschirme ----------------------------------------------------

function bildschirmZuordnung() {
  const haupt = screen.getPrimaryDisplay();
  const andere = screen
    .getAllDisplays()
    .filter((d) => d.id !== haupt.id)
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  return { haupt, andere };
}

function teile(bereich, anteil, seite) {
  const breite = Math.round(bereich.width * anteil);
  return seite === "links"
    ? { x: bereich.x, y: bereich.y, width: breite, height: bereich.height }
    : { x: bereich.x + breite, y: bereich.y, width: bereich.width - breite, height: bereich.height };
}

function fensterAnordnen() {
  const { haupt, andere } = bildschirmZuordnung();
  const setze = (name, bereich) => {
    const f = fenster[name];
    if (!f || f.isDestroyed()) return;
    if (f.isFullScreen()) f.setFullScreen(false);
    f.setBounds(bereich);
  };

  setze("haupt", haupt.workArea);

  if (andere.length >= 2) {
    // 3 Bildschirme: jedes Fenster bekommt einen eigenen
    setze("editor", andere[0].workArea);
    setze("widgets", andere[1].workArea);
  } else if (andere.length === 1) {
    // 2 Bildschirme: Editor und Widgets teilen sich den zweiten
    setze("editor", teile(andere[0].workArea, 0.64, "links"));
    setze("widgets", teile(andere[0].workArea, 0.64, "rechts"));
  } else {
    // nur 1 Bildschirm: Hauptfenster bleibt vorne, die anderen dahinter
    const b = haupt.workArea;
    setze("editor", { x: b.x + 40, y: b.y + 30, width: Math.round(b.width * 0.8), height: Math.round(b.height * 0.85) });
    setze("widgets", { x: b.x + b.width - 560, y: b.y + 60, width: 520, height: Math.round(b.height * 0.85) });
  }
}

function neuesFenster(name, datei, optionen = {}) {
  const f = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 480,
    minHeight: 400,
    backgroundColor: "#030a12",
    titleBarStyle: "hiddenInset",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
    ...optionen,
  });
  f.loadFile(path.join(__dirname, datei));
  f.once("ready-to-show", () => f.showInactive());
  f.on("closed", () => {
    fenster[name] = null;
  });
  fenster[name] = f;
  return f;
}

function erstelleFenster() {
  neuesFenster("editor", "editor.html", { title: "JARVIS – Code" });
  neuesFenster("widgets", "widgets.html", { title: "JARVIS – Widgets" });
  const haupt = neuesFenster("haupt", "index.html", { title: "JARVIS", minWidth: 1000, minHeight: 680 });
  fensterAnordnen();

  haupt.once("ready-to-show", () => {
    haupt.show();
    haupt.focus();
  });
  haupt.webContents.on("did-finish-load", () => {
    starteJarvis();
    systemWerte();
    clearInterval(systemTimer);
    systemTimer = setInterval(systemWerte, 2000);
  });
  // Hauptfenster zu = JARVIS beenden
  haupt.on("closed", () => app.quit());

  clearInterval(musikTimer);
  musikTimer = setInterval(musikAktualisieren, 1500);
}

function fehlendeFensterOeffnen() {
  if (!fenster.editor) neuesFenster("editor", "editor.html", { title: "JARVIS – Code" });
  if (!fenster.widgets) neuesFenster("widgets", "widgets.html", { title: "JARVIS – Widgets" });
  fensterAnordnen();
}

function menueBauen() {
  const vorlage = [
    { role: "appMenu", label: "JARVIS" },
    { role: "editMenu", label: "Bearbeiten" },
    {
      label: "Fenster",
      submenu: [
        { label: "Fenster neu anordnen", accelerator: "CmdOrCtrl+Shift+A", click: fehlendeFensterOeffnen },
        { label: "Code-Editor zeigen", accelerator: "CmdOrCtrl+2", click: () => (fehlendeFensterOeffnen(), fenster.editor?.show()) },
        { label: "Widgets zeigen", accelerator: "CmdOrCtrl+3", click: () => (fehlendeFensterOeffnen(), fenster.widgets?.show()) },
        { label: "Sprachkreis zeigen", accelerator: "CmdOrCtrl+1", click: () => fenster.haupt?.show() },
        { type: "separator" },
        { role: "minimize", label: "Minimieren" },
        { role: "togglefullscreen", label: "Vollbild" },
        { type: "separator" },
        { role: "toggleDevTools", label: "Entwicklerwerkzeuge" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(vorlage));
}

app.whenReady().then(() => {
  menueBauen();
  erstelleFenster();
  starteEditorServer();
  // Bildschirm angesteckt/abgezogen -> neu verteilen
  screen.on("display-added", () => setTimeout(fensterAnordnen, 500));
  screen.on("display-removed", () => setTimeout(fensterAnordnen, 500));
});

app.on("window-all-closed", () => {
  stoppeJarvis();
  app.quit();
});

app.on("before-quit", stoppeJarvis);

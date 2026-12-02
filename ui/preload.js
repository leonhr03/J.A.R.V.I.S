// Sichere Brücke zwischen den Fenstern und dem Hauptprozess
const { contextBridge, ipcRenderer } = require("electron");

const KANAELE = ["jarvis", "system", "log", "editor", "terminal", "musik"];

contextBridge.exposeInMainWorld("jarvis", {
  // JARVIS selbst
  befehl: (befehl) => ipcRenderer.send("befehl", befehl),
  bei: (kanal, funktion) => {
    if (!KANAELE.includes(kanal)) return;
    ipcRenderer.on(kanal, (_e, daten) => funktion(daten));
  },

  // Editor
  editorStart: () => ipcRenderer.invoke("editor-start"),
  ordnerLesen: (pfad) => ipcRenderer.invoke("ordner-lesen", pfad),
  dateiLesen: (pfad) => ipcRenderer.invoke("datei-lesen", pfad),
  dateiSchreiben: (pfad, inhalt) => ipcRenderer.invoke("datei-schreiben", pfad, inhalt),
  projektWaehlen: () => ipcRenderer.invoke("projekt-waehlen"),
  imFinderZeigen: (pfad) => ipcRenderer.invoke("im-finder-zeigen", pfad),

  // Widgets
  terminalStart: () => ipcRenderer.invoke("terminal-start"),
  terminalBefehl: (befehl) => ipcRenderer.send("terminal-befehl", befehl),
  terminalAbbrechen: () => ipcRenderer.send("terminal-abbrechen"),
  musik: (aktion, wert) => ipcRenderer.invoke("musik", aktion, wert),
});

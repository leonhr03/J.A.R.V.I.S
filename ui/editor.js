// JARVIS Code-Editor
// Monaco (der Editor aus VS Code) im JARVIS-Stil. Fällt auf ein einfaches Textfeld zurück,
// falls Monaco nicht installiert ist.

const $ = (id) => document.getElementById(id);
const api = window.jarvis;

const SPRACHEN = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  ts: "typescript", tsx: "typescript",
  py: "python", html: "html", htm: "html", css: "css", scss: "scss", less: "less",
  json: "json", md: "markdown", sh: "shell", zsh: "shell", bash: "shell",
  yml: "yaml", yaml: "yaml", java: "java", kt: "kotlin", swift: "swift",
  c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp", go: "go", rs: "rust",
  php: "php", rb: "ruby", sql: "sql", xml: "xml", svg: "xml", txt: "plaintext",
};
const SPRACH_NAMEN = {
  javascript: "JavaScript", typescript: "TypeScript", python: "Python", html: "HTML", css: "CSS",
  scss: "SCSS", less: "Less", json: "JSON", markdown: "Markdown", shell: "Shell", yaml: "YAML",
  java: "Java", kotlin: "Kotlin", swift: "Swift", c: "C", cpp: "C++", csharp: "C#", go: "Go",
  rust: "Rust", php: "PHP", ruby: "Ruby", sql: "SQL", xml: "XML", plaintext: "Text",
};

const zustand = {
  projekt: null,
  tabs: new Map(), // pfad -> { modell, gespeichert, knopf, vonJarvis }
  aktiv: null,
  offeneOrdner: new Set(),
};

let editor = null; // Adapter (Monaco oder Textfeld)

function sprache(pfad) {
  const name = pfad.split("/").pop().toLowerCase();
  if (name === "dockerfile") return "dockerfile";
  return SPRACHEN[name.split(".").pop()] || "plaintext";
}

function kurz(pfad) {
  return pfad.replace(/^\/Users\/[^/]+/, "~");
}

function relativ(pfad) {
  return zustand.projekt && pfad.startsWith(zustand.projekt + "/") ? pfad.slice(zustand.projekt.length + 1) : kurz(pfad);
}

// --- Editor-Adapter ----------------------------------------------------------

function monacoAdapter(monaco) {
  monaco.editor.defineTheme("jarvis", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: "dff8ff" },
      { token: "comment", foreground: "4f7d92", fontStyle: "italic" },
      { token: "keyword", foreground: "5ce1ff" },
      { token: "string", foreground: "ffb84d" },
      { token: "number", foreground: "ff9e7a" },
      { token: "type", foreground: "8aeaff" },
      { token: "delimiter", foreground: "7fb6c9" },
      { token: "tag", foreground: "5ce1ff" },
      { token: "attribute.name", foreground: "8aeaff" },
      { token: "attribute.value", foreground: "ffb84d" },
      { token: "variable", foreground: "dff8ff" },
    ],
    colors: {
      "editor.background": "#040f19",
      "editor.foreground": "#dff8ff",
      "editorLineNumber.foreground": "#2b5a71",
      "editorLineNumber.activeForeground": "#8aeaff",
      "editorCursor.foreground": "#5ce1ff",
      "editor.selectionBackground": "#5ce1ff33",
      "editor.inactiveSelectionBackground": "#5ce1ff1f",
      "editor.lineHighlightBackground": "#5ce1ff0d",
      "editor.lineHighlightBorder": "#00000000",
      "editorIndentGuide.background1": "#5ce1ff14",
      "editorIndentGuide.activeBackground1": "#5ce1ff40",
      "editorWhitespace.foreground": "#5ce1ff1a",
      "editorBracketMatch.background": "#5ce1ff22",
      "editorBracketMatch.border": "#5ce1ff88",
      "scrollbarSlider.background": "#5ce1ff26",
      "scrollbarSlider.hoverBackground": "#5ce1ff40",
      "minimap.background": "#040f19",
      "editorWidget.background": "#061826",
      "editorWidget.border": "#5ce1ff55",
      "editorSuggestWidget.selectedBackground": "#5ce1ff26",
      "focusBorder": "#5ce1ff66",
    },
  });

  const instanz = monaco.editor.create($("editor-flaeche"), {
    theme: "jarvis",
    automaticLayout: true,
    fontFamily: "SF Mono, JetBrains Mono, Menlo, monospace",
    fontSize: 14,
    lineHeight: 22,
    padding: { top: 14 },
    minimap: { enabled: true, renderCharacters: false, scale: 1 },
    smoothScrolling: true,
    cursorBlinking: "phase",
    cursorSmoothCaretAnimation: "on",
    renderLineHighlight: "all",
    scrollBeyondLastLine: false,
    tabSize: 2,
    model: null,
  });

  return {
    neuesModell: (inhalt, pfad) =>
      monaco.editor.createModel(inhalt, sprache(pfad), monaco.Uri.file(pfad)),
    zeigen: (modell) => {
      instanz.setModel(modell);
      instanz.focus();
    },
    wert: (modell) => modell.getValue(),
    setzeWert: (modell, text) => {
      // Inhalt ersetzen, Cursor möglichst behalten
      const position = instanz.getModel() === modell ? instanz.getPosition() : null;
      modell.pushEditOperations([], [{ range: modell.getFullModelRange(), text }], () => null);
      if (position) instanz.setPosition(position);
    },
    entsorgen: (modell) => modell.dispose(),
    beiAenderung: (fn) => instanz.onDidChangeModelContent(fn),
    beiCursor: (fn) =>
      instanz.onDidChangeCursorPosition((e) => fn(e.position.lineNumber, e.position.column)),
    sprungZuEnde: () => {},
  };
}

function textfeldAdapter() {
  const feld = document.createElement("textarea");
  feld.spellcheck = false;
  feld.hidden = true;
  $("editor-flaeche").append(feld);
  let aktuell = null;
  const aenderung = [];
  const cursor = [];
  feld.addEventListener("input", () => {
    if (aktuell) aktuell.text = feld.value;
    aenderung.forEach((fn) => fn());
  });
  const cursorMelden = () => {
    const vor = feld.value.slice(0, feld.selectionStart).split("\n");
    cursor.forEach((fn) => fn(vor.length, vor[vor.length - 1].length + 1));
  };
  feld.addEventListener("keyup", cursorMelden);
  feld.addEventListener("click", cursorMelden);
  feld.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      feld.setRangeText("  ", feld.selectionStart, feld.selectionEnd, "end");
      feld.dispatchEvent(new Event("input"));
    }
  });
  return {
    neuesModell: (inhalt) => ({ text: inhalt }),
    zeigen: (modell) => {
      aktuell = modell;
      feld.hidden = !modell;
      feld.value = modell ? modell.text : "";
      if (modell) feld.focus();
    },
    wert: (modell) => modell.text,
    setzeWert: (modell, text) => {
      modell.text = text;
      if (modell === aktuell) {
        const pos = feld.selectionStart;
        feld.value = text;
        feld.selectionStart = feld.selectionEnd = Math.min(pos, text.length);
      }
    },
    entsorgen: () => {},
    beiAenderung: (fn) => aenderung.push(fn),
    beiCursor: (fn) => cursor.push(fn),
  };
}

// --- Dateibaum ---------------------------------------------------------------

async function baumZeichnen(ordner, liste) {
  const eintraege = await api.ordnerLesen(ordner);
  liste.replaceChildren();
  for (const e of eintraege) {
    const li = document.createElement("li");
    li.setAttribute("role", "treeitem");
    const knopf = document.createElement("button");
    knopf.type = "button";
    knopf.className = `eintrag ${e.ordner ? "ordner" : "datei"}`;
    knopf.dataset.pfad = e.pfad;
    const symbol = document.createElement("span");
    symbol.className = "symbol";
    const name = document.createElement("span");
    name.textContent = e.name;
    knopf.append(symbol, name);
    li.append(knopf);

    if (e.ordner) {
      const unter = document.createElement("ul");
      unter.setAttribute("role", "group");
      li.append(unter);
      const offen = zustand.offeneOrdner.has(e.pfad);
      symbol.textContent = offen ? "▾" : "▸";
      li.setAttribute("aria-expanded", String(offen));
      unter.hidden = !offen;
      if (offen) await baumZeichnen(e.pfad, unter);
      knopf.addEventListener("click", async () => {
        const jetztOffen = !zustand.offeneOrdner.has(e.pfad);
        if (jetztOffen) zustand.offeneOrdner.add(e.pfad);
        else zustand.offeneOrdner.delete(e.pfad);
        symbol.textContent = jetztOffen ? "▾" : "▸";
        li.setAttribute("aria-expanded", String(jetztOffen));
        unter.hidden = !jetztOffen;
        if (jetztOffen) await baumZeichnen(e.pfad, unter);
      });
    } else {
      symbol.textContent = "·";
      if (e.pfad === zustand.aktiv) knopf.classList.add("aktiv");
      knopf.addEventListener("click", () => dateiOeffnen(e.pfad));
    }
    liste.append(li);
  }
}

function baumNeu() {
  if (zustand.projekt) baumZeichnen(zustand.projekt, $("baum"));
}

function ordnerAufklappenBis(datei) {
  if (!zustand.projekt || !datei.startsWith(zustand.projekt + "/")) return;
  const teile = datei.slice(zustand.projekt.length + 1).split("/").slice(0, -1);
  let pfad = zustand.projekt;
  for (const teil of teile) {
    pfad += "/" + teil;
    zustand.offeneOrdner.add(pfad);
  }
}

function frischMarkieren(datei) {
  setTimeout(() => {
    const knopf = document.querySelector(`.eintrag[data-pfad="${CSS.escape(datei)}"]`);
    if (knopf) {
      knopf.classList.remove("frisch");
      void knopf.offsetWidth;
      knopf.classList.add("frisch");
    }
  }, 150);
}

// --- Projekte & Dateien -------------------------------------------------------

function projektSetzen(pfad) {
  if (!pfad) return;
  const neu = pfad !== zustand.projekt;
  zustand.projekt = pfad;
  $("projekt-name").textContent = pfad.split("/").pop();
  $("projekt-pfad").textContent = kurz(pfad);
  $("im-finder").disabled = false;
  $("leer").hidden = true;
  document.title = `JARVIS – ${pfad.split("/").pop()}`;
  if (neu) {
    zustand.offeneOrdner.clear();
    // Tabs aus anderen Projekten schließen, wenn sie nicht ungespeichert sind
    for (const [p, tab] of zustand.tabs) {
      if (!p.startsWith(pfad + "/") && editor.wert(tab.modell) === tab.gespeichert) tabSchliessen(p);
    }
  }
  baumNeu();
}

async function dateiOeffnen(pfad, { vonJarvis = false, neuLaden = false } = {}) {
  let tab = zustand.tabs.get(pfad);
  if (!tab) {
    const ergebnis = await api.dateiLesen(pfad);
    if (ergebnis.fehler) {
      $("status-datei").textContent = `${relativ(pfad)}: ${ergebnis.fehler}`;
      return;
    }
    tab = { modell: editor.neuesModell(ergebnis.inhalt, pfad), gespeichert: ergebnis.inhalt, vonJarvis };
    tab.knopf = tabKnopf(pfad);
    zustand.tabs.set(pfad, tab);
  } else if (neuLaden) {
    await vonPlatteAktualisieren(pfad);
  }
  if (vonJarvis) {
    tab.vonJarvis = true;
    tab.knopf.classList.add("von-jarvis");
    setTimeout(() => tab.knopf.classList.remove("von-jarvis"), 4000);
  }
  aktivieren(pfad);
  ordnerAufklappenBis(pfad);
  baumNeu();
  if (vonJarvis) frischMarkieren(pfad);
}

async function vonPlatteAktualisieren(pfad) {
  const tab = zustand.tabs.get(pfad);
  if (!tab) return;
  const ergebnis = await api.dateiLesen(pfad);
  if (ergebnis.fehler) return;
  const ungespeichert = editor.wert(tab.modell) !== tab.gespeichert;
  if (ergebnis.inhalt === tab.gespeichert) return;
  if (ungespeichert) {
    $("status-datei").textContent = `${relativ(pfad)} wurde außerhalb geändert – deine ungespeicherten Änderungen bleiben erhalten.`;
    return;
  }
  tab.gespeichert = ergebnis.inhalt;
  editor.setzeWert(tab.modell, ergebnis.inhalt);
  tabStatus(pfad);
}

function tabKnopf(pfad) {
  const knopf = document.createElement("div");
  knopf.className = "tab";
  knopf.setAttribute("role", "tab");
  knopf.tabIndex = 0;
  const name = document.createElement("span");
  name.textContent = pfad.split("/").pop();
  name.title = kurz(pfad);
  const zu = document.createElement("button");
  zu.type = "button";
  zu.className = "schliessen";
  zu.setAttribute("aria-label", `${pfad.split("/").pop()} schließen`);
  const x = document.createElement("span");
  x.textContent = "×";
  zu.append(x);
  knopf.append(name, zu);
  knopf.addEventListener("click", (e) => {
    if (e.target.closest(".schliessen")) tabSchliessen(pfad, true);
    else aktivieren(pfad);
  });
  knopf.addEventListener("keydown", (e) => {
    if (e.key === "Enter") aktivieren(pfad);
  });
  $("tabs").append(knopf);
  return knopf;
}

function aktivieren(pfad) {
  const tab = zustand.tabs.get(pfad);
  if (!tab) return;
  zustand.aktiv = pfad;
  for (const [p, t] of zustand.tabs) t.knopf.setAttribute("aria-selected", String(p === pfad));
  tab.knopf.scrollIntoView({ inline: "nearest", block: "nearest" });
  editor.zeigen(tab.modell);
  $("leer").hidden = true;
  $("status-datei").textContent = relativ(pfad);
  $("status-sprache").textContent = SPRACH_NAMEN[sprache(pfad)] || sprache(pfad);
  document.querySelectorAll(".eintrag.aktiv").forEach((el) => el.classList.remove("aktiv"));
  document.querySelector(`.eintrag[data-pfad="${CSS.escape(pfad)}"]`)?.classList.add("aktiv");
  tabStatus(pfad);
}

function tabSchliessen(pfad, nachfragen = false) {
  const tab = zustand.tabs.get(pfad);
  if (!tab) return;
  if (nachfragen && editor.wert(tab.modell) !== tab.gespeichert) {
    if (!confirm(`${pfad.split("/").pop()} hat ungespeicherte Änderungen. Trotzdem schließen?`)) return;
  }
  tab.knopf.remove();
  editor.entsorgen(tab.modell);
  zustand.tabs.delete(pfad);
  if (zustand.aktiv === pfad) {
    const naechster = [...zustand.tabs.keys()].pop();
    if (naechster) aktivieren(naechster);
    else {
      zustand.aktiv = null;
      editor.zeigen(null);
      $("status-datei").textContent = "Keine Datei";
      $("status-sprache").textContent = "";
      $("status-position").textContent = "";
      $("status-gespeichert").textContent = "";
      if (!zustand.projekt) $("leer").hidden = false;
    }
  }
}

function tabStatus(pfad) {
  const tab = zustand.tabs.get(pfad);
  if (!tab) return;
  const ungespeichert = editor.wert(tab.modell) !== tab.gespeichert;
  tab.knopf.classList.toggle("ungespeichert", ungespeichert);
  if (pfad === zustand.aktiv) {
    const s = $("status-gespeichert");
    s.textContent = ungespeichert ? "Nicht gespeichert (⌘S)" : "Gespeichert";
    s.classList.toggle("ungespeichert", ungespeichert);
  }
}

async function speichern() {
  const pfad = zustand.aktiv;
  const tab = pfad && zustand.tabs.get(pfad);
  if (!tab) return;
  const inhalt = editor.wert(tab.modell);
  const ergebnis = await api.dateiSchreiben(pfad, inhalt);
  if (ergebnis.fehler) {
    $("status-gespeichert").textContent = `Speichern fehlgeschlagen: ${ergebnis.fehler}`;
    return;
  }
  tab.gespeichert = inhalt;
  tabStatus(pfad);
}

// --- Liste "Von JARVIS geändert" ---------------------------------------------

function aenderungMerken(e) {
  $("aenderungen-leer").hidden = true;
  const li = document.createElement("li");
  const knopf = document.createElement("button");
  knopf.type = "button";
  const zeit = document.createElement("time");
  zeit.textContent = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const text = document.createElement("span");
  const art = document.createElement("span");
  art.className = "art";
  art.textContent = e.name === "Write" ? "Erstellt" : "Bearbeitet";
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = relativ(e.pfad);
  text.append(art, name);
  knopf.append(zeit, text);
  knopf.addEventListener("click", () => dateiOeffnen(e.pfad, { neuLaden: true }));
  li.append(knopf);
  const liste = $("aenderungen");
  liste.prepend(li);
  while (liste.children.length > 60) liste.lastChild.remove();
}

// --- Start -------------------------------------------------------------------

function verdrahten() {
  editor.beiAenderung(() => zustand.aktiv && tabStatus(zustand.aktiv));
  editor.beiCursor((zeile, spalte) => {
    $("status-position").textContent = `Zeile ${zeile}, Spalte ${spalte}`;
  });

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      speichern();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "w" && zustand.aktiv) {
      e.preventDefault();
      tabSchliessen(zustand.aktiv, true);
    }
  });

  $("projekt-oeffnen").addEventListener("click", () => api.projektWaehlen());
  $("leer-oeffnen").addEventListener("click", () => api.projektWaehlen());
  $("im-finder").addEventListener("click", () => api.imFinderZeigen(zustand.aktiv || zustand.projekt));

  api.bei("editor", (e) => {
    if (e.typ === "projekt") projektSetzen(e.pfad);
    if (e.typ === "datei") dateiOeffnen(e.pfad, { vonJarvis: e.vonJarvis, neuLaden: true });
    if (e.typ === "geaendert") {
      baumNeu();
      e.pfade.filter((p) => zustand.tabs.has(p)).forEach(vonPlatteAktualisieren);
    }
  });

  api.bei("jarvis", (e) => {
    if (e.typ === "werkzeug" && e.pfad && (e.name === "Write" || e.name === "Edit")) aenderungMerken(e);
  });

  api.editorStart().then((info) => {
    if (info && info.projekt) projektSetzen(info.projekt);
  });
}

function starten(monaco) {
  editor = monaco ? monacoAdapter(monaco) : textfeldAdapter();
  verdrahten();
}

if (!window.__ohneMonaco && typeof window.require === "function" && window.require.config) {
  window.require.config({ paths: { vs: "node_modules/monaco-editor/min/vs" } });
  window.require(["vs/editor/editor.main"], () => starten(window.monaco), () => starten(null));
} else {
  starten(null);
}

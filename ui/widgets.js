// JARVIS Widgets: Musik, Wetter, Systemverlauf, Terminal

const $ = (id) => document.getElementById(id);
const api = window.jarvis;

// --- Untertitel: was JARVIS gerade sagt ----------------------------------------

let antwort = "";
api.bei("jarvis", (e) => {
  if (e.typ === "du") {
    antwort = "";
    $("untertitel").textContent = `Du: ${e.text}`;
  }
  if (e.typ === "text") {
    antwort += e.text;
    const letzte = antwort.split(/\n+/).filter((t) => t.trim()).pop();
    if (letzte) $("untertitel").textContent = letzte.trim();
  }
});

// --- Musik ---------------------------------------------------------------------

function zeit(sekunden) {
  if (!Number.isFinite(sekunden) || sekunden < 0) return "0:00";
  const m = Math.floor(sekunden / 60);
  return `${m}:${String(Math.floor(sekunden % 60)).padStart(2, "0")}`;
}

let lautstaerkeZiehen = false;

api.bei("musik", (m) => {
  const aktiv = m && m.zustand && m.zustand !== "stopped";
  $("musik-inhalt").hidden = !aktiv;
  $("musik-leer").hidden = !!aktiv;
  if (!aktiv) {
    $("spotify-starten").textContent = m && m.player ? `${m.player === "Music" ? "Musik" : m.player} abspielen` : "Spotify starten";
    return;
  }
  $("titel").textContent = m.titel || "Unbekannter Titel";
  $("kuenstler").textContent = [m.kuenstler, m.album].filter(Boolean).join(" – ");
  $("quelle").textContent = m.player === "Music" ? "Apple Musik" : m.player;
  $("pos").textContent = zeit(m.position);
  $("dauer").textContent = zeit(m.dauer);
  $("leiste").style.width = m.dauer ? `${Math.min(100, (m.position / m.dauer) * 100)}%` : "0";
  const spielt = m.zustand === "playing";
  // SVG-Elemente kennen .hidden nicht, deshalb das Attribut direkt setzen
  $("symbol-play").toggleAttribute("hidden", spielt);
  $("symbol-pause").toggleAttribute("hidden", !spielt);
  if (!lautstaerkeZiehen && Number.isFinite(m.lautstaerke)) $("lautstaerke").value = m.lautstaerke;
  const bild = $("cover-bild");
  if (m.bild && bild.src !== m.bild) bild.src = m.bild;
  bild.hidden = !m.bild;
});

$("abspielen").addEventListener("click", () => api.musik("abspielen"));
$("weiter").addEventListener("click", () => api.musik("weiter"));
$("zurueck").addEventListener("click", () => api.musik("zurueck"));
$("spotify-starten").addEventListener("click", () => api.musik("starten"));
$("lautstaerke").addEventListener("input", () => (lautstaerkeZiehen = true));
$("lautstaerke").addEventListener("change", (e) => {
  lautstaerkeZiehen = false;
  api.musik("lautstaerke", Number(e.target.value));
});

// --- Wetter (Open-Meteo, ohne Schlüssel) ----------------------------------------

const WETTER_TEXT = {
  0: "Klar", 1: "Überwiegend klar", 2: "Teils bewölkt", 3: "Bedeckt",
  45: "Nebel", 48: "Raureifnebel",
  51: "Leichter Niesel", 53: "Niesel", 55: "Starker Niesel",
  56: "Gefrierender Niesel", 57: "Gefrierender Niesel",
  61: "Leichter Regen", 63: "Regen", 65: "Starker Regen",
  66: "Gefrierender Regen", 67: "Gefrierender Regen",
  71: "Leichter Schnee", 73: "Schnee", 75: "Starker Schnee", 77: "Schneegriesel",
  80: "Regenschauer", 81: "Regenschauer", 82: "Heftige Schauer",
  85: "Schneeschauer", 86: "Schneeschauer",
  95: "Gewitter", 96: "Gewitter mit Hagel", 99: "Gewitter mit Hagel",
};

function ortLaden() {
  try {
    return JSON.parse(localStorage.getItem("jarvis-ort"));
  } catch {
    return null;
  }
}

function ortSpeichern(ort) {
  try {
    localStorage.setItem("jarvis-ort", JSON.stringify(ort));
  } catch {}
}

async function ortSuchen(name) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?count=1&language=de&name=${encodeURIComponent(name)}`;
  const daten = await (await fetch(url)).json();
  const treffer = daten.results && daten.results[0];
  if (!treffer) return null;
  return { name: treffer.name, breite: treffer.latitude, laenge: treffer.longitude };
}

async function wetterLaden() {
  const ort = ortLaden();
  if (!ort) {
    $("ort-form").hidden = false;
    return;
  }
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${ort.breite}&longitude=${ort.laenge}` +
      `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=5`;
    const d = await (await fetch(url)).json();
    const c = d.current;
    const jetzt = $("wetter-jetzt");
    jetzt.replaceChildren();
    const temp = document.createElement("div");
    temp.className = "temperatur";
    temp.textContent = `${Math.round(c.temperature_2m)}°`;
    const details = document.createElement("div");
    details.className = "wetter-details";
    details.innerHTML = "";
    const zeilen = [
      ["beschreibung", `${WETTER_TEXT[c.weather_code] || "Wetter"} in ${ort.name}`],
      ["klein-text", `Gefühlt ${Math.round(c.apparent_temperature)}°, Wind ${Math.round(c.wind_speed_10m)} km/h`],
      ["klein-text", `Luftfeuchtigkeit ${c.relative_humidity_2m} %`],
    ];
    for (const [klasse, text] of zeilen) {
      const p = document.createElement("p");
      p.className = klasse;
      p.textContent = text;
      details.append(p);
    }
    jetzt.append(temp, details);

    const liste = $("vorhersage");
    liste.replaceChildren();
    d.daily.time.slice(1, 5).forEach((tag, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "tag";
      name.textContent = new Date(tag + "T12:00").toLocaleDateString("de-DE", { weekday: "short" });
      const werte = document.createElement("span");
      werte.className = "werte";
      werte.textContent = `${Math.round(d.daily.temperature_2m_max[i + 1])}° `;
      const min = document.createElement("span");
      min.textContent = `${Math.round(d.daily.temperature_2m_min[i + 1])}°`;
      werte.append(min);
      const art = document.createElement("span");
      art.className = "art";
      art.textContent = WETTER_TEXT[d.daily.weather_code[i + 1]] || "";
      li.append(name, werte, art);
      liste.append(li);
    });
  } catch {
    $("wetter-jetzt").innerHTML = '<p class="hinweis">Wetter gerade nicht erreichbar. Neuer Versuch in 10 Minuten.</p>';
  }
}

$("ort-aendern").addEventListener("click", () => {
  $("ort-form").hidden = !$("ort-form").hidden;
  if (!$("ort-form").hidden) $("ort-feld").focus();
});

$("ort-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("ort-feld").value.trim();
  if (!name) return;
  try {
    const ort = await ortSuchen(name);
    if (!ort) {
      $("wetter-jetzt").innerHTML = `<p class="hinweis">Den Ort „${name.replace(/[<>&]/g, "")}“ habe ich nicht gefunden.</p>`;
      return;
    }
    ortSpeichern(ort);
    $("ort-form").hidden = true;
    $("ort-feld").value = "";
    wetterLaden();
  } catch {
    $("wetter-jetzt").innerHTML = '<p class="hinweis">Ortssuche gerade nicht erreichbar.</p>';
  }
});

wetterLaden();
setInterval(wetterLaden, 10 * 60 * 1000);

// --- Systemverlauf ---------------------------------------------------------------

const PUNKTE = 60; // 60 × 2 s = 2 Minuten
const verlauf = { cpu: [], ram: [] };

api.bei("system", (w) => {
  verlauf.cpu.push(w.cpu);
  verlauf.ram.push(w.ram);
  if (verlauf.cpu.length > PUNKTE) verlauf.cpu.shift();
  if (verlauf.ram.length > PUNKTE) verlauf.ram.shift();
  $("cpu-wert").textContent = `${Math.round(w.cpu * 100)} %`;
  $("ram-wert").textContent = `${Math.round(w.ram * 100)} %`;
  verlaufZeichnen();
});

function verlaufZeichnen() {
  const leinwand = $("verlauf");
  const dpr = window.devicePixelRatio || 1;
  const b = leinwand.clientWidth;
  const h = leinwand.clientHeight;
  if (leinwand.width !== Math.round(b * dpr) || leinwand.height !== Math.round(h * dpr)) {
    leinwand.width = Math.round(b * dpr);
    leinwand.height = Math.round(h * dpr);
  }
  const ctx = leinwand.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, b, h);

  // Raster
  ctx.strokeStyle = "rgba(92, 225, 255, 0.08)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = Math.round((h * i) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(b, y);
    ctx.stroke();
  }

  const linie = (werte, farbe, flaeche) => {
    if (werte.length < 2) return;
    const schritt = b / (PUNKTE - 1);
    const start = b - (werte.length - 1) * schritt;
    ctx.beginPath();
    werte.forEach((v, i) => {
      const x = start + i * schritt;
      const y = h - 2 - v * (h - 6);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.strokeStyle = farbe;
    ctx.lineWidth = 1.8;
    ctx.shadowBlur = 8;
    ctx.shadowColor = farbe;
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (flaeche) {
      ctx.lineTo(b, h);
      ctx.lineTo(start, h);
      ctx.closePath();
      ctx.fillStyle = flaeche;
      ctx.fill();
    }
  };
  linie(verlauf.ram, "#ffb84d", null);
  linie(verlauf.cpu, "#5ce1ff", "rgba(92, 225, 255, 0.08)");
}
new ResizeObserver(verlaufZeichnen).observe($("verlauf"));

// --- Terminal ----------------------------------------------------------------------

const ausgabe = $("ausgabe");
const feld = $("term-feld");
const historie = [];
let historiePos = 0;
let laeuft = false;

function ohneFarbcodes(text) {
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r(?!\n)/g, "");
}

function schreiben(text, klasse) {
  const span = document.createElement("span");
  if (klasse) span.className = klasse;
  span.textContent = ohneFarbcodes(text);
  const unten = ausgabe.scrollHeight - ausgabe.scrollTop - ausgabe.clientHeight < 30;
  ausgabe.append(span);
  // nicht endlos wachsen lassen
  while (ausgabe.childNodes.length > 2000) ausgabe.firstChild.remove();
  if (unten) ausgabe.scrollTop = ausgabe.scrollHeight;
}

function promptSetzen(cwd) {
  $("prompt").textContent = `${cwd} ❯`;
}

function laufend(an) {
  laeuft = an;
  $("term-abbrechen").disabled = !an;
}

api.terminalStart().then((info) => {
  promptSetzen(info.cwd);
  schreiben("JARVIS-Terminal. Befehle laufen mit zsh in deinem Benutzerordner.\n", "info");
});

api.bei("terminal", (e) => {
  if (e.typ === "ausgabe") schreiben(e.text, e.fehler ? "fehler" : "");
  if (e.typ === "leeren") ausgabe.replaceChildren();
  if (e.typ === "ende") {
    laufend(false);
    promptSetzen(e.cwd);
    if (e.code && e.code !== 0) schreiben(`(Beendet mit Code ${e.code})\n`, "info");
  }
});

$("term-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const befehl = feld.value;
  if (!befehl.trim()) return;
  schreiben(`${$("prompt").textContent} ${befehl}\n`, "befehl");
  historie.push(befehl);
  historiePos = historie.length;
  feld.value = "";
  laufend(true);
  api.terminalBefehl(befehl);
});

feld.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && historiePos > 0) {
    historiePos--;
    feld.value = historie[historiePos];
    e.preventDefault();
  } else if (e.key === "ArrowDown") {
    historiePos = Math.min(historie.length, historiePos + 1);
    feld.value = historie[historiePos] || "";
    e.preventDefault();
  } else if (e.key === "c" && e.ctrlKey && laeuft) {
    api.terminalAbbrechen();
    e.preventDefault();
  } else if (e.key === "l" && e.ctrlKey) {
    ausgabe.replaceChildren();
    e.preventDefault();
  }
});

$("term-abbrechen").addEventListener("click", () => api.terminalAbbrechen());
ausgabe.addEventListener("click", () => {
  if (!window.getSelection().toString()) feld.focus();
});

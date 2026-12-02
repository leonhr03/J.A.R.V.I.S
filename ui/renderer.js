// JARVIS HUD – Oberfläche
// Zeichnet den Reaktor, zeigt Gespräch, Aktivität und Systemwerte an.

const $ = (id) => document.getElementById(id);

const ZUSTANDS_TEXT = {
  laden: "Systeme starten…",
  bereit: "Bereit",
  hoeren: "Ich höre zu",
  erkennen: "Verstehe…",
  denken: "Denke nach…",
  arbeiten: "Arbeite…",
  sprechen: "Spricht",
  fehler: "Fehler",
};

const BESCHAEFTIGT = new Set(["laden", "hoeren", "erkennen", "denken", "arbeiten"]);

const zustand = {
  status: "laden",
  spricht: false,
  pegelZiel: 0,
  pegel: 0,
  aktuelleAntwort: null, // <p> der Antwort, die gerade geschrieben wird
  antwortText: "",
  fehlerBis: 0,
};

// --- Zustand ---------------------------------------------------------------

function sichtbarerZustand() {
  if (Date.now() < zustand.fehlerBis) return "fehler";
  if (zustand.status === "bereit" && zustand.spricht) return "sprechen";
  if (zustand.status === "sprechen" && !zustand.spricht) return "bereit";
  return zustand.status;
}

function zustandAnzeigen() {
  const z = sichtbarerZustand();
  document.body.dataset.zustand = z;
  $("zustand").textContent = ZUSTANDS_TEXT[z] || z;
  const beschaeftigt = BESCHAEFTIGT.has(zustand.status);
  $("mikro").disabled = beschaeftigt;
  $("senden").disabled = zustand.status === "laden" || zustand.status === "hoeren";
}

// --- Verlauf & Protokoll ---------------------------------------------------

function uhrzeitKurz() {
  return new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function nachrichtHinzufuegen(wer, text) {
  const verlauf = $("verlauf");
  verlauf.querySelector(".leer")?.remove();
  const div = document.createElement("div");
  div.className = `nachricht ${wer}`;
  const name = document.createElement("span");
  name.className = "wer";
  name.textContent = wer === "du" ? "Du" : "JARVIS";
  const p = document.createElement("p");
  p.textContent = text;
  div.append(name, p);
  verlauf.append(div);
  verlauf.scrollTop = verlauf.scrollHeight;
  return p;
}

function protokoll(text, art = "") {
  const li = document.createElement("li");
  if (art) li.className = art;
  const zeit = document.createElement("time");
  zeit.textContent = uhrzeitKurz();
  const span = document.createElement("span");
  span.textContent = text;
  li.append(zeit, span);
  const liste = $("protokoll");
  liste.append(li);
  while (liste.children.length > 200) liste.firstChild.remove();
  liste.scrollTop = liste.scrollHeight;
}

function untertitel(text) {
  $("untertitel").textContent = text.trim();
}

// --- Ereignisse vom Backend ------------------------------------------------

window.jarvis.bei("jarvis", (e) => {
  switch (e.typ) {
    case "status":
      zustand.status = e.wert;
      break;

    case "bereit":
      $("stimme").textContent = (e.stimme || "–").replace(/^de-DE-|Neural$/g, "").replace("Multilingual", "");
      $("modell").textContent = `Claude ${e.modell || ""}`.trim();
      $("zugriff").textContent = { auto: "Auto (geprüft)", sicher: "Nur Dateien", voll: "Voll" }[e.zugriff] || e.zugriff;
      $("meldung").hidden = true;
      protokoll("Systeme online.", "hinweis");
      break;

    case "du":
      nachrichtHinzufuegen("du", e.text);
      zustand.aktuelleAntwort = null;
      zustand.antwortText = "";
      untertitel("");
      break;

    case "text":
      if (!zustand.aktuelleAntwort) {
        if (!e.text.trim()) break;
        zustand.aktuelleAntwort = nachrichtHinzufuegen("jarvis", "");
      }
      zustand.antwortText += e.text;
      zustand.aktuelleAntwort.textContent = zustand.antwortText.replace(/\n{3,}/g, "\n\n").trimStart();
      $("verlauf").scrollTop = $("verlauf").scrollHeight;
      // Untertitel: nur der letzte Absatz
      untertitel(zustand.antwortText.split(/\n+/).filter((t) => t.trim()).pop() || "");
      break;

    case "antwort_ende":
      zustand.aktuelleAntwort = null;
      break;

    case "werkzeug":
      protokoll(e.text, "werkzeug");
      break;

    case "blockiert":
      protokoll(`${e.anzahl} Aktion(en) aus Sicherheitsgründen blockiert`, "fehler");
      break;

    case "hinweis":
      protokoll(e.text, "hinweis");
      if (zustand.status !== "denken") untertitel(e.text);
      break;

    case "fehler":
      protokoll(e.text, "fehler");
      zustand.fehlerBis = Date.now() + 2500;
      break;

    case "sprechen":
      zustand.spricht = e.aktiv;
      break;

    case "pegel":
      zustand.pegelZiel = Math.max(zustand.pegelZiel, e.wert);
      break;

    case "beendet":
      zustand.status = "fehler";
      $("meldung-text").textContent = e.text || "Das Backend wurde beendet.";
      $("meldung").hidden = false;
      protokoll(e.text || "Backend beendet", "fehler");
      break;
  }
  zustandAnzeigen();
});

window.jarvis.bei("log", (zeile) => console.log("[jarvis]", zeile));

// --- Systemwerte ------------------------------------------------------------

function prozent(wert) {
  return wert == null ? "–" : `${Math.round(wert * 100)} %`;
}

function balken(name, wert, { warnung = 0.75, kritisch = 0.9, umgekehrt = false } = {}) {
  const el = document.querySelector(`.messwert[data-wert="${name}"]`);
  $(`${name}-balken`).style.width = wert == null ? "0" : `${Math.round(wert * 100)}%`;
  const v = umgekehrt ? 1 - (wert ?? 1) : wert ?? 0;
  el.classList.toggle("warnung", v >= warnung && v < kritisch);
  el.classList.toggle("kritisch", v >= kritisch);
}

function dauer(sekunden) {
  const t = Math.floor(sekunden / 86400);
  const h = Math.floor((sekunden % 86400) / 3600);
  const m = Math.floor((sekunden % 3600) / 60);
  return t > 0 ? `${t} T ${h} Std` : `${h} Std ${m} Min`;
}

function groesse(bytes) {
  return bytes == null ? "" : `${(bytes / 1e9).toFixed(0)} GB frei`;
}

window.jarvis.bei("system", (w) => {
  $("cpu-zahl").textContent = prozent(w.cpu);
  balken("cpu", w.cpu);
  $("ram-zahl").textContent = prozent(w.ram);
  balken("ram", w.ram, { warnung: 0.85, kritisch: 0.95 });
  $("speicher-zahl").textContent = w.speicher == null ? "–" : `${prozent(w.speicher)}, ${groesse(w.speicherFrei)}`;
  balken("speicher", w.speicher, { warnung: 0.85, kritisch: 0.95 });
  $("akku-titel").textContent = w.laedt ? "Akku (lädt)" : "Akku";
  $("akku-zahl").textContent = prozent(w.akku);
  balken("akku", w.akku, { warnung: 0.8, kritisch: 0.9, umgekehrt: true });
  $("rechner").textContent = w.rechner;
  $("laufzeit").textContent = dauer(w.laufzeit);
});

// --- Uhr ---------------------------------------------------------------------

function uhr() {
  const jetzt = new Date();
  $("uhrzeit").textContent = jetzt.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  $("sekunden").textContent = String(jetzt.getSeconds()).padStart(2, "0");
  $("datum").textContent = jetzt.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
uhr();
setInterval(uhr, 1000);

// --- Bedienung ---------------------------------------------------------------

function zuhoeren() {
  if (BESCHAEFTIGT.has(zustand.status)) return;
  window.jarvis.befehl({ cmd: "zuhoeren" });
  zustand.status = "hoeren";
  zustandAnzeigen();
}

$("mikro").addEventListener("click", zuhoeren);
$("reaktor-knopf").addEventListener("click", zuhoeren);

$("eingabe").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("textfeld").value.trim();
  if (!text || zustand.status === "laden") return;
  window.jarvis.befehl({ cmd: "text", text });
  $("textfeld").value = "";
});

$("neu").addEventListener("click", () => {
  window.jarvis.befehl({ cmd: "neu" });
  $("verlauf").innerHTML = "";
  untertitel("");
});

$("neustart").addEventListener("click", () => {
  $("meldung").hidden = true;
  zustand.status = "laden";
  zustandAnzeigen();
  window.jarvis.befehl({ cmd: "neustart" });
});

document.addEventListener("keydown", (e) => {
  const imTextfeld = document.activeElement === $("textfeld");
  if (e.key === "Escape") {
    window.jarvis.befehl({ cmd: "abbrechen" });
    if (imTextfeld) $("textfeld").blur();
    return;
  }
  if (e.code === "Space" && !imTextfeld && !e.repeat && document.activeElement.tagName !== "BUTTON") {
    e.preventDefault();
    zuhoeren();
  }
});

// --- Reaktor (Canvas) -------------------------------------------------------

const leinwand = $("reaktor");
const ctx = leinwand.getContext("2d");
const wenigBewegung = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const FARBEN = {
  holo: [92, 225, 255],
  bernstein: [255, 184, 77],
  alarm: [255, 90, 79],
};

// Wie schnell sich die Ringe je nach Zustand drehen
const TEMPO = { laden: 1.2, bereit: 0.25, hoeren: 0.7, erkennen: 1.4, denken: 1.8, arbeiten: 2.4, sprechen: 0.6, fehler: 0.3 };

let winkel = 0;
let aktuelleFarbe = [...FARBEN.holo];
let letzteZeit = performance.now();

function groesseAnpassen() {
  const dpr = window.devicePixelRatio || 1;
  const r = leinwand.getBoundingClientRect();
  leinwand.width = Math.round(r.width * dpr);
  leinwand.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(groesseAnpassen).observe(leinwand);

function rgba([r, g, b], a) {
  return `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${a})`;
}

function bogen(cx, cy, radius, start, laenge, breite, farbe, alpha, leuchten = 0) {
  ctx.beginPath();
  ctx.arc(cx, cy, radius, start, start + laenge);
  ctx.lineWidth = breite;
  ctx.strokeStyle = rgba(farbe, alpha);
  ctx.shadowBlur = leuchten;
  ctx.shadowColor = rgba(farbe, 0.9);
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function zeichnen(jetzt) {
  const dt = Math.min(0.05, (jetzt - letzteZeit) / 1000);
  letzteZeit = jetzt;

  const z = sichtbarerZustand();
  const ziel = z === "arbeiten" ? FARBEN.bernstein : z === "fehler" ? FARBEN.alarm : FARBEN.holo;
  aktuelleFarbe = aktuelleFarbe.map((c, i) => c + (ziel[i] - c) * 0.08);
  const f = aktuelleFarbe;

  // Pegel weich nachführen
  zustand.pegel += (zustand.pegelZiel - zustand.pegel) * 0.3;
  zustand.pegelZiel *= 0.86;
  const pegel = zustand.pegel;

  winkel += dt * (TEMPO[z] || 0.3) * (wenigBewegung ? 0.15 : 1);

  const b = leinwand.clientWidth;
  const h = leinwand.clientHeight;
  const cx = b / 2;
  const cy = h / 2;
  const S = Math.min(b, h);
  ctx.clearRect(0, 0, b, h);

  // 1) Äußerer Skalenring
  const rA = S * 0.47;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(winkel * 0.15);
  for (let i = 0; i < 120; i++) {
    const lang = i % 10 === 0;
    const a = (i / 120) * Math.PI * 2;
    const r1 = rA - (lang ? 12 : 5);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.lineTo(Math.cos(a) * rA, Math.sin(a) * rA);
    ctx.strokeStyle = rgba(f, lang ? 0.7 : 0.28);
    ctx.lineWidth = lang ? 1.6 : 1;
    ctx.stroke();
  }
  ctx.restore();
  bogen(cx, cy, rA + 6, 0, Math.PI * 2, 1, f, 0.18);

  // 2) Segmentierte Bögen, gegenläufig
  const rB = S * 0.405;
  for (let i = 0; i < 3; i++) {
    bogen(cx, cy, rB, -winkel * 0.45 + (i * Math.PI * 2) / 3, Math.PI * 0.5, 3, f, 0.75, 8);
  }
  for (let i = 0; i < 6; i++) {
    bogen(cx, cy, rB - 9, winkel * 0.3 + (i * Math.PI) / 3, Math.PI * 0.12, 1.4, f, 0.45);
  }

  // 3) Gestrichelter Ring
  const rC = S * 0.35;
  ctx.save();
  ctx.setLineDash([2, 7]);
  bogen(cx, cy, rC, winkel * 0.2, Math.PI * 2, 1.2, f, 0.5);
  ctx.restore();

  // 4) Radar-Bogen beim Nachdenken/Arbeiten
  if (z === "denken" || z === "arbeiten" || z === "erkennen" || z === "laden") {
    const start = winkel * 2.2;
    for (let k = 0; k < 14; k++) {
      bogen(cx, cy, rC - 8, start - k * 0.05, 0.05, 6, f, 0.55 * (1 - k / 14));
    }
  }

  // 5) Klang-Ring: Striche, die auf die Stimme reagieren
  const rD = S * 0.255;
  const striche = 96;
  const aktivitaet = z === "hoeren" || z === "sprechen" ? pegel : pegel * 0.3;
  for (let i = 0; i < striche; i++) {
    const a = (i / striche) * Math.PI * 2 - Math.PI / 2;
    const welle =
      Math.sin(i * 0.55 + jetzt / 180) * 0.5 + Math.sin(i * 1.7 - jetzt / 260) * 0.5;
    const laenge = 3 + aktivitaet * S * 0.075 * (0.55 + 0.45 * welle);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * rD, cy + Math.sin(a) * rD);
    ctx.lineTo(cx + Math.cos(a) * (rD + laenge), cy + Math.sin(a) * (rD + laenge));
    ctx.strokeStyle = rgba(f, 0.35 + aktivitaet * 0.6);
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // 6) Innerer Ring + Kern
  const rE = S * 0.18;
  bogen(cx, cy, rE, 0, Math.PI * 2, 2.5, f, 0.9, 18);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + winkel * 0.6;
    bogen(cx, cy, rE - 10, a, Math.PI * 0.13, 5, f, 0.6);
  }

  const atmen = z === "bereit" && !wenigBewegung ? Math.sin(jetzt / 900) * 0.04 : 0;
  const rKern = S * 0.105 * (1 + pegel * 0.35 + atmen);
  const verlauf = ctx.createRadialGradient(cx, cy, 0, cx, cy, rKern * 1.9);
  verlauf.addColorStop(0, "rgba(255, 255, 255, 0.95)");
  verlauf.addColorStop(0.25, rgba(f, 0.9));
  verlauf.addColorStop(0.6, rgba(f, 0.25));
  verlauf.addColorStop(1, rgba(f, 0));
  ctx.fillStyle = verlauf;
  ctx.beginPath();
  ctx.arc(cx, cy, rKern * 1.9, 0, Math.PI * 2);
  ctx.fill();

  bogen(cx, cy, rKern, 0, Math.PI * 2, 1.5, [255, 255, 255], 0.55);

  requestAnimationFrame(zeichnen);
}

groesseAnpassen();
zustandAnzeigen();
requestAnimationFrame(zeichnen);

// Gemeinsam für Editor- und Widget-Fenster: zeigt den JARVIS-Zustand an
// (Punkt + Text) und färbt das Fenster passend ein.

(function () {
  const TEXTE = {
    laden: "Startet…",
    bereit: "Bereit",
    hoeren: "Hört zu",
    erkennen: "Versteht…",
    denken: "Denkt nach…",
    arbeiten: "Arbeitet…",
    sprechen: "Spricht",
    fehler: "Fehler",
  };
  let status = "laden";
  let spricht = false;
  let fehlerBis = 0;

  function anzeigen() {
    let z = status;
    if (Date.now() < fehlerBis) z = "fehler";
    else if (status === "bereit" && spricht) z = "sprechen";
    else if (status === "sprechen" && !spricht) z = "bereit";
    document.body.dataset.zustand = z;
    document.querySelectorAll(".jarvis-status").forEach((el) => (el.textContent = `JARVIS: ${TEXTE[z] || z}`));
  }

  window.jarvis.bei("jarvis", (e) => {
    if (e.typ === "status") status = e.wert;
    if (e.typ === "sprechen") spricht = e.aktiv;
    if (e.typ === "fehler") fehlerBis = Date.now() + 2500;
    if (e.typ === "beendet") status = "fehler";
    anzeigen();
  });
  setInterval(anzeigen, 1000);
  anzeigen();
})();

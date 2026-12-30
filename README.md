# Scanner

Foto aufnehmen → Blatt wird erkannt, entzerrt und aufgehellt → als PDF über das iOS-Teilen-Menü verschicken
(Mail, WhatsApp, iMessage …). Web-App für den Home-Bildschirm, läuft offline, nichts wird hochgeladen.

- `app/` – die komplette App, ohne Build und ohne Abhängigkeiten
  - `scan.js` – Blatterkennung, Entzerren, Aufhellen, PDF (getestet)
  - `app.js` – Oberfläche
- `npm install && npm test` – Tests
- `npm start` – lokal unter http://localhost:8080

Veröffentlichen: *Settings → Pages → Source: GitHub Actions*, dann Push auf `main`.

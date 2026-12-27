# Teilo

Android-App, die 3D-Modelle in druckbare Teile zerlegt. Arbeitet komplett offline.

- Öffnet 3MF, STL und OBJ
- Teilt bemalte Modelle nach Farbe, mit einstellbarer Farbtiefe und Spiel
- Schneidet mit einer frei drehbaren Ebene
- Setzt Zapfen mit passenden Löchern oder lose Dübel zwischen Teile
- Bemalt Modelle ohne Farben (Fläche füllen, Pinsel) und trennt lose Stücke
- Speichert 3MF mit Filamentnummern für Anycubic Slicer Next, oder STL

## Aufbau

- `web/src/core`: Dateien lesen und schreiben, Körper berechnen (ohne Oberfläche)
- `web/src`: Oberfläche und 3D-Ansicht
- `android`: Hülle, die die fertige Web-App einpackt und Dateien öffnet und speichert

## Entwickeln

```bash
cd web && npm ci
npm test          # Rechenkern
npm run e2e       # ganze App im Browser (braucht Playwright mit Chromium)
npm run build
cd ../android && gradle assembleDebug
```

GitHub Actions baut bei jedem Push eine APK. Für eine feste Signatur diese zwei Secrets anlegen:
`TEILO_KEYSTORE_BASE64` (die Schlüsseldatei als Base64) und `TEILO_KEYSTORE_PASSWORD`.
Ohne Secrets entsteht nur eine Testversion, die sich nicht über eine signierte installieren lässt.

Teilo ist ein eigenständiges Projekt und gehört nicht zu Anycubic.

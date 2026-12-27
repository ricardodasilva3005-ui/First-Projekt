# Teilo – Bauplan

Status: Entwurf, wartet auf Freigabe
Mit (Vorschlag) markierte Punkte sind Entscheidungen von Claude und noch nicht bestätigt.

## Worum es geht

Teilo ist eine Android-App, die 3D-Modelle in druckbare Teile zerlegt. Sie ist für das
Galaxy Z Fold 7 gedacht, arbeitet komplett offline und liefert Dateien für den
Anycubic Slicer. Vorbild für die Funktionen ist split3mf.com (heute Rivlo3D).

Name (Vorschlag): **Teilo**, von „teilen“. Eine kurze Websuche fand keine
gleichnamige 3D-Druck-App. Das ist keine Markenprüfung. Vor einer Veröffentlichung
im Play Store und bei DPMA/EUIPO nachsehen.

## Ziele

1. **Offline zuerst.** Alles läuft auf dem Handy, auch direkt nach der Installation.
   Die App hat keine Internet-Berechtigung.
2. Passt zu Anycubic Slicer Next.
3. Bequem auf dem äußeren und dem inneren Bildschirm des Fold 7.
4. Später an andere weiterzugeben.

## Was Teilo nicht ist

- Kein Slicer: Druckdateien (G-Code) erzeugt weiter der Anycubic Slicer.
- Kein Konto, keine Werbung, keine Statistik, keine Cloud.
- Keine Kopie: kein Code, Name, Logo oder Design von split3mf/Rivlo3D oder Anycubic.

Ein Fehlschlag wäre: Die App braucht doch Internet, Teile haben unbemerkt Löcher,
oder der Slicer öffnet die Datei nicht.

## Geprüfte Wege

| Weg | Dafür | Dagegen |
|---|---|---|
| **Android-App (APK)** – gewählt | nie Internet nötig, öffnet 3MF direkt | Warnung „unbekannte Quelle“ |
| Web-App | keine Installation | einmal Internet, Browserdaten löschbar |
| Einzelne HTML-Datei | sehr einfach | umständlicher Umgang mit Dateien |

Innerer Aufbau (Vorschlag): Oberfläche und Rechenkern in TypeScript, vollständig in die
APK eingepackt und in einer schlanken Kotlin-Hülle angezeigt. 3D-Ansicht mit three.js
(MIT), Körperberechnung mit Manifold (Apache 2.0). Beide erlauben die Weitergabe.
Eine rein native App wäre etwas sparsamer mit Speicher, lässt sich aber hier schlechter
automatisch testen.

## Stufe 1 – wird jetzt gebaut

### Öffnen
- 3MF, STL (binär und Text) und OBJ, über „Öffnen“ in der App oder über
  „Öffnen mit“/„Teilen“ aus anderen Apps.
- Aus 3MF: Teile, Positionen, Maßeinheit und Farben. Unterstützte Farbangaben:
  - Bemalung von Anycubic Next, Orca und Bambu (`paint_color`)
  - Bemalung von Prusa (`slic3rpe:mmu_segmentation`)
  - Farbe pro Teil (`extruder` in `Metadata/model_settings.config`)
  - Standard-3MF-Farben (Basismaterialien und Farbgruppen)
- Fein bemalte Dreiecke werden in ihre Unterdreiecke zerlegt, damit Farbkanten stimmen.
- STL enthält keine Farben. „Nach Farbe teilen“ ist dann aus, mit kurzer Erklärung.

### Ansehen
- Ein Finger dreht, zwei Finger zoomen und verschieben.
- Teileliste mit Farbe, Maßen und Auge zum Ausblenden. Antippen wählt ein Teil aus.

    Aufgeklappt                       Zugeklappt
    +------------------+----------+   +-----------+
    |                  | Werkzeuge|   |           |
    |    3D-Modell     |----------|   | 3D-Modell |
    |                  | Teile    |   |           |
    |                  | o Rot    |   +-----------+
    |                  | o Weiß   |   | Teile     |
    +------------------+----------+   | Werkzeuge |
                                      +-----------+

Auf- und Zuklappen darf die Arbeit nicht verlieren. Sprache: Deutsch.

### Nach Farbe teilen
- Die Farbe mit der größten Fläche wird der Grundkörper. Er lässt sich ändern. (Vorschlag)
- Jede andere Farbe wird ein eigener Körper mit einstellbarer Tiefe, Start 2 mm.
  Im Grundkörper entsteht die passende Vertiefung. (Vorschlag)
- Grund: Bemalung hat keine Dicke. Ohne Tiefe wäre ein Farbfleck auf einer flachen Seite
  nicht druckbar.
- Treffen sich mehrere Farben, dürfen sich die Körper nicht überlappen.
- Spiel für einzeln gedruckte Teile: 0 bis 0,5 mm, Start 0. (Vorschlag)

### Gerader Schnitt
- Ebene für X, Y oder Z wählen, verschieben und drehen, auch per Zahleneingabe.
- Schneidet das gewählte Teil oder alle sichtbaren. Schnittflächen werden geschlossen.
- Bemalung bleibt auf den Außenflächen erhalten, neue Flächen bekommen die Teilfarbe.

### Rückgängig
- Rückgängig/Wiederholen für jede Aktion, begrenzt nach Speicherbedarf.

### Speichern
- Alles zusammen als 3MF oder ausgewählte Teile einzeln als 3MF/STL.
- Speichern in einen Ordner oder über „Teilen“ weitergeben.
- Die Originaldatei wird nie überschrieben.
- 3MF speichert pro Teil die **Filamentnummer** (Platz 1 bis 16). Welche Farbe dort liegt,
  bestimmt der Slicer. Druckereinstellungen werden nicht übernommen. (Vorschlag)

### Probleme
- Undichte Modelle werden vorsichtig repariert. Gelingt es nicht, sagt die App das und
  speichert kein Teil stillschweigend als „fertig“.
- Lange Berechnungen laufen im Hintergrund, mit Anzeige und Abbrechen.
- Zu große oder defekte Dateien führen zu einer verständlichen Meldung.
- Richtwert: 500.000 Dreiecke sollen flüssig bedienbar sein. Am Fold 7 zu prüfen.

## Spätere Stufen – jeweils eigener Plan

2. Verbinder (Zapfen/Löcher mit Spiel), Teilen auf Druckergröße. Dafür wird das
   Druckermodell gebraucht.
3. Schnitt entlang einer gezeichneten Linie, Bemalen.

## Bauen und weitergeben

- GitHub Actions baut die APK. Paketname `app.teilo.mobile`, ab Android 10. (Vorschlag)
- Eine feste Signatur sorgt dafür, dass Updates über die alte Version passen. Der Schlüssel
  kommt nie ins Projekt, sondern als Secret zu GitHub. Der Nutzer behält eine Sicherung.
- Zuerst nur privat. Veröffentlichung über GitHub oder Play Store ist eine spätere,
  eigene Entscheidung, ebenso die Lizenz.
- Die App enthält eine Seite mit den Lizenzen der verwendeten Bausteine.

## Wann Stufe 1 fertig ist

Automatisch geprüft:
- Beispieldateien in allen Formaten und Farbvarianten werden richtig gelesen.
- Alle erzeugten Teile sind geschlossen. Beim geraden Schnitt, und beim Farbteilen mit
  Spiel 0, bleibt das Gesamtvolumen gleich (Rundung ausgenommen).
- Gespeicherte Dateien lassen sich wieder öffnen, mit denselben Teilen und Nummern.
- Die fertige APK enthält keine Internet-Berechtigung.
- Bedienung in beiden Bildschirmgrößen des Fold 7.

Vom Nutzer geprüft, da hier weder Handy noch Slicer vorhanden sind:
- Installation und Bedienung im Flugmodus auf dem Fold 7.
- Datei öffnet in Anycubic Slicer Next, Teile und Filamentnummern stimmen.

## Offen

- Benutzt du Slicer Next oder den älteren Anycubic Slicer? Annahme: Slicer Next.

## Technische Grundlage

Im öffentlichen Quellcode von ANYCUBIC-3D/AnycubicSlicerNext nachgesehen:
`src/libslic3r/Format/bbs_3mf.cpp`, `3mf.cpp` und `TriangleSelector.cpp`. Nur das
Dateiformat wird nachgebaut, kein Code übernommen.

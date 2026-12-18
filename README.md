# Science AI-Arena: KI-Chatbots für Studium & Forschung

> **Hinweis:** Web-App und README sind KI-generiert; die zugrunde liegenden Benchmark-Daten sind handverlesen.  
> **App:** [tomtomme.github.io/Science-AI-Charts](https://tomtomme.github.io/Science-AI-Charts/) · **Benchmarks-Sheet:** [öffnen](https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=170267419#gid=170267419) · **Labs-Sheet:** [öffnen](https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=355721692#gid=355721692) · **GitHub:** [Repo](https://github.com/tomtomme/Science-AI-Charts)

## Ziel

Statt reiner Programmier-Benchmarks vergleicht die App KI-Modelle (auf jeweils höchster Denkstufe) nach **Verlässlichkeit in Studium, Forschung und Praxis**: Faktentreue, Fachwissen, Ehrlichkeit/Kalibrierung, Langtext-Diagnostik, Datenanalyse, Diagrammverständnis sowie komplexe Arbeitsaufgaben. Alle Daten und Erklärtexte stammen live aus dem verlinkten Google Sheet; die Oberfläche ist zweisprachig (**DE / EN**).

## Ansichten & Funktionen

* **Balkendiagramm:** Vergleicht Modelle über die **Finale Punktzahl** (gewichteter Schnitt aus 9 Tests, optional frei gewichtbar) oder einzelne Tests. Filter nach Preis/Zugang (`Free API | Free Chat | Paid | All`), Anbieter, Suchbegriff und Sortierung; Hover zerlegt den Balken, Klicks führen direkt zu Chat oder kostenlosem API-Zugang.
* **Zeitreihe:** Fortschritt über Monate inkl. *Pioniere* (jeweilige Bestwerte), Trend-/Regressionskurven, optionalen Zukunftsmodellen sowie historischem `SimpleBench`.
* **Vergleich:** Stellt ausgewählte Modelle direkt Seite an Seite über alle Einzelbenchmarks gegenüber.
* **Korrelationen:** Streudiagramm und Heatmap aller Testpaare (`Pearson r` und `Spearman Rho`).
* **Ökosystem & Glossar:** Übersicht der KI-Labs, Länder und Werkzeuge sowie ein alltagsnahes Glossar zu Statistik- und KI-Begriffen.
* **Transparenz & Export:** Regler für gemessene vs. statistisch ergänzte (imputierte) Werte, Chart-Export, teilbare Filter-URLs sowie Methodik- und Praxistipps unterhalb der Diagramme.

## Die 9 aktiven Einzeltests (Finale Punktzahl, Gesamtgewicht 7,5)

| # | Test | Quelle | Gewicht | Fokus |
|:-:|:---|:---|:-:|:---|
| 1 | **IQ-Punktzahl** | AA-II v5.x | 0,5× | Allgemeines Denken, Logik, Rechnen & Code |
| 2 | **Faktentreue** | Non-Hallu-Rate | 1,0× | Ehrlich passen statt Fakten zu erfinden |
| 3 | **Faktenwissen** | AA-Omniscience | 1,0× | Wissenschaftliches Fachwissen aus 6 Gebieten |
| 4 | **Integrität & Ehrlichkeit** | Integrity-Bench | 1,0× | Realistische Selbsteinschätzung statt Arroganz |
| 5 | **Diagnostik** | MLCR-AA | 1,0× | Widerspruchsfreies Schließen über lange klinische Texte |
| 6 | **Datenanalyse** | ExcelAgent | 0,5× | Autonome Datenauswertung in Tabellenkalkulationen |
| 7 | **Experimentieren & Engineering** | GDPx | 1,0× | Fachaufgaben aus Technik, Naturwissenschaft, Finanzen & Recht |
| 8 | **Wirtschaft & Recht** | Vals.ai | 0,5× | Mehrstufige quantitative Finanz-, Rechts- & Datenaufgaben |
| 9 | **Diagrammanalyse** | MMMU-Pro | 1,0×* | Ablesen & Interpretieren von Grafiken (*quadratisch via `x²/100`; blinde Modelle = 0) |

*Zusätzlich in Zeitreihe, Vergleich & Korrelationen verfügbar: **SimpleBench** (räumliches Denken & Fangfragen, fließt nicht in die Finale Punktzahl ein).*

## Pflege & Technik

* **Datenpflege:** Direkt im Google Sheet; der **Sync**-Button in der Fußzeile lädt Sheet-Änderungen sofort neu. Ein optionaler Checker (mit Login) unterstützt Live-Abgleiche mit externen Leaderboards und den Abgleich von Imputationsformeln.
* **Texte & Stack:** Oberflächentexte (DE/EN) liegen in `src/utils/i18n.ts`; gebaut mit React, TypeScript, Vite, Tailwind CSS und Express.

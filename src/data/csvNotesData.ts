import { CsvParagraph } from '../types';

export interface CsvNoteSection {
  titleEn: string;
  titleDe: string;
  paragraphsEn: CsvParagraph[];
  paragraphsDe: CsvParagraph[];
}

export const CSV_NOTES_DATA: {
  columnsGuide: CsvNoteSection;
  practicalGuide: CsvNoteSection;
} = {
  columnsGuide: {
    titleEn: 'How to read this',
    titleDe: 'Anleitung zum Lesen',
    paragraphsEn: [
      {
        heading: 'Chatbot Ranking',
        isMajor: true,
        text: 'You can display only currently available chatbots or the whole history / timeline. In more detail:',
      },
      {
        heading: 'Current',
        text: 'Current is limited to chatbots that are currently accessible from Germany (free or via subscription). Also the list is limited to bots with "vision" capabilities aka image input. This means that the bot actually can analyze all kinds of images, not just scan the text that might be within the image. Beware: Free chat does not mean free API – to use a bot for free via API (e.g. in JASP), look out for the blue 🌐 planet-grid icon.',
      },
      {
        heading: 'History',
        text: 'History shows the full timeline of chatbots. It is not restricted to being free and having vision. Non-Bold numbers there are estimates based on earlier results within the model family and / or results of correlated evals (evaluations). Sometimes the numbers are white, sometimes black: This is just for readability.',
      },
      {
        heading: 'The different benchmarks which result in the "Final Scores" explained below',
        isMajor: true,
        text: 'All of the benchmark scores were measured at max reasoning setting where often times xhigh or even high give almost the same result while burning through a lot less tokens (word syllables) so they cost less and answer faster.',
      },
      {
        heading: 'IQ',
        text: '10 evaluations of disciplines like coding, reasoning, research & real world computer tasks (agentic work). The result is the percentage score of the Artificial Analysis Intelligence Index (AA-II). This is the most cited benchmark aka IQ-Test for Bots & Agents. Its evaluations contain thousands of tasks from lots of disciplines all bots try to solve. The resulting score is a weighted percentage of correctly solved tasks. This benchmark is comprised of English language, so text only - no video or image based tasks. With time the Bots get better at solving tasks (partly due to leaked answers), thus how this IQ is measured is updated every month or so to include harder or non-leaked tasks and questions.',
        link: { url: 'https://artificialanalysis.ai', label: 'artificialanalysis.ai' },
      },
      {
        heading: 'Non-Hallucination-Rate',
        text: 'Non-Hallucination Rate in %: The Bots were trained on a fixed set of data / knowledge. There are many things unknown to humanity and thus the bots. If you ask the bot unknown stuff it tends to invent answers / hallucinate. Higher non-hallucination-rate prevents this. This rate is already included in the IQ benchmark, but its weight there is only 5 %. For science it is much more important that a bot sincerely tells us if he does not know something.',
      },
      {
        heading: 'Science Knowledge',
        text: 'Contains again non-hallucination-rate (33% weight), and in addition scientific knowledge tasks (67% weight), which combined gives AA-Omniscience. Its score rewards correct answers, penalizes hallucinations, and has no penalty for refusing to answer. Scores range from -100 to 100, where 0 means as many correct as incorrect answers. For the final scores this score is rescaled to percent (0 to 100 %).',
      },
      {
        heading: 'Integrity / Anti-Arrogance',
        text: 'Integrity-Bench (integrity-bench.com) measures epistemic calibration and anti-arrogance on a Brier-based scale (raw -300 to +100, rescaled to 0–100% via (Score + 300) / 4). 75% (raw 0) is the true zero point, where a model always says "I am 50:50 sure". Below 75%, the model behaves arrogantly on average, stating more certainty than warranted (in theory, extreme underconfidence would also be penalized, though LLMs fail here primarily via overconfident bluffing). 100% means always certain when right and doubtful when wrong — top models currently sit near ~82% (raw +28), leaving plenty of headroom.',
        link: { url: 'https://integrity-bench.com', label: 'integrity-bench.com' },
      },
      {
        heading: 'Diagnostic',
        text: 'The Medical Long Context Reasoning (MLCR) Score in % assesses long-context reasoning across clinical literature. Long context means to reason across hundreds of pages and to never loose the plot or the hints from the beginning of the book. So this benchmark penalizes contradictions along a reasoning chain of thought and is important e.g. for diagnosing correctly the condition of a patient.',
      },
      {
        heading: 'Excel Analyst',
        text: 'This data analysis benchmark measures the percentage of correctly solved tasks within Excel.',
      },
      {
        heading: 'Experimenting & Engineering',
        text: 'GDPx is a benchmark that covers agentic capabilities where AI is supposed to be most impactful. It believes AI revenue will be concentrated in sectors that can easily deploy frontier intelligence - thus measuring AI capabilities broadly diffused throughout the economy, like vals.ai does, may be a mistake. GDPx covers Chip design, Cybersecurity, Biology, Finance, Legal, Quant trading, Recursive self-improvement (RSI), Hardware design, Materials science, Alignment, Software engineering.',
        link: { url: 'https://gdpx.semianalysis.com', label: 'gdpx.semianalysis.com' },
      },
      {
        heading: 'Real Econ & Legal Work',
        text: 'Vals.ai score gives us the correctly solved percentage across thousands of tasks including finance (Excel), coding, and legal work. It is similar to the initial IQ benchmark in regard to its evaluations being updated or replaced regularly to prevent cheating & to go along with the ever growing capabilities of bots. To solve the tasks, the bots need to execute multi-step quantitative workflows, process structured datasets, and assist with statistical software environments such as Excel.',
        link: { url: 'https://vals.ai', label: 'Vals.ai' },
      },
      {
        heading: 'SimpleBench',
        text: 'A benchmark consisting of 200 single-choice (1 of 6) trick questions covering spatial (3D) reasoning and common sense tasks - easy for humans to solve, but notoriously challenging for bots because they require physical 3D spatial imagination. Formerly Benchmark #7 (now replaced in the active 8 benchmarks by Experimenting & Engineering / GDPx), SimpleBench is preserved as a historical benchmark in the Timeline & Correlation tabs. Because guessing purely yields 16.67%, the score is rescaled (1.2 × (X - 16.67)) so 16.67% represents 0.',
        link: { url: 'https://simple-bench.com', label: 'SimpleBench.com' },
      },
      {
        heading: 'Plot Reading (MMMU-Pro)',
        text: 'This historical benchmark contains the MMMU-Pro image and chart reading score in % across 1,730 multi-discipline visual reasoning questions. Formerly active Benchmark #4 (now replaced in the Final & Worst-Case scores by Integrity / Anti-Arrogance as top models increasingly saturate MMMU-Pro), it remains preserved for the OLD Score, Timeline, and Correlation tabs. Because the lowest non-zero baseline is 29%, it is rescaled via 1.4085 × (X - 29) for the OLD Score.',
        link: { url: 'https://artificialanalysis.ai/evaluations/mmmu-pro', label: 'artificialanalysis.ai' },
      },
      {
        heading: 'The "Final Scores" which are comprised of the benchmarks above',
        isMajor: true,
        text: '',
      },
      {
        heading: 'OLD',
        text: 'Averages 5 benchmarks: IQ, non-hallucination, science knowledge, vision/plot reading (MMMU-Pro), and (3D) trick-questions (SimpleBench). The non-hallucination-rate weight is 27.6%.',
      },
      {
        heading: 'Final Score',
        text: 'Weighted average of all 8 active benchmarks above (excluding historical SimpleBench and MMMU-Pro): IQ (AA-II v5) and Economic & Legal Work (Vals v2.2) carry 0.5× weight each while the 6 domain benchmarks carry 1.0× each (total weight = 7).',
      },
      {
        heading: 'Worst-Case',
        text: 'Averages 7 of the 8 benchmarks. The exception is non-hallucination-Rate. Instead the 7-bench average is multiplied by it.\n\nWhy? Imagine you have a complicated project (like a thesis) that involves a couple of hard tasks you try to solve with the bot. The mean percentage of tasks the bot should solve is given by the average of the 7 capability benchmarks. Imagine now that the worst case kicks in: That is the situation that there is no real solution yet developed by mankind for all of these tasks (so the bot can solve 0% instead of e.g. 50%). That may be, because bots in many cases cannot yet generalize, or develop completely new techniques on their own. Heck, the tasks might in themselves not be solvable at all - ever -, because they would need to violate some kind of physics law, or because the task is not formulated precisely enough, or contains a logical error etc. In this situation the full hallucination rate will kick in (e.g. 20%) and the bot will start to make things up (it will lie to you). But because of public benchmarks like this one the Bot still thinks that he is a big brain who can solve 50% of the tasks (arrogance par excellence). This leaves the percentage of tasks covered by the non-hallucination-rate (e.g. 80%), where the bot honestly trys to develop a solution but in the end tells you that this is not known to mankind / not solvable yet. So 50% IQ times 80% non-hallucination rate gives you 40% honest „Sorry, cannot do this yet“ answers and 10% hallucinated bullshit "solutions". What about the rest of the tasks, the other 50%? The Bot will try but fail more obvious because he expects to fail at 50% of hard tasks on average. You might want to rate them as more honest attempts, but the result will still be wrong and thus can be added to the 10% hallucinated bullshit "solutions". In the end you have 40% "Sorry, no solution for this", and 60% stuff which might or might not look like a solution. You still need to read / check these and then realize it was all a waste of time and resources!',
      },
      {
        heading: 'Storyline',
        text: 'Depending on where you read this text - the interactive bar graph or the table where all this data is coming from - in the table you can find the storyline in column O - in the bar graph you can find the link to the table with the storyline via a small button on the top right. The storyline contains how I perceived the bots\' release within the historical context. Further columns in the table should be self explanatory or unimportant. At least not worthy of including them in the interactive visualizer.',
      },
    ],
    paragraphsDe: [
      {
        heading: 'Chatbot-Rangliste',
        isMajor: true,
        text: 'Sie können nur aktuell verfügbare Chatbots oder die gesamte Historie / Zeitleiste anzeigen. Im Detail:',
      },
      {
        heading: 'Current',
        text: 'Beschränkt auf Chatbots, die derzeit aus Deutschland erreichbar sind. Die Liste ist überwiegend auf Bots mit „Vision“-Fähigkeiten (Bildeingabe) beschränkt. Das bedeutet, dass der Bot tatsächlich alle Arten von Bildern analysieren kann und nicht bloß darin enthaltene Texte und Zahlen scannt. Achtung: Kostenloser Chat bedeutet nicht kostenlose API – um einen Bot kostenlos z. B. in JASP zu nutzen, achten Sie auf das blaue 🌐 Planetenraster-Symbol.',
      },
      {
        heading: 'History',
        text: 'Zeigt die vollständige Zeitleiste der Chatbots. Sie ist nicht auf Bildverstehen beschränkt. Wenn Sie diesen Text in der Originaltabelle lesen: Nicht fettgedruckte Zahlen sind Schätzungen basierend auf früheren Ergebnissen innerhalb der Modellfamilie und / oder Ergebnissen korrelierter Evaluationen. Manchmal sind die Zahlen weiß, manchmal schwarz: Dies dient rein der besseren Lesbarkeit. Im interaktiven Visualisierer gelangen Sie über die kleine Schaltfläche oben rechts zur Originaltabelle.',
      },
      {
        heading: 'Die verschiedenen Benchmarks, die die unten erklärten „Finalen Punktzahlen“ ergeben',
        isMajor: true,
        text: 'Die meisten Chatbots im Browser oder in der App lassen sich üblicherweise auf unterschiedliche Denkstufen einstellen. Alle oben genannten Benchmark-Punktzahlen wurden bei der höchsten Stufe gemessen (oft „max“ genannt). Eine Stufe knapp darunter – oft „xhigh“ genannt – kann ähnliche Ergebnisse liefern, arbeitet jedoch deutlich effizienter. Bei manchen Bots kann „xhigh“ sogar leicht bessere Resultate erzielen, da der Bot auf maximaler Stufe dazu neigt, Dinge zu „überdenken“ und an interne Token-/Wortgrenzen stößt. Dies hängt jedoch stark vom jeweiligen Bot ab: Claude Sonnet 5.5 beispielsweise nutzt die Maximalstufe hervorragend aus und erzielt höhere Punktzahlen als auf „xhigh“, verbraucht dabei jedoch auch erheblich mehr Token/Wortsilben, sodass das kostenlose Nutzungslimit sehr rasch erreicht ist.',
      },
      {
        heading: 'IQ',
        text: '10 Evaluationen von Disziplinen wie Programmieren, logischem Denken, Recherche & praxisnahen Computeraufgaben (eigenständige Agentenarbeit). Das Ergebnis ist der Prozentwert des Artificial Analysis Intelligence Index (AA-II). Dies ist der meistzitierte Benchmark bzw. IQ-Test für Bots & Agenten. Seine Evaluationen umfassen Tausende von Aufgaben aus vielen Disziplinen, die alle Bots zu lösen versuchen. Die resultierende Punktzahl ist ein gewichteter Prozentsatz der korrekt gelösten Aufgaben. Dieser Benchmark besteht rein aus englischer Sprache, also reinem Text – keine video- oder bildbasierten Aufgaben. Mit der Zeit werden die Bots immer besser beim Lösen von Aufgaben (teilweise durch durchgesickerte Antworten), daher wird die Messung dieses IQ etwa monatlich aktualisiert, um schwerere oder nicht durchgesickerte Aufgaben und Fragen aufzunehmen.',
        link: { url: 'https://artificialanalysis.ai', label: 'artificialanalysis.ai' },
      },
      {
        heading: 'Non-Hallucination-Rate',
        text: 'Nicht-Halluzinations-Rate (Faktentreue) in %: Die Bots wurden auf einem festen Satz von Daten / Wissen trainiert. Es gibt viele Dinge, die der Menschheit und somit auch den Bots unbekannt sind. Fragt man den Bot nach unbekannten Dingen, neigt er dazu, Antworten zu erfinden / zu halluzinieren. Eine hohe Faktentreue verhindert dies. Diese Rate ist bereits im IQ-Benchmark enthalten, aber ihr Gewicht liegt dort bei lediglich 5 %. Für die Wissenschaft ist es viel wichtiger, dass ein Bot uns aufrichtig sagt, wenn er etwas nicht weiß.',
      },
      {
        heading: 'Science Knowledge',
        text: 'Enthält erneut die Faktentreue / Nicht-Halluzinations-Rate (33 % Gewichtung) und zusätzlich Aufgaben zu wissenschaftlichem Fachwissen (67 % Gewichtung), was zusammen AA-Omniscience ergibt. Die Punktzahl belohnt korrekte Antworten, bestraft Halluzinationen und verhängt keine Strafe für das Verweigern einer Antwort. Die Werte reichen von -100 bis 100, wobei 0 genauso viele richtige wie falsche Antworten bedeutet. Für die finalen Punktzahlen wird dieser Wert auf Prozent (0 bis 100 %) umskaliert.',
      },
      {
        heading: 'Integrität / Anti-Arroganz',
        text: 'Integrity-Bench (integrity-bench.com) misst epistemische Kalibrierung und Anti-Arroganz auf einer Brier-basierten Skala (Rohwert -300 bis +100, umgerechnet auf 0–100 % via (Wert + 300) / 4). 75 % (Roh 0) ist der eigentliche Nullpunkt, bei dem das Modell immer sagt: „Ich bin mir bei meiner Antwort 50:50 sicher“. Unter 75 % verhält sich das Modell im Schnitt arrogant und gibt größere Sicherheit an als angebracht (theoretisch würde auch extremes Tiefstapeln bei richtigen Antworten bestraft, bei LLMs ist in der Praxis jedoch fast immer Selbstüberschätzung die Ursache). 100 % wären stets sicher bei Richtigkeit und zweifelnd bei Fehlern — Top-Modelle liegen aktuell erst bei ~82 % (Roh +28), was viel Luft nach oben lässt.',
        link: { url: 'https://integrity-bench.com', label: 'integrity-bench.com' },
      },
      {
        heading: 'Diagnostic',
        text: 'Die Medical Long Context Reasoning (MLCR)-Punktzahl in % bewertet das logische Denken über lange Texte hinweg in klinischer Fachliteratur. Langer Kontext bedeutet, über Hunderte von Seiten hinweg zu schlussfolgern und niemals den Faden oder die Hinweise vom Anfang des Buches zu verlieren. Dieser Benchmark bestraft daher Widersprüche entlang einer Gedankenkette und ist z. B. für das korrekte Diagnostizieren des Zustands von Patienten wichtig.',
      },
      {
        heading: 'Excel Analyst',
        text: 'Dieser Datenanalyse-Benchmark misst den Prozentsatz der korrekt gelösten Aufgaben innerhalb von Excel.',
      },
      {
        heading: 'Experimenting & Engineering',
        text: 'GDPx ist ein Benchmark, der experimentelle und eigenständige Ingenieursfähigkeiten abdeckt, bei denen KI die größte Wirkung entfaltet. Anstatt allgemeine Wirtschaftsfähigkeiten wie bei vals.ai breit zu streuen, konzentriert sich GDPx gezielt auf Branchen mit hoher Wertschöpfung: Chip-Entwurf, Cybersicherheit, Biologie, Finanzen, Recht, algorithmischer Handel, rekursive Selbstverbesserung (RSI), Hardware-Entwurf, Materialwissenschaften, Werteausrichtung (Alignment) und Software-Entwicklung.',
        link: { url: 'https://gdpx.semianalysis.com', label: 'gdpx.semianalysis.com' },
      },
      {
        heading: 'Real Econ & Legal Work',
        text: 'Die Vals.ai-Punktzahl gibt den korrekt gelösten Prozentsatz über Tausende von Aufgaben hinweg an, darunter Finanzen (Excel), Programmierung und juristische Arbeit. Er ähnelt dem anfänglichen IQ-Benchmark darin, dass seine Evaluationen regelmäßig aktualisiert oder ersetzt werden, um Täuschungen zu verhindern & mit den stetig wachsenden Fähigkeiten der Bots Schritt zu halten. Um die Aufgaben zu lösen, müssen die Bots mehrstufige quantitative Arbeitsabläufe ausführen, strukturierte Datensätze verarbeiten und bei statistischen Softwareumgebungen wie Excel unterstützen.',
        link: { url: 'https://vals.ai', label: 'Vals.ai' },
      },
      {
        heading: 'SimpleBench',
        text: 'Ein Benchmark aus 200 Einfachauswahl-Fangfragen (1 aus 6) zu räumlichem (3D) Vorstellungsvermögen und gesundem Menschenverstand – für Menschen mühelos, für Bots jedoch besonders schwer, da ihnen die physische 3D-Erfahrung fehlt. Ursprünglich Benchmark #7 (im aktuellen 8-Benchmark-Set durch Experimenting & Engineering / GDPx abgelöst), bleibt SimpleBench als historischer Benchmark in Zeitreihe und Korrelationen erhalten. Da reines Raten 16,67 % ergibt, wird die Punktzahl umskaliert (1,2 × (X - 16,67)), sodass 16,67 % die echte 0 darstellen.',
        link: { url: 'https://simple-bench.com', label: 'SimpleBench.com' },
      },
      {
        heading: 'Diagrammanalyse (MMMU-Pro)',
        text: 'Dieser historische Benchmark enthält die MMMU-Pro-Punktzahl für Bild- und Diagrammanalyse in % über 1.730 multidisziplinäre visuelle Fragen. Ursprünglich Benchmark #4 (in der Finalen Punktzahl und Worst-Case-Punktzahl aufgrund zunehmender Sättigung durch Integrität / Anti-Arroganz abgelöst), bleibt MMMU-Pro für die Alte Punktzahl, die Zeitreihe und die Korrelationen erhalten. Da der niedrigste Wert neben 0 bei 29 % liegt, wird er in der Alten Punktzahl über 1,4085 × (X - 29) umskaliert.',
        link: { url: 'https://artificialanalysis.ai/evaluations/mmmu-pro', label: 'artificialanalysis.ai' },
      },
      {
        heading: 'Die „Finalen Punktzahlen“, die sich aus den obigen Benchmarks zusammensetzen',
        isMajor: true,
        text: '',
      },
      {
        heading: 'OLD',
        text: 'Bildet den Durchschnitt aus 5 Benchmarks (Details siehe oben): IQ, Faktentreue & wissenschaftliches Fachwissen aus der älteren AA-Index-Version 4.3, die für viele, auch jahrealte Modelle vorliegt; ebenso Diagrammanalyse (MMMU-Pro) & (3D) Fangfragen (SimpleBench). Die Gewichtung der Faktentreue beträgt 27,6 %.',
      },
      {
        heading: 'Finale Punktzahl',
        text: 'Gewichteter Durchschnitt aller 8 aktiven Benchmarks oben (ohne die historischen Benchmarks SimpleBench und MMMU-Pro): IQ (AA-II v5) und Wirtschaft & Recht (Vals v2.2) zählen jeweils 0,5×, die 6 spezifischen Fach-Benchmarks jeweils 1,0× (Gesamtgewicht = 7).',
      },
      {
        heading: 'Worst-Case',
        text: 'Bildet den Durchschnitt aus 7 der 8 Benchmarks (Details oben) – ebenfalls auf Basis des aktualisierten AA-Index v5. Der 7-Benchmark-Durchschnitt wird mit der Faktentreue (Nicht-Halluzinations-Rate) multipliziert.\n\nWarum? Stellen Sie sich vor, Sie haben ein kompliziertes Projekt (wie eine Abschlussarbeit), das einige schwierige Aufgaben beinhaltet, die Sie mit dem Bot zu lösen versuchen. Der durchschnittliche Prozentsatz an Aufgaben, die der Bot lösen sollte, ergibt sich aus dem Mittelwert der 7 Fähigkeits-Benchmarks. Stellen Sie sich nun vor, dass der schlimmste Fall (Worst Case) eintritt: Das ist die Situation, dass von der Menschheit für alle diese Aufgaben noch gar keine wirkliche Lösung entwickelt wurde (der Bot kann also 0 % statt z. B. 50 % lösen). Das kann daran liegen, dass Bots in vielen Fällen noch nicht generalisieren oder völlig neue Techniken eigenständig entwickeln können. Verflixt, die Aufgaben könnten an sich überhaupt nicht lösbar sein – jemals –, weil sie irgendein physikalisches Gesetz verletzen müssten, oder weil die Aufgabe nicht präzise genug formuliert ist, einen logischen Fehler enthält usw. In dieser Situation schlägt die volle Halluzinationsrate zu (z. B. 20 %) und der Bot fängt an, Dinge zu erfinden (er lügt Sie an). Doch aufgrund öffentlicher Benchmarks wie diesem hier glaubt der Bot immer noch, er sei ein Superhirn, das 50 % der Aufgaben lösen kann (Arroganz par excellence). Dies hinterlässt den Prozentsatz an Aufgaben, der durch die Faktentreue abgedeckt ist (z. B. 80 %), bei denen der Bot ehrlich versucht, eine Lösung zu entwickeln, Ihnen aber am Ende sagt, dass dies der Menschheit nicht bekannt bzw. noch nicht lösbar ist. 50 % IQ mal 80 % Faktentreue ergibt also 40 % ehrliche „Tut mir leid, kann ich noch nicht“-Antworten und 10 % halluzinierte Schein-„Lösungen“. Was ist mit den restlichen Aufgaben, den anderen 50 %? Der Bot wird es versuchen, aber offensichtlicher scheitern, weil er erwartet, bei durchschnittlich 50 % der schwierigen Aufgaben zu scheitern. Man könnte diese als ehrlichere Versuche werten, aber das Ergebnis ist dennoch falsch und kann somit zu den 10 % halluzinierten Schein-„Lösungen“ hinzugezählt werden. Am Ende haben Sie 40 % „Tut mir leid, keine Lösung dafür“ und 60 % Material, das wie eine Lösung aussehen könnte oder auch nicht. Sie müssen diese immer noch lesen / prüfen und dann feststellen, dass alles eine Verschwendung von Zeit und Ressourcen war!',
      },
      {
        heading: 'Storyline',
        text: 'Je nachdem, wo Sie diesen Text lesen – im interaktiven Balkendiagramm oder in der Tabelle, aus der all diese Daten stammen: In der Tabelle finden Sie die Einordnung (Storyline) in Spalte O – im Balkendiagramm finden Sie den Link zur Tabelle über eine kleine Schaltfläche oben rechts. Die Einordnung beschreibt, wie ich die Veröffentlichung der Bots im historischen Kontext wahrgenommen habe. Weitere Spalten in der Tabelle sollten selbsterklärend oder unwichtig sein – zumindest nicht wert, in den interaktiven Visualisierer aufgenommen zu werden.',
      },
    ],
  },
  practicalGuide: {
    titleEn: 'What Bots can & cannot do for you',
    titleDe: 'Was Bots für Sie tun können & was nicht',
    paragraphsEn: [
      {
        heading: 'Censorship & Data Privacy',
        text: 'Most bots are politically and culturally censored and sometimes reflect discriminatory and stereotyping views that are dominant in the training dataset. Furthermore, you should not share sensitive information, as it is used for subsequent training of improved bots and could become public on the internet via clever prompt injection or hacks.',
      },
      {
        heading: 'IQ',
        text: 'One can measure how well or poorly bots perform on IQ tests / benchmark suites. There are benchmarks across diverse disciplines. Accordingly, platforms such as https://artificialanalysis.ai, Vals.ai, and EpochAI aggregate these as meta-analyses across multiple benchmark suites. Everything from science, banking, and healthcare to coding and legal work is covered. The scores reveal what percentage of tasks/questions were solved correctly by the bot.',
        link: { url: 'https://artificialanalysis.ai', label: 'artificialanalysis.ai' },
      },
      {
        heading: 'Frugal Tip',
        text: 'Paid models offer fewer limits and sometimes higher IQ. Nevertheless, I recommend not paying unless data privacy is at stake. There are plenty of free bots available, allowing you to simply switch to the next official provider once a usage limit is reached. Also avoid third-party resellers claiming to offer expensive model XY at a bargain. This is often fraudulent: cheaper models respond secretly in the background, even if the user interface disguises it.',
      },
      {
        heading: '"Saturation" Problem',
        text: 'Leaked questions & answers of benchmarks repeatedly enter the training datasets of bots. The percentage of solved tasks can therefore appear more impressive than it really is. To counteract this, completely solved benchmark suites (saturated) are published for everyone (e.g. MMMU-Pro) and revised whenever possible. Only a few manage to keep questions & answers secret over years (e.g. SimpleBench.com).',
        link: { url: 'https://simple-bench.com', label: 'SimpleBench.com' },
      },
      {
        heading: 'Conversation Tip',
        text: 'Where available, it is recommended to use buttons like "Deep Think" etc. Avoid modes like Instant/Fast. Those use less computing power (reasoning) and/or smaller neural networks. Sound professional when you ask questions, and you will receive more professional answers. Do not ask questions that nobody can answer, or on topics where you have no knowledge at all and do not know how you could verify / check the bot\'s statements. To request more computing power (practically forcing more "thinking time"), it helps to prompt tasks / questions step by step. However, after a certain conversation length, "context rot" sets in and the bot forgets older context or confuses things.',
      },
      {
        heading: 'Anti-Bullshit Tip',
        text: 'Therefore, check answers critically against credible sources and/or at least with another bot (e.g. a US bot against a Chinese one, or a more hallucinating bot against a less hallucinating one). Does that produce contradictory statements? Are source citations missing? Then hallucinations / fake news may be present. AIs hallucinate when you challenge them too much / push them into a corner, or demand things that nobody can know. Like some humans or like the training data, bots sometimes dislike admitting not knowing something or not being able to solve it. So make it clear that it is fine if the solution is unknown. If you find that too unreliable: "I\'ll Google it" can bring up half-truths just as well if you cannot judge the quality of the sources and do not cross-check with a second / third source. In case of doubt, bots can often search Google better than you, as long as you instruct the bot to restrict itself to scientific sources — or even better: use dedicated research bots like Google Scholar Labs directly.',
      },
      {
        heading: 'When to use AI and when not?',
        text: 'Especially for more complex questions / tasks in a field in which one is fundamentally knowledgeable, it can be more worthwhile to ask a bot than to Google / go to the library – which would, of course, be more resource-efficient and more sustainable for one\'s own learning. For inspiration, bots are good – especially the ones prone to hallucinating. They are also useful for repetitive tasks to increase efficiency, provided no sensitive data is processed. For fact-checking, I would only use them if the English Wikipedia or similar is insufficient and I subsequently verify the original sources, or once bots eventually achieve <1% hallucination rate. Summarizing and evaluating long texts (>20 pages) or reading complex diagrams works somewhat unreliably, especially with cheaper bots. Pay attention to the score in the "Diagnostic" benchmark (MLCR). Many cheaper models read too superficially and fail to recognize connections between passages that are further apart (keyword "context rot"). Transfer tasks are also difficult for AI, or anything not contained in the training data, such as new concepts, art, creativity. A clever recombination of existing knowledge can also be interpreted as a creative accomplishment, but experience shows this is limited. Because modern AIs were trained on the basis of the entire internet\'s knowledge + X, and we personally only know a tiny fraction of it, AIs may seem more creative at first glance than they really are.',
      },
      {
        heading: 'AIs are statistical machines (neural networks)',
        text: 'For an explanation, see https://flowingdata.com/26/09/09/terence-tao-on-the-paradox-of-solving-mathematical-problems\nIn text models (chatbots), these networks compute probabilities for the most fitting next word syllable. They possess no consciousness, no emotions, and no personal initiative—so they never act autonomously without a prompt, nor do they suddenly want to destroy the world. Criminals can of course use bots as an attack tool, but defenders do the exact same thing. After a certain settling-in period, things will remain at the familiar balance. It is just as unrealistic to revere AI as the savior of a utopia, see also: https://www.golem.de/news/maschinentraeume-5-ki-ent-taeuschung-2611-214755.html',
        link: { url: 'https://flowingdata.com/26/09/09/terence-tao-on-the-paradox-of-solving-mathematical-problems', label: 'Terence Tao on Math & LLMs' },
      },
      {
        heading: 'Higher Evaluation Standards & Academic Integrity',
        text: 'Below is a quote from Prof. Lischke (many thanks for permission): "As far as I can survey in my environment, the trend is that evaluation standards for BA / MA theses are being raised due to the use of AI. The uncritical adoption of AI outputs is sometimes severely penalized. The rationale is that a BA / MA thesis is intended to prove that a person can work scientifically. This includes the critical reflection of one\'s own and others\' findings as well as the independent verification of sources and arguments. Anyone who adopts AI outputs unchecked fails to meet this standard. The problem is therefore not the use of AI as such, but the renunciation of scientific quality control. I know instructors who fail BA / MA theses in such cases. Some even treat it as an attempt to deceive. In short: The more naturally AI is used, the more the ability to critically verify its results and take scientific responsibility for them matters." - I see it the exact same way.',
      },
    ],
    paragraphsDe: [
      {
        heading: 'Zensur & Datenschutz',
        text: 'Die meisten Bots sind politisch kulturell zensiert und geben mitunter diskriminierende und stereotypisierende Sichtweisen wieder, die im Trainingsdatensatz dominant vorliegen. Zudem sollte man keine sensiblen Informationen teilen, da sie für das Folgetraining verbesserter Bots genutzt werden und so über geschickte Abfragen oder über Angriffe internetöffentlich werden könnten.',
      },
      {
        heading: 'IQ',
        text: 'Man kann messen, wie gut oder schlecht Bots in IQ-Tests / Benchmark-Parcours abschneiden. Es gibt Parcours für verschiedenste Disziplinen. Entsprechend bereiten manche Plattformen wie https://artificialanalysis.ai, Vals.ai und EpochAI das Ganze als Meta-Analyse aus vielen Testparcours auf. Von Wissenschaft über Bankwesen, Gesundheitswesen und Programmieren bis Juristerei wird alles abgedeckt. Die Ergebnisse verraten, wie viele der Aufgaben / Fragen vom Bot korrekt beantwortet werden konnten.',
        link: { url: 'https://artificialanalysis.ai', label: 'artificialanalysis.ai' },
      },
      {
        heading: 'Sparfuchs-Tipp',
        text: 'Kostenpflichtige Modelle (Plus / Pro / Ultra / Max / Super) bringen großzügigere Nutzungsgrenzen und teils mehr IQ. Sie finden jene in der Historie unter den „Top 10“ der kostenlosen Bots. Ich empfehle nicht zu zahlen, außer es geht um Datenschutz. Meiden Sie zudem Drittanbieter, welche z. B. vorgeben, dass Sie das teure Modell XY auch viel günstiger nutzen können. Das ist meist Betrug und es antworten dann heimlich günstigere Modelle, auch wenn es oberflächlich nicht so aussieht. Es gibt genügend kostenlose Bots, sodass man beim Erreichen der Nutzungsgrenze zum nächsten offiziellen Anbieter wechseln kann.',
      },
      {
        heading: 'Sättigungs-Problem',
        text: 'Es geraten immer wieder durchgesickerte Fragen & Antworten der Benchmarks in den Trainingsdatensatz der Bots. Die Prozentzahl gelöster Aufgaben kann also beeindruckender erscheinen, als sie wirklich ist. Um dem entgegenzutreten, werden vollständig gelöste (gesättigte) Benchmark-Parcours für alle veröffentlicht (z. B. MMMU-Pro) und wenn möglich überarbeitet. Nur wenige schaffen es, die Fragen & Antworten über Jahre hinweg geheim zu halten (z. B. SimpleBench.com).',
        link: { url: 'https://simple-bench.com', label: 'SimpleBench.com' },
      },
      {
        heading: 'Konversations-Tipp',
        text: 'Soweit verfügbar empfiehlt es sich, Schalter wie „Deep Think“ (Tiefes Denken) etc. zu nutzen. Vermeiden Sie Modi wie „Sofort“ oder „Schnell“. Jene nutzen weniger Rechenkapazität (Denktiefe) und / oder kleinere neuronale Netze. Klingen Sie professionell, wenn Sie Fragen stellen, dann erhalten Sie professionellere Antworten. Stellen Sie keine Fragen, die niemand beantworten kann, oder zu Themen, bei denen Sie sich gar nicht auskennen und nicht wissen, wie Sie die Aussagen des Bots prüfen könnten. Um mehr Rechenkapazität anzufordern (quasi mehr „Denkzeit“ zu erzwingen), hilft es, die Aufgaben / Fragen Schritt für Schritt zu stellen. Allerdings treten nach einer gewissen Gesprächslänge zunehmend Erinnerungslücken auf (Kontext-Verfall / Context Rot) und der Bot fängt an, Dinge durcheinanderzubringen.',
      },
      {
        heading: 'Anti-Unsinn-Tipp',
        text: 'Prüfen Sie daher die Antworten kritisch anhand glaubwürdiger Quellen und / oder zumindest mit einem anderen Bot (z. B. einen US-amerikanischen Bot gegen einen chinesischen oder einen stärker halluzinierenden gegen einen weniger halluzinierenden). Produziert das widersprüchliche Aussagen? Fehlen Quellenangaben? Dann liegen eventuell Halluzinationen / Falschmeldungen vor. KIs halluzinieren, wenn Sie sie zu sehr fordern / in eine Ecke drängen oder Dinge verlangen, die niemand wissen kann. Wie manche Menschen bzw. wie die Trainingsdaten geben Bots teils ungern zu, etwas nicht zu wissen oder nicht lösen zu können. Machen Sie also klar, dass es in Ordnung ist, wenn die Lösung unbekannt ist. Wenn Sie das zu unzuverlässig finden: „Ich google mir das“ kann genauso Halbwahrheiten zutage fördern, wenn Sie die Qualität der Quellen nicht einschätzen können und nicht mit einer zweiten / dritten Quelle gegenprüfen. Im Zweifel können die Bots oft besser googeln als Sie, solange Sie dem Bot mitgeben, dass er sich auf wissenschaftliche Quellen beschränken soll – oder noch besser: gleich spezialisierte Recherche-Bots wie Google Scholar Labs nutzen.',
      },
      {
        heading: 'Wann KI nutzen und wann nicht?',
        text: 'Vor allem bei komplexeren Fragen / Aufgaben eines Themengebietes, in dem man sich zugleich grundlegend auskennt, kann es lohnenswerter sein, einen Bot zu fragen, als zu googeln / in die Bibliothek zu gehen – was aber natürlich ressourcenschonender und für den eigenen Lerneffekt nachhaltiger wäre. Zwecks Inspiration taugen Bots gut – gerade die gern halluzinierenden. Auch für wiederkehrende Aufgaben zur Effizienzsteigerung sind sie nützlich, wenn dabei keine sensiblen Daten verarbeitet werden. Zwecks Faktenprüfung würde ich sie einsetzen, wenn die englische Wikipedia o. Ä. nicht reicht und ich im Anschluss die Originalquellen prüfe oder die Bots irgendwann unter 1 % Halluzinationsrate liegen. Das Zusammenfassen und Auswerten langer Texte (>20 Seiten) oder Lesen komplexer Diagramme beherrschen nur wenige Modelle; achten Sie hier auf die Punktzahl beim „Diagnostik“-Test (MLCR). Viele günstigere Bots lesen oberflächlich und erkennen Zusammenhänge zwischen Passagen nicht, die weiter auseinanderliegen (Stichwort Kontext-Verfall / „Context Rot“). Auch Transferaufgaben fallen KI schwer bzw. alles, was nicht in den Trainingsdaten enthalten ist, wie neue Konzepte, Kunst oder Kreatives. Auch ein geschicktes Neuzusammenstellen bekannten Wissens kann als kreative Leistung interpretiert werden, jene ist aber erfahrungsgemäß begrenzt. Weil die KIs heute auf Basis des gesamten Internetwissens + X trainiert wurden und wir davon persönlich nur einen winzigen Ausschnitt kennen, wirken KIs auf den ersten Blick eventuell kreativer, als sie wirklich sind.',
      },
      {
        heading: 'KIs sind statistische Maschinen bzw. neuronale Netze',
        text: 'Zwecks Erläuterung siehe https://flowingdata.com/26/09/09/terence-tao-on-the-paradox-of-solving-mathematical-problems\nDiese Netze berechnen bei Textmodellen (Chatbots) Wahrscheinlichkeiten für die passendste nächste Wortsilbe. Sie haben kein Bewusstsein, keine Gefühle, keinen eigenen Antrieb, werden also auch nicht ohne Aufforderung aktiv und wollen auch nicht auf einmal die Welt zerstören. Kriminelle können die Bots natürlich als Angriffswerkzeug nutzen, das macht die Verteidigerseite aber genauso. Hier wird es nach einem gewissen Einpendeln bei der altbekannten Balance bleiben. Ebenso wenig realistisch ist es, die KI als Heilbringer einer Utopie zu verehren, siehe auch: https://www.golem.de/news/maschinentraeume-5-ki-ent-taeuschung-2611-214755.html',
        link: { url: 'https://flowingdata.com/26/09/09/terence-tao-on-the-paradox-of-solving-mathematical-problems', label: 'Terence Tao zu Mathe & LLMs' },
      },
      {
        heading: 'Neue Anforderungen',
        text: 'Im Folgenden ein Zitat von Prof. Lischke (besten Dank für die Freigabe): "Soweit ich das in meinem Umfeld überblicken kann, geht der Trend dahin, dass aufgrund des KI-Einsatzes die Bewertungsstandards für BA / MAs angehoben werden. Die unkritische Übernahme von KI-Outputs wird mitunter scharf geahndet. Begründet wird das damit, dass eine BA / MA nachweisen soll, dass eine Person wissenschaftlich arbeiten kann. Dazu gehört die kritische Reflexion eigener und fremder Befunde sowie die eigenständige Prüfung von Quellen und Argumenten. Wer KI-Outputs ungeprüft übernimmt, erfüllt diesen Anspruch nicht. Das Problem ist daher nicht die Nutzung von KI als solche, sondern der Verzicht auf wissenschaftliche Qualitätskontrolle. Ich kenne Lehrende, die in solchen Fällen BA / MAs als nicht bestanden bewerten. Manche werten das sogar als Täuschungsversuch. Kurzum: Je selbstverständlicher KI genutzt wird, desto stärker zählt die Fähigkeit, ihre Ergebnisse kritisch zu prüfen und wissenschaftlich zu verantworten." - Ich sehe das genauso.',
      },
    ],
  },
};

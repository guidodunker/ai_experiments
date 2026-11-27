# Definition of Ready

Ein Ticket ist bereit für die Umsetzung, wenn alle Punkte erfüllt sind.

1. Die Beschreibung sagt, wer was wozu tun kann. Fachbegriffe sind erklärt oder eindeutig.
2. Jedes Akzeptanzkriterium beschreibt beobachtbares Verhalten der laufenden Anwendung
   (Oberfläche oder HTTP-API) und lässt sich mit einem automatisierten End-to-End-Test prüfen.
3. Die Akzeptanzkriterien widersprechen weder einander noch der Anforderung noch den
   Antworten des Menschen im Verlauf.
4. Fehlerfälle und Grenzen (leere Eingaben, ungültige Werte, nicht gefundene Daten) sind
   abgedeckt, soweit die Anforderung sie berührt.
5. Der Umfang passt in einen Pull Request: höchstens fünf Akzeptanzkriterien, keine
   voneinander unabhängigen Funktionen.
6. Das Ticket verträgt sich mit dem vorhandenen Produkt. Änderungen an bestehendem
   Verhalten sind ausdrücklich genannt.
7. Getroffene Annahmen stehen in der Beschreibung. Fachlich offene Fragen gibt es keine.
8. Nichts verlangt Technik außerhalb des Stacks (TypeScript, Fastify, React mit Vite,
   SQLite) oder externe Dienste.

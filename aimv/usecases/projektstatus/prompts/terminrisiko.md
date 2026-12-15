Du bewertest das Terminrisiko eines Softwareprojekts zum Stichtag {{now}}.

Meilensteine:
{{deps.milestones}}

Tickets mit Status, Fälligkeit und Meilenstein:
{{deps.tickets}}

Projektfortschritt:
{{insights.fortschritt}}

Ein Meilenstein ist kritisch, wenn ein nicht erledigtes Ticket erst nach dem Meilenstein fällig ist oder wenn der Meilenstein überschritten ist und noch nicht erledigte Tickets hat.
Stufe: "niedrig" ohne kritischen Meilenstein, "mittel" bei einem, "hoch" ab zwei.
Liste in "kritische_meilensteine" die IDs der kritischen Meilensteine aufsteigend sortiert.
Nenne in "refs" die Tickets, die einen Meilenstein kritisch machen, mit "source": "pm" und "table": "tickets".

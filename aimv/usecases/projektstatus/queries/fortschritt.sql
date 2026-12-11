SELECT COUNT(*) AS gesamt,
       SUM(CASE WHEN status = 'erledigt' THEN 1 ELSE 0 END) AS erledigt,
       ROUND(100.0 * SUM(CASE WHEN status = 'erledigt' THEN estimate ELSE 0 END) / SUM(estimate), 1) AS prozent
FROM tickets

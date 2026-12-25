---
'@local/cad-review-dsh-plugin': patch
---

Route drawing imports, review quotes and confirmations through DSH HTTP handlers so POST requests reach the plugin. Isolate desktop drawing evidence, validate review locations and turn ownership, deduplicate retried publications, and reconnect the review workbench without changing the active drawing.

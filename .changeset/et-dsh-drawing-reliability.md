---
'@local/et-dsh-plugin': patch
'@mlightcad/cad-simple-viewer': patch
---

Keep the last selected drawing active during slow downloads, prefer the most recent matching saved version for read-only references, and reject incomplete or oversized drawings. Retry brief Windows file locks when saving tasks and indexes.

Check workspace write access before archiving uploads, cancel disconnected reads and stream drawing versions. Keep internal file paths out of task and delivery responses. Page large CAD contexts while validating against all submitted protections.

Report successful database undo and redo steps to embedded editors. Distinguish the displayed revision from the latest saved version, edit from the latest version and preserve conflicting drafts for Save As.

Wait for the plugin's local font catalog before starting worker font requests so fast opens do not reach the default public font service.

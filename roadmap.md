# Strict spreadsheet revision grouping
- [x] Preserve complete document codes and separate companies, projects, disciplines and sequences.
- [x] Keep uncoded rows independent unless identical titles carry distinct explicit revisions.
- [x] Show every group and its revisions in the preview; test import and batch updates.

# Revision fixes
- [x] Recognize weekly GED documents in Kanban cards by the code in titles/folders, list every spreadsheet row in the import preview and keep rows without a SANDECH number.
- [x] Retain weekly GED documents even when week and both dates are blank.
- [x] Default weekly emissions to the current Monday–Friday week, with a selectable week applied to the whole import.
- [x] Verify the uploaded four-document workbook, week switching, persistence and cleanup in the app.
- [x] Fix weekly GED import dropping documents without a forecast and verify the uploaded workbook in Cronograma.
- [x] Remove collaborator deletion from Kanban headers and verify card deletion from the details window.
- [x] Move embedded Planner checklist text into checklist items and remove it from imported descriptions.
- [x] Match reimported documents to existing cards, preserving hyphenated project codes, so repeated imports update without duplicating.
- [x] Add regression tests and verify a repeated import in the app.
- [x] Correct spreadsheet description/checklist mapping in both formats, preview totals and edit dialog display.
- [x] Verify batch persistence, regression tests and import/read-back in the app.
- [x] Separate active revision selection from stored revision data and preserve revision-specific edits.
- [x] Render two real, clickable rear revision headers.
- [x] Run regression tests and verify switching and editing in the browser.

# Delivery schedules
- [ ] Add team Cronograma with weekly navigation, collaborator rows, filters and task details.
- [ ] Add the selected collaborator's upcoming delivery timeline below personal metrics.
- [ ] Test date boundaries, alerts and collaborator isolation; verify both views in the browser.

# Cloud compatibility
- [x] Remove duplicate calls to nonexistent relational tables while preserving password-protected shared cloud persistence.

# Selected security fixes
- [x] Neutralize formulas in CRONOS CSV exports and verify the exported file.
- [x] Remove persistent planner caches, revalidate restored sessions, and verify sign-out isolation.
- [x] Run regression tests and mark only the two selected security findings as fixed.

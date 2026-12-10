<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep stored document revisions canonical and project the selected revision through a separate active-ID map; selection must never rewrite revision payloads.
- Route all revision edits through the task provider's revision-aware update helpers so historical edits cannot overwrite the latest version.
- Share description/checklist spreadsheet mapping across import formats; persist Task.notes and checklist items with `done` in planner_state.data so no separate task-column mapping drops them.
- Use the same strict document identity matcher for import previews and batch updates: company + project + complete revision-independent code; conflicting codes must never fall back to Planner IDs or titles, preventing unrelated documents from merging.
- Group uncoded import rows only by identical normalized titles with distinct explicit revisions; preview every group before saving so independent cards remain separate.
- Split exported project labels only at spaced delimiters and recover embedded checklist blocks through the shared field mapper; this preserves project codes and keeps checklist text out of descriptions.
- Checklist editing in the document form uses draft updates until Save, preventing independent saves from being overwritten by stale form data.

- Persist comments, mention notifications and planned emissions exclusively through the shared task provider; their separate relational tables do not exist, so duplicate remote writes and subscriptions fail.
- Weekly GED imports retain documents with an explicit week or an emission date even without a forecast; preserve the blank forecast to avoid inventing deadlines.
- Weekly emissions are matched to Kanban cards only through `src/lib/emissionCardMatch.ts` (code fields, then codes in titles, revision titles and the document folder name); cards rarely store `sandechCode`, so field-only matching misses them.
- The weekly GED parser keeps every row with a document identity (SANDECH, else GRD, else title) and the import preview lists all rows; no row cap or code-only filter.

- Keep planner records and timers in memory, persist records only to Cloud, and revalidate tab-scoped credentials on reload; this prevents shared-browser cache bypass after sign-out.
- Neutralize formula-leading text before CSV quoting in CRONOS exports; CSV quoting alone does not stop spreadsheet formula execution.

- Batch imports merge canonical revisions through the provider: promote only newer explicit revisions, archive unknown older ones and update known versions with revision-aware helpers, preserving the latest payload.

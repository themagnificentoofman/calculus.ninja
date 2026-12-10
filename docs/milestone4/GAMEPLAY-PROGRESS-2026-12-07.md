# Gameplay progress — December 7, 2026

## Source and release status

This follow-up to public PR #46 implements the requested home overview and gameplay practice streaks. It starts from `31a68114c5fa118a85804859c458b4c9905c1a0c` on `codex/frq-all-modes-2026-12-07`, preserving the preceding editor, all-mode FRQ and Mixed Topics changes. Public main remains `742058920d3747689a9d9929eff47af3a58b2c57`; the separate retirement-budget PR is not included.

The frozen implementation tree, before adding this evidence record, is `fb4da863468dccad1aade2a58551fa4ae2e9ad79`. Removing only this record from the follow-up commit reproduces that tree. The reviewed server source binding is `dc7dd6717e03b32ee555b7a25953a0a658143276ae70c1cbd3bd86545ec3076e`, covering 123 files. Regenerating that binding does not grant content admission or deployment approval.

The existing Site remains version 51, with source `c972c938547a1e3cfa0c5e7815f7b8c3aebe044d` and deployment `appgdep_6aff030716b481918f3b52f7e3d58e81`. Its source was reopened separately and verified clean. The public and private Site histories remain separate. This work adds no assessment content, admission, import, activation, migration or production deployment.

## Result and decisions

The home page now has a **Game progress** card in place of the specialized **Free-response practice** card. It shows separate Multiple choice and Free response rings with recorded graded totals, correct/incorrect counts and accuracy. Empty histories have neutral rings without a measured percentage. Missing or contradictory statistics remain unavailable. The separate Topic progress panel, profile, mode selection and round history remain in place.

Below the rings are Practice days, Current streak and Best streak. The card includes neither a correctness streak nor quests, achievements, topic counts or Study activity. A tracking start date remains visible after the first new answer. Before tracking begins, the card explains that earlier practice days are not included. The supplied Alcumus screenshot informed the arrangement; no source code or image asset from Alcumus was incorporated.

Both answer formats already awarded ordinary difficulty XP to total XP and the answered problem's topic XP. Those writers and amounts are preserved and now have explicit all-mode regression coverage. The new aggregate adds no XP or rating reward.

The maintained event and history rules are in [the gameplay progress contract](MIXED-ROUND-AMENDMENT.md#gameplay-progress). A newly accepted MC answer counts regardless of correctness. A nonblank FR submission counts when saved as correct, incorrect, unsupported or indeterminate; neutral grades and XP remain neutral. Invalid or empty input, skips, reveals, duplicates, rejected or late submissions, passive settlement, presence, Study activity and replay do not advance practice days.

The aggregate uses UTC calendar days and the successful answer transaction's existing server acceptance time. Updating it adds no database read, collection, scan, listener or model call. It stays private, and client profile changes cannot forge it. Existing malformed or newer aggregate versions remain unchanged without blocking valid answers, grades or XP. Missing data begins with the next qualifying submission; incomplete history is not reconstructed.

The display expires the current streak after a missed UTC day without rewriting the saved aggregate. It refreshes at UTC midnight and when the page resumes, with cleanup and no request. Best streak and tracked practice days remain saved. Help and AGENTS.md describe the distinction between gameplay participation, graded accuracy, topic XP and Study marks.

## Verification

Implementation and review were AI-assisted. The additional agent review is automated review, not human approval. The checks below establish the stated local scope, not hosted behavior.

| Check | Result |
| --- | --- |
| TypeScript | Passed on the frozen implementation |
| Focused backend suites | 64 passed; no failures or skips |
| Composed Home and card SSR | 9 passed; real Home and child components with scoped authentication/network fixtures |
| Full Node suite | 617 tests: 611 passed, 6 service-dependent skips, 0 failures; two concurrent file workers |
| Auth and Enterprise Firestore emulators | 42 passed, 0 skipped; local Auth and real Enterprise Firestore emulator |
| Production build | Passed with the public inactive admission registries; 3 GiB Node heap, 1 GiB Go memory target and two Go workers |
| Creation-policy source verification | Passed; 123 files and the digest above |
| Browser | Actual card checked at 384 px and 320 px container widths, including empty, unavailable, expired-streak and million-scale totals; no horizontal child overflow at 320 px |
| Hosted signed-in and physical-device QA | Not run |

The helper regressions compare valid aggregate combinations against independently enumerated daily calendars. The additional reviewer separately exercised all 2,048 short histories with observed first/last days over spans of 1–12 days and all 6,084 candidate total/current/best combinations for those spans; all agreed with the recording helper and validator.

The server regressions cover incorrect MC answers initiating practice, both formats preserving ordinary topic XP in every mode, neutral and invalid FR distinctions, same-day and older observations, expired displayed streaks, retries across UTC midnight, and unavailable aggregates continuing to accept graded answers. The emulator run exercised lost acknowledgement after actual Firestore commits across midnight, concurrent rounds for one player, a later incorrect answer after a gap, and direct/API activity-write denial. The profile API denial and public projection assertions preserve authority and privacy. Existing replay tests verify that playback does not mutate saved records.

The browser inspection uses the actual production card through the existing development-only `qa-milestone4` route. Its fixture controls do not authenticate, submit answers or write profiles. The route retains its production `notFound()` guard. The 320 px check is a narrow card in the desktop cloud browser, not a physical mobile device or a complete signed-in mobile journey.

### Findings and interruptions retained

- The first large-total browser inspection wrapped `1,234,567` across digit fragments inside a 320 px card. The corrected component keeps million-scale totals intact, while extremely large totals use a compact center and a separate exact visible total. The new regression includes the maximum safe integer; the narrow browser recheck passed.
- Automated review found contradictory day/streak combinations that the initial validator accepted and a tracking-history warning that disappeared after initialization. Calendar feasibility validation and a persistent tracking start date corrected those findings before the frozen verification run.
- The workspace transport disconnected while a final typecheck was in progress. Its completion could not be recovered, so it was not counted as a pass. The source and generated binding were checked after reconnection; the unchanged typecheck was rerun with a 3 GiB Node heap and passed. The full Node suite then passed with two concurrent file workers.

The earlier independent mathematics, content and historical solution-review results remain attached to the unchanged semantic inputs in [the preceding evidence](FRQ-ALL-MODES-2026-12-07.md). This follow-up changes no displayed assessment statement, answer, parser/grader version, saved grade, historical XP, rating or replay snapshot.

## Remaining release work

Apply the reviewed public changes to the verified private release source without replacing its bank, Study or admission overlays. Qualify the combined creation and presentation bindings, then continue the protected deployment procedure from its current provider/index preflight and cumulative budget receipts. No spending allowance is raised by this change. Verify authenticated gameplay, profile updates and the home overview on the actual hosted source at desktop and narrow widths before reporting a live rollout. The detailed existing release dependencies remain in [the preceding handoff](FRQ-ALL-MODES-2026-12-07.md#remaining-release-work).

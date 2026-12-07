# FRQ editor and all-mode implementation — December 7, 2026

## Source and release status

This change implements the user's requested editor repairs, adjustable structures, FRQ configuration in every game mode, and the shared **Mixed Topics** label. It adds no assessment content, admits no revisions, imports no records, and changes no production activation counts.

The public branch starts from `742058920d3747689a9d9929eff47af3a58b2c57`. The existing saved and deployed Site is version 51, whose source receipt identifies `c972c938547a1e3cfa0c5e7815f7b8c3aebe044d`. These histories have different ancestry. This public change does not import the private Site history or include the unrelated pending retirement-budget PR.

Production has not been changed. The public checkout contains inactive admission placeholders; publishing it alone would not preserve the private release's question bank and Study material. Apply the reviewed public changes to the verified private release source, then complete the source-bound presentation, creation-policy and deployment qualification described below.

## Implemented behavior

### Mathematical entry

Safe mathematical commands reach the renderer instead of a second, narrower command allowlist. The editor explicitly supports the requested `arcsinh`, `arccot`, `arccoth`, `csch` and `coth` spellings, together with the related inverse and reciprocal function names, in both MathLive and the raw-LaTeX preview. Palette entries and typed shortcuts use the same spellings. MathLive dictionaries are read only after mounting.

Answer preview preserves the submitted notation. In particular, it does not turn an unspecified logarithm into a natural logarithm. Unsafe or excessive input remains inert, and incomplete or unsupported syntax retains its complete editable source with an explanation. The safety checks, renderer limits and source/draft bounds remain active.

| Structure | Insertion controls |
| --- | --- |
| Ordered tuple | 1–16 elements |
| Vector | 1–16 dimensions; row or column |
| Matrix | 1–16 rows and columns; at most 64 cells |
| Piecewise expression | 1–16 expression/condition pairs |

Changing the insertion dimensions leaves the current answer intact. Inserting a template preserves the selected expression in its first slot. These controls and function spellings are editor capabilities. They do not expand the immutable saved parser/grader contracts; an unsupported answer remains ungraded.

### Modes, scoring and recovery

Test, Rapid, PvP and Multiplayer share MCQ/FRQ counts totaling 1–20 and the three existing ordering choices. Each mode retains its previous default count and timing/scoring choices. The exact mix is bound to start identity, selection and recovery. Public lobbies show the saved mix before Join, and pending-start recovery shows the original configuration.

Competitive participants receive one immutable question set and order selected through the existing joint selector and catalog fences. Insufficient eligible FR capacity returns explicit unavailability. No format substitution, admission bypass or model call is introduced.

New non-Test FR/mixed games record `freeResponseModeVersion: 1`. Correct FR answers receive the normal point and XP. Graded wrong answers apply the mode's existing penalty: five seconds in Rapid or the selected Multiplayer score penalty. Neutral submissions and skips receive no incorrect grade, penalty or answer XP. Actual graded competitive answers use the existing result/rating rules and floors; format-specific accuracy remains separate.

Test retains immediate review after finalization. In new Rapid, PvP and Multiplayer FR/mixed rounds, reference answers and worked solutions become available after the entire round finishes, including the multiple-choice portion. The API and stored private review documents enforce this rule.

Both answer formats use the same transaction settlement path. Retry receipts, current-question checks, participant identity and deadlines remain authoritative. Attempt counts and latest neutral submissions belong to the submitting participant. Replay uses saved verdicts and timings without regrading.

Client commands and realtime listeners reconcile complete snapshots using the existing recorded replay sequence. Historical records without that sequence retain terminal-state and finalized-answer protection. This prevents a delayed neutral response from replacing a newer finalized answer or reopening an ended round. Cache keys include account and round, and an unmounted answer panel ignores its delayed response.

### Consistent public terms

`lib/topic-labels.mjs` owns round-topic labels. Setup, lobby, pending recovery, history and replay use **Mixed Topics** for mixed-topic rounds. The stored `all` code is unchanged. **All topics** remains appropriate for a list filter that imposes no topic restriction. The writing policy and project instructions now require a single label owner across these surfaces.

## Verification

The implementation and review were AI-assisted. Automated review is not human approval or content admission. These checks establish local source behavior and do not establish hosted deployment.

| Check | Completed result |
| --- | --- |
| TypeScript | Passed on the frozen implementation |
| Independent bank mathematics | 8 tests passed |
| Content contracts | 13 tests passed |
| Historical solution-review binding | Passed; 103,304 records and 408,839 expressions checked by the existing verifier |
| Full Node suite | 594 tests: 588 passed, 6 service-dependent skips, 0 failures |
| Local Workerd/Miniflare D1 smoke test | Passed: 72 records verified, 3 selected |
| Auth and Enterprise Firestore emulators | 41 tests passed; no skips |
| Production build | `npm run build` passed with the public inactive admission registries |
| Browser | Actual desktop MathLive mounting and the requested functions; matrix insertion, tuple/vector/piecewise size previews and draft restoration checked on the development-only inspection route |
| Hosted and physical-device QA | Not run for this change |

The emulator additions cover Rapid authorized activation, countdown/reveal denial, neutral feedback, the clock penalty, late input without a fabricated grade, and recovery after a lost acknowledgement. PvP and Multiplayer cases cover common mixed order, membership and sequencing denial, independent neutral retries, private reviews, concurrent terminal answers, duplicate receipts, exact-once profile updates and replay redaction. Existing all-mode, history, account and rule-denial tests also passed.

The first full run recorded 588 tests: 579 passed, 6 skipped and 3 failed. Two failures occurred while the integrated source was still changing: the creation-policy binding and the history-component test harness. The other failure correctly identified `lib/math-entry.mjs` as a newly imported Study rendering dependency. It was added to the presentation-source binding; no approval was regenerated. The focused correction run passed 23 tests. The later frozen-source full run passed as recorded above.

The six snapshot-recovery regressions compile the real game-session module with controlled authentication, HTTP responses and listener delivery. They are not a live two-browser delayed-response test. The public creation-policy binding verifies 122 source files at digest `d948945b601da1a60f39b665b199dce1aa9bbf500e070b08ed77ce20887be7ec`; the private release must calculate and qualify its own combined binding.

## Remaining release work

1. Apply the public patch to the verified private release source without replacing its assessment/admission/Study overlays or pending maintenance work. Rebind the changed creation policy and qualify the actual combined eligible catalog. Include the new rendering dependency in the private Study presentation review; the public source binding grants no approval.
2. Continue the existing protected deployment procedure from its latest dated private receipt. Its native index/Query Explain preflight, current provider balances, cumulative journals and bounded cutover allowance are prerequisites. Local emulator success does not replace those provider receipts, and this task grants no increased spending cap.
3. Verify signed-in creation, play, recovery and finished review in all four hosted modes, plus desktop and narrow layouts, against the exact saved source/build. Preserve existing issued games and replay. Confirm the final activation/deployment identity and temporary-operator denial before reporting a live rollout.

The current implementation changes no parser/grader version, published question revision, answer, grade, XP history, rating history or replay snapshot. See [the all-mode contract](MIXED-ROUND-AMENDMENT.md), [answer entry](ANSWER-ENTRY.md), [Study admission](STUDY-ADMISSION.md), [issuance](ISSUANCE-PROTOCOL.md) and [deployment](../../DEPLOYMENT.md) for the maintained rules.

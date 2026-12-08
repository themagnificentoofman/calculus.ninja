# Skip and style hotfixes — December 7, 2026

This follow-up implements the requested Study selector, text-link treatment, single FRQ skip control, MCQ skip operation, and three-outcome progress rings. It extends [PR #46](https://github.com/themagnificentoofman/calculus.ninja/pull/46). Implementation and review were AI-assisted; the additional reviews described below are automated reviews, not human approval.

## Starting state and source binding

The public checkout was clean on `codex/frq-all-modes-2026-12-07`, at `23b5fcac88ce2e8e9e03b3698ea41ff255cfaf05`. Public main was `742058920d3747689a9d9929eff47af3a58b2c57`; PR #46 was open and unmerged. The separately saved production source was rechecked as Site version 51, commit `c972c938547a1e3cfa0c5e7815f7b8c3aebe044d`, deployment `appgdep_6aff030716b481918f3b52f7e3d58e81`. Its private checkout was clean. This task changes neither that checkout nor production.

The final implementation tree before adding this evidence document is `4d4870411b4ec7fa491f178985a216aa033c7ec4`. The creation-policy source binding is `9b301f90891eebb4076c7ad52877567d51a1ed5d3f8862ed466142681ea2bdbd`, covering 123 files. Regenerating that binding records reviewed source; it does not grant admission or deployment approval.

The full local Node run and TypeScript check used implementation tree `999c684afad533c2e311dd791f779f9d0cf4240d`. Only `tests/game-progress.test.mjs` changed afterward: a fixture variable was renamed, and the existing concurrent FRQ test gained bounded diagnostics and waits for every response before asserting. That file's service-dependent suite was skipped in the local Node run and was subsequently exercised by the passing real-emulator run. Application source remained identical. The final production build uses the final implementation tree above.

## Player-facing behavior

### Study and text links

The syllabus Resource type menu contains exactly **Module**, **Reading**, and **Practice**. Module is the default, including an ordinary search URL without a resource type. Explicit filters retain their terms, tiers, topics, and return context. Older saved reading or practice results that omitted the type recover it from their bounded result identity, including results beyond the first page. The long duplicate Module/default option is removed.

`app/globals.css` owns ordinary text-link appearance. Links are green without a resting underline. A hover-capable fine pointer underlines on hover; an active press also underlines. Keyboard focus retains the visible outline. Explicit text-action buttons, including Retry and history date filters, use the same treatment. Button, card, and primary-navigation anchors have an explicit control marker. Mathematical underlines are unaffected. The standing preference is in `AGENTS.md` and `docs/engineering/WRITING.md`.

### One skip action and three recorded outcomes

Both answer formats use **Skip and review** in Test and **Skip and review later** in Rapid, PvP, and Multiplayer. The separate FRQ Reveal solution button is removed. New MCQ skip controls appear only when the saved round supports them. Unknown saved action versions disable fresh answer controls with plain unavailable wording.

Skipping ends that player's attempt for the question and advances progress. It earns no answer XP, score, gameplay practice day, or incorrect-answer penalty. Test opens review immediately. In new timed and competitive rounds, including pure MCQ rounds, reference answers and worked solutions remain locked until the entire round ends.

The two home rings show **Correct**, **Incorrect**, and **Skipped**. Their question totals include graded answers and skips; **graded accuracy** is correct divided by correct plus incorrect. An all-skip history has no graded accuracy. Historical FRQ Revealed outcomes join the overview's Skipped segment, while their saved fields and original history/replay labels remain unchanged. Test completion uses the same three core categories for each format, with a Revealed detail only when an actual historical count exists.

The existing account/topic XP and gameplay-day rules remain in force. Study visits and marks do not contribute to these gameplay statistics. The overview adds no correctness streak, quests, achievements, or topic-progress measures.

## Server, history, and recovery contracts

New issuance binds `mcSkipVersion: 1` through prepared selection, D1 authorization validation, activation, competitive selection, and replay. Conditional bindings preserve the byte shape of absent-marker historical hashes. Old MCQ tickets still activate with their original skip availability and replay version. Existing saved results and parser/grader contracts are not revised.

The authenticated `mc-skip` command saves a distinct neutral answer, with its actual request and server-event metadata, but neither a selected option nor a correctness value. The private `multipleChoiceSkipped` counter increments once in the existing transaction. Graded MCQ counters retain their previous meaning. Replay schema 2 records `answer_skipped`; private replay reads exclude opponents' detailed skip receipts.

The new action shares current-question, identity, deadline, exposure, progression, and settlement enforcement. Exact receipt recovery cannot award another count or reward. New mixed rounds also reject reuse of an earlier ungraded FRQ request ID for a later MCQ answer or skip. This check adds one bounded private document read per new mixed-round MCQ answer or skip, without a collection scan, additional write, or cap increase. Ordinary gameplay still makes no model calls.

New-version competitive participation uses graded answers. A skip-only player cannot outrank a participant with a negative wrong-answer score, and an all-skip round finishes without an invented counted/rated result. Unknown present versions cannot accept fresh answers, join/start a competitive round, or settle through view, completion, claim, or synchronization. Safely gated read-only views, verifiable committed receipts, and waiting-room departure cleanup remain available.

Fresh FRQ reveal requests on new rounds are rejected with skip guidance. Historical unmarked behavior and exact already-committed reveal receipts remain recoverable. The maintained behavior contract is [Mixed-round amendment](MIXED-ROUND-AMENDMENT.md).

Client reconciliation uses the newest saved snapshot after asynchronous captured-view restoration, preventing an older selection from reopening a finalized question in Test, PvP, or Multiplayer. Rapid advances a question finalized from another tab while preserving its own pending submission and any unsubmitted choice on the next question. Saved skips have no fabricated choice, incorrect sound, or red wrong-answer feedback.

## Verification

| Check | Result and scope |
| --- | --- |
| TypeScript | Passed; application source remained unchanged afterward |
| Full local Node suite | 654 tests: 648 passed, 6 service-dependent skips, 0 failures; two file workers |
| Focused backend suites | 174 tests: 173 passed, 1 expected emulator skip, 0 failures |
| Focused interface and recovery suites | 38 passed across the actual composed components, watched snapshots, captured-view restoration, and request recovery |
| Study and compiled stylesheet checks | 12 passed; actual StudyLibrary SSR, learner return/navigation behavior, and Tailwind-compiled shared CSS |
| Auth and Enterprise Firestore emulators | Final complete run: 45 passed, 0 skipped, 0 failed |
| Production build | Passed with the public inactive admission registries; 3 GiB Node heap, 1 GiB Go memory target, two Go workers |
| Creation-policy source verification | Passed at the digest and 123-file binding above |
| Historical presentation binding | Passed after the separately reviewed text-link successor below; 103,304 historical records, 385 families, and 408,839 expressions remain bound |
| Text-link successor and compiled CSS regressions | Six passed; exact predecessor composition, protected formula CSS, unknown-source and evidence denial, and all positive-profile triggers |
| Browser | Actual progress card at 384 px and 320 px containers; three segments, all-skip totals, aligned legends, and no child horizontal overflow at 320 px. Actual shared skip controls checked in ready, saving, retry, immediate-review, and deferred-review states |
| Link appearance in browser | Dark-theme text link: green and no resting underline; underline during hover; no underline after pointer exit; keyboard focus retained a 2 px outline. Filled contact control retained readable control styling |
| Hosted signed-in and physical-device QA | Not run; touch active-state behavior is covered by compiled CSS assertions, not a physical-device observation |

The new emulator cases exercise skips in all four modes, concurrent duplicate requests, identity/rule denial, private counters, review gates, all-skip completion, a simultaneous skip-versus-correct-answer race, and five exhausted-retry cases including a committed skip with a lost acknowledgement. Final state, receipt, XP, event, and immutable-history assertions remain explicit.

The browser checks use the existing development-only `qa-milestone4` route and actual production components with local fixtures. They do not authenticate, submit answers, or write profiles. The route keeps its production 404 guard. A narrow container in a desktop cloud browser is not a complete mobile viewport or hosted gameplay journey.

Commands for the substantive local gates:

```sh
NODE_OPTIONS=--max-old-space-size=3072 npm run typecheck
PATH="$PWD/.bank-venv/bin:$PATH" node --experimental-strip-types --test --test-reporter=tap --test-concurrency=2 tests/*.test.mjs
CALCULUS_TRACE_MIXED_FINALS=1 npx --yes firebase-tools@15.34.2 emulators:exec --only auth,firestore --project demo-calculus-rendering --config firebase.test.json "npm run test:integration"
NODE_OPTIONS=--max-old-space-size=3072 GOMEMLIMIT=1GiB GOMAXPROCS=2 npm run build
node scripts/milestone4/creation-policy.mjs
```

### Findings and failed attempts retained

- Integrated focused work found that the D1 prepared-authorization verifier independently recomputed the selection digest. It now includes the same conditional capability binding; historical absent-marker activation and changed-marker denial have regressions. Early new test fixtures also needed the correct summary field and reconstructed legacy outer binding. Those fixture corrections preceded the passing focused run.
- Automated review found cross-format request-ID reuse, unknown-version answer/settlement/admission paths, and delayed captured-view restoration that could reopen a skipped question. The corresponding code corrections and normal/denied regressions are included. A separate source review found no remaining issue in those bounded paths.
- The first emulator run had 43 passes and two reported failures: the failing subtest and its parent. A new test's local `const game` shadowed its fixture function and raised `Cannot access 'game' before initialization` before making the skip request. Renaming that local value corrected the fixture; production code was unchanged.
- The second emulator run passed all three new MCQ subtests but had 43 passes and two reported failures because an existing Multiplayer terminal-FRQ concurrency case received an unconfirmed 503. The provider log recorded 22 `ABORTED: Transaction lock timeout` commit failures over about 22 seconds. The original run did not capture the thrown error class or receipt-recovery snapshot, so it cannot distinguish retry exhaustion from a transport timeout or establish loss of a saved result. The retained provider log SHA-256 is `15b34f1beec3303f49ee8d68b0496aac859001b9db03f8da348a890c3852999e`.
- The test now awaits all four requests before asserting and retains bounded diagnostics on demand or failure. It still requires every first request to return 200 and exactly two duplicates. The final complete emulator run passed 45/45. In both competitive mixed cases, each request used one to three attempts, both players had durable receipts and final answers, and no exhausted-retry probe was needed. Production retry caps and timeouts were not changed. The earlier intermittent failure remains evidence for its original run.
- Browser inspection found unequal legend alignment when one accuracy caption wrapped at 320 px. Equal caption height corrected it; final measured legend tops matched and no child crossed the card boundary. An invalid TeX string in the development review fixture was corrected without changing the renderer.
- GitHub CI on the first hotfix commit, `78c18e3e85540d27b1be38d2e0c95b2d1bf06c8b` (tree `95a52af137a26732d2334a086d9dd0417504ff39`), passed TypeScript, all eight mathematics tests, and all thirteen content tests before the historical presentation gate rejected the changed global stylesheet. PR run `47972112622`, job `147160480367`, expected the prior CSS SHA-256 `4e3f232db6c2d1891f043c870520ecdc8a856be861111dae35bfd527aab3a7e3`; the link-style change produced `4677a153dd3b41ac887c7b7b631e1d51dbeafabe36645c767bcf30fb524e1eb8`. A local `npm run bank:solutions` reproduced the same rejection. Application tests, Workerd, emulator integration, and build did not run in that first CI attempt. The original presentation manifest and its approvals must remain unchanged; this exact CSS delta requires a separately reviewed successor binding.

### Exact text-link presentation successor

The additive [text-link amendment](../bank/problem-quality/presentation-text-links-amendment.json), SHA-256 `f374c75079d709a6d55810ba6c3adf4b7765c0911a6ab1ae9b0a282e1580c1dc`, binds the immediate M4 stylesheet to the current stylesheet. Its frozen predecessor is byte-identical to `app/globals.css` at `23b5fcac88ce2e8e9e03b3698ea41ff255cfaf05`. The original `presentation-m4-amendment.json` and `verify-m4-presentation.mjs` remain byte-identical to the first hotfix commit; no historical hash, approval, threshold, or content record was rewritten.

The verifier reconstructs the exact current stylesheet using only the two specified link-color variables and the reviewed anchor/text-action rules. Every other byte is preserved, including equation layout, mathematical underlines, Study presentation, and keyboard-focus rules. It validates the immediate predecessor before composing the stylesheet hash with the original historical override. Other presentation overrides remain identical.

The frozen predecessor intentionally retains its original trailing space after `background-image:`. Staged whitespace checking reported that inherited line in the new snapshot; the source bytes were preserved, and the check passed for every other changed file with only this historical snapshot excluded.

The unchanged full M4 review runs first whenever any of the four protected registries contains positive data or private menu evidence is supplied. This amendment cannot turn the inactive public profile into a qualified private release. The new regression invokes the actual source gate in isolated temporary workspaces and denies changed stylesheet bytes, baseline, historical manifest, lineage, and evidence. It also denies a mathematical CSS change even when its proposed hash is replaced, and verifies all five positive-profile triggers remain on the full review path. Formula fixtures retain KaTeX underline, matrix, and piecewise markup outside the new link selectors.

Two automated source reviews found no remaining issue in this bounded amendment; one independently checked the Git predecessor and all evidence hashes without repeating the execution claims. `node --test tests/text-link-presentation.test.mjs tests/text-links.test.mjs` passed all six tests. `npm run bank:solutions` then passed the historical review binding, and `node scripts/milestone4/creation-policy.mjs` retained the same 123-file digest. The successor changes verification files and evidence only; application source, runtime behavior, and the completed local application, emulator, build, and browser checks remain bound to the previously recorded implementation.

## Remaining release work

Apply the reviewed public patch to the verified private release source without replacing its assessment, Study, admission, or pending maintenance overlays. Qualify the combined creation and presentation bindings, including the changed stylesheet and Study return helpers. Continue the protected release procedure from its existing native index/Query Explain preflight, provider balances, cumulative journals, and bounded allowance; account for the one extra mixed-MCQ receipt read. This change grants no increased spending cap or content admission.

Verify authenticated creation, skipping, grading, profile updates, recovery, finished review, and replay in all four hosted modes against the actual saved source/build, at desktop and narrow widths. Confirm production activation and temporary-operator denial before reporting a live rollout. The detailed release dependencies remain in [the preceding release handoff](FRQ-ALL-MODES-2026-12-07.md#remaining-release-work). This task changes no published assessment statement, answer, parser/grader version, historical grade, XP, rating, or saved replay snapshot, and no admission or catalog counts change.

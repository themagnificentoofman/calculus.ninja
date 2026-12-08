# User amendment: configurable MCQ and FRQ counts

The initial Test-only scope below is retained as historical context. The December 7, 2026 extension at the end of this document governs newly issued rounds in all four modes.

The user's later request supersedes the original specification's single-format Test round restriction. Individual Test setup must accept separate nonnegative MCQ/FRQ counts totaling 1–20, and exactly three ordering choices: MCQs first, FRQs first, uniformly shuffled. Defaults remain five MCQs, zero FRQs. Topic and difficulty remain common to the entire round. Setting either count to zero is valid; both zero and totals above 20 are invalid.

Uniform means a uniform permutation of the actual complete question list, using unbiased integer sampling and Fisher–Yates. It does not mean a fixed alternation, a coin flip that changes the requested counts, or a constrained permutation presented as uniform. Thus this explicit ordering choice can place questions from the same construction next to each other; the earlier adjacency ordering gate remains for ordinary constrained selector horizons, not for a user-requested unconstrained shuffle. Exact/equivalent uniqueness, history, difficulty, source eligibility and the cap of two per construction across the entire mixed round remain required.

Availability must qualify the actual combined request. Independently drawing each format and concatenating can duplicate an exposure lineage or violate the shared construction cap, and a collision does not prove exhaustion. Mixed requests need a joint eligible selector and reserved finite capacities. Until it is connected and reviewed, fail with explicit unavailability; never silently replace a requested question type.

Save the counts, ordering choice and final immutable question order. Grade each question by its recorded format. Maintain separate MCQ and FRQ results and account statistics regardless of which type ends the round. Refresh and replay retain the original order and response contracts. Rapid, PvP and Multiplayer remain MCQ-only.

## December 7, 2026: free response in every mode

The user has extended the question-mix controls and mathematical answer editor to Test, Rapid, PvP and Multiplayer. Each mode accepts separate MCQ and FRQ counts totaling 1–20, with the same three ordering choices. Preserve each mode's existing default question count, timing and scoring choices. An explicit mix is part of the original start identity; recovery, joining and invitation acceptance cannot replace it with a current preference or a different format.

Reuse the joint selector and the existing creation controls. Every requested question must be admitted for its exact source, topic, difficulty, response contract and exposure lineage. Competitive participants receive the same saved questions and order. Display the saved counts and ordering before a public-lobby join and in pending-start recovery; a PvP join starts the match immediately. Catalog changes still invalidate uncommitted starts, and an unavailable mix remains unavailable. This extension admits no new mathematical content and grants no new operational spending allowance.

New non-Test rounds containing FRQs record `freeResponseModeVersion: 1`, separately from their immutable question, parser and grader versions. Historical rounds keep their saved behavior. Free-response submissions, retry counts and last-submission recovery belong to the submitting player; one participant cannot consume another's question retry allowance or receive their source.

| Mode | Accepted answer and progression | Solution gate |
| --- | --- | --- |
| Test | Preserve the existing first graded answer and neutral skip/reveal behavior. | Finalizing a question opens its review. |
| Rapid | Correct answers add one point and ordinary problem XP. Graded incorrect answers remove five seconds. Neutral ungraded attempts keep the draft editable; a skip advances without an incorrect-answer penalty. The server deadline applies to every submission. | Reference answers and worked solutions remain unavailable until the entire round finishes, including the MCQ portion of a mixed round. |
| PvP | Correct answers add one point and ordinary problem XP. Each participant advances through the common order. The round ends under the existing completion and deadline rules. | Reference answers and worked solutions for the shared round remain unavailable until the match ends. |
| Multiplayer | Apply the existing target-score or shared-time rule. Correct answers add one point and ordinary problem XP; graded incorrect answers apply the selected penalty. A neutral skip adds no score, XP or incorrect grade. | Use the same end-of-match solution gate as PvP, including the MCQ portion of a mixed round. |

Keep a single transaction path for settlement after either answer format, time expiry, recovery and the final question. Actual graded MCQ and FRQ answers participate in the existing competitive scoring and rating rules, while accuracy statistics remain separate by format. Preserve rating floors and existing inactivity rules. Only actual graded answers supply correctness evidence; neutral attempts, skips and reveals are excluded from graded accuracy and topic-rating comparisons. Retried submissions recover the original receipt before any new grade or reward. Replays use the saved source, verdict, order and event timing without regrading.

Verify the real creation, join, invitation, submission, view and replay boundaries. Cover mixed and single-format rounds, both competitors on the same index, stale or changed request identities, concurrent final submissions, duplicate acknowledgements, timed expiry, unavailable pools and early solution requests. Local fixtures establish only their stated scope; the changed creation policy and private release profile require their normal qualification before deployment.

## Gameplay progress

The December 7, 2026 follow-up replaces the specialized home free-response card with a gameplay overview. It shows separate multiple-choice and free-response rings, practice days, current practice streak and best practice streak. It adds no correctness streak, quests, achievements, topic widget or Study progress. The existing topic XP panel remains separate.

The rings show Correct, Incorrect and Skipped for each format. Their totals combine graded answers and finalized skips; they do not count distinct problems or editable ungraded submissions. Graded accuracy uses only correct and incorrect answers. For the overview, historical free-response Revealed counts join Skipped without changing the original counters or event labels. An empty graded denominator has no measured accuracy, even when the ring contains skips. Missing or malformed statistics must not be presented as measured zeroes. Preserve historical counters and outcomes without regrading or inferring missing answers.

Correct answers in either format award the same ordinary difficulty XP to both total XP and the problem's topic XP, through the existing accepted-answer transaction. The overview introduces no XP multiplier, streak reward or change to ratings. A mixed-topic round still awards each answer's XP to that answer's actual topic.

### Practice days and streaks

Use one private, constant-size `gameplayActivity` aggregate on the existing user profile. Version 1 records UTC calendar days and the first tracked server acceptance time, most recent practice day, total tracked practice days, current run ending on that day and best run. Missing tracking means tracking has not started; it does not mean the player has never practiced. Show the tracking start date even after the first new answer. Preserve malformed or unknown versions without updating them or blocking an otherwise valid answer, grade or XP; their activity display remains unavailable. This keeps older binaries compatible with a later aggregate version without silently resetting history.

| Event | Counts as practice? |
| --- | --- |
| Newly accepted multiple-choice answer, correct or incorrect | Yes |
| Newly accepted, nonblank free-response submission graded correct or incorrect | Yes |
| Newly accepted, nonblank free-response submission saved as unsupported or indeterminate | Yes; its grade, score and XP remain neutral |
| Invalid or empty input, skip or reveal | No |
| Rejected, late or duplicate submission; recovery of an earlier receipt | No |
| Login, presence, lobby, round creation, passive settlement, replay or delayed recording upload | No |
| Study Guide visit, learner mark or other study activity | No |

Update only the submitting player's aggregate in the successful answer transaction, using the same server acceptance timestamp as its saved answer or submission receipt. Do not count other participants during match settlement. A first qualifying day initializes one practice day and a one-day streak. Another answer on the same day changes neither. The next day extends the run; a later day after a gap begins a new one. Older observations never rewind or add a day. Transaction retries and concurrent answers must preserve exactly one count per UTC day.

The displayed current streak remains active when the last practice day is today or yesterday in UTC; otherwise it is zero. The total and best run remain saved. Refresh the display across UTC midnight and when the page resumes. Do not use the browser's timezone or a client timestamp to award activity, and explain the UTC day boundary to players.

Start tracking only with new qualifying submissions. Do not backfill from presence, capped game lists, decaying exposure caches or partial replay evidence. Keep the aggregate private, reject client profile writes to it, and reuse the current profile transaction and subscription without a new collection, scan, database request or gameplay model call.

## December 7, 2026: one skip outcome for either answer format

The user has requested a single skip control for free response and an equivalent control for multiple choice. Test uses **Skip and review**; Rapid, PvP and Multiplayer use **Skip and review later**. The separate Reveal solution button is removed. Skipping finalizes that player's current question, so a later answer cannot replace it. The action earns no score, XP, practice day or incorrect-answer penalty. A skip remains a distinct neutral outcome in review, history, replay and the progress rings.

New question sets and rounds bind `mcSkipVersion: 1` to their issuance, activation, competitive selection and replay evidence. Older sets and games without the marker retain their existing behavior and hashes. MC skip availability cannot be inferred merely from the current client version. Unknown capability versions must not enable mutations or expose unfinished reviews.

An MC skip has its own authenticated `mc-skip` command, current question index and request identity. Its saved answer contains `responseFormat: 'multiple-choice'`, `finalization: 'skipped'`, `outcome: 'skipped'`, zero XP, and the real server timing and receipt metadata. It has neither a selected option nor a fabricated correctness value. The private `multipleChoiceSkipped` counter increments exactly once; existing MC `answeredQuestions` and `correctAnswers` retain their graded-answer meaning. Missing historical MC skip counts mean zero recorded skips because older rounds did not support this operation.

Use the existing answer transaction, exposure handling, progression and settlement path. Cover skip/answer races, changed request bodies, duplicates, stale indices, wrong participants, early and late requests, lost responses and exhausted retries. Recovery returns the originally committed outcome and never awards another count or refreshes exposure. Client snapshots cannot replace a finalized skip with older state.

In a new skip-capable Test round, a skip opens review immediately. In a new skip-capable Rapid, PvP or Multiplayer round, reference answers and worked solutions stay locked until the entire round finishes, including pure MC rounds. The server view, private review documents and client controls must agree. Previously issued rounds keep their saved gate behavior.

For new-version competitive rounds, only actual graded answers count as participation for ranking and rating; a skip-only player cannot rank above a participant who received a wrong-answer penalty. Skips supply no topic comparison. An all-skip round can finish without inventing graded participation, a rating result, answer XP or a practice day. Preserve existing rating floors and historical participation rules.

Historical FR Revealed answers and their receipts remain immutable and recoverable. New skip-capable rounds reject a fresh `fr-reveal` request and direct the player to Skip and review; older unmarked rounds retain their original endpoint behavior. Exact committed receipts are recovered before rejecting a fresh operation. The overview groups historical reveals under Skipped, while saved history and replay retain the recorded label. No new counter or parser policy may relabel an issued grade or modify a saved result.

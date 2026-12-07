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

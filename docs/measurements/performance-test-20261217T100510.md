# Model tests

- Started: Thu Dec 17 2026 19:05:10 GMT+0900
- Hardware: Mac15,7, Apple M3 Pro
- Commit: 05859d6
- Provider: claude-subscription

## Speed test

- Conversations per setup: 5, each an opening and 4 typed turns
- Sizes, by their openings' median prompt tokens: small 2882, large 85791, carried 173210

Wait: ms from the words reaching voice to the model's first text (voice's prompt stage and the model's first text), median / 90th percentile; the prompt stage alone in its own column. An opening is warm when it read part of its prompt from cache, cold otherwise. Count: the conversations a comparison needs to show a 0.3 s change, 16 x (sd / 300 ms)^2, from one value per conversation (its opening, its later turns' median), the larger, at least 2.

| Setup | Prompt tokens | Cold openings | Cold wait | Cold cache | Warm openings | Warm wait | Warm cache | Later wait | Later cache | Prompt stage | Count | Done | Failed |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 default small | 2280 | 1 | 1190 / 1190 | 0% | 4 | 918 / 1044 | 38% | 571 / 631 | 85% | 0 / 0 | 3 | 5 | 0 |
| claude-haiku-5-5 default large | 87040 | 1 | 1881 / 1881 | 0% | 4 | 986 / 1109 | 98% | 600 / 829 | 100% | 0 / 0 | 28 | 5 | 0 |
| claude-haiku-5-5 default carried | 173235 | 1 | 5405 / 5405 | 0% | 4 | 3423 / 4747 | 49% | 802 / 932 | 100% | 3 / 5 | 504 | 5 | 0 |
| claude-sonnet-5-5 default small | 2260 | 1 | 956 / 956 | 0% | 4 | 1014 / 1080 | 49% | 615 / 923 | 96% | 0 / 1 | 2 | 5 | 0 |
| claude-sonnet-5-5 default large | 85788 | 1 | 2335 / 2335 | 0% | 4 | 1206 / 1243 | 99% | 662 / 937 | 100% | 0 / 0 | 46 | 5 | 0 |
| claude-sonnet-5-5 default carried | 171970 | 1 | 3974 / 3974 | 0% | 4 | 2441 / 2751 | 49% | 710 / 1109 | 100% | 3 / 4 | 89 | 5 | 0 |
| claude-opus-5-5 default small | 3483 | 1 | 1453 / 1453 | 0% | 4 | 1155 / 1368 | 35% | 813 / 1595 | 92% | 0 / 0 | 13 | 5 | 0 |
| claude-opus-5-5 default large | 85783 | 1 | 1000 / 1000 | 0% | 4 | 1019 / 1414 | 98% | 1045 / 2240 | 100% | 0 / 1 | 12 | 5 | 0 |
| claude-opus-5-5 default carried | 173208 | 1 | 2902 / 2902 | 0% | 4 | 2185 / 2526 | 49% | 905 / 2001 | 100% | 3 / 4 | 66 | 5 | 0 |
| claude-haiku-5-5 low small | 3510 | 1 | 920 / 920 | 0% | 4 | 967 / 992 | 35% | 586 / 635 | 89% | 0 / 0 | 2 | 5 | 0 |
| claude-haiku-5-5 low large | 87041 | 1 | 1622 / 1622 | 0% | 4 | 996 / 1054 | 98% | 636 / 751 | 100% | 0 / 1 | 14 | 5 | 0 |
| claude-haiku-5-5 low carried | 173238 | 1 | 5776 / 5776 | 0% | 4 | 3281 / 4640 | 49% | 788 / 1051 | 100% | 3 / 5 | 504 | 5 | 0 |
| claude-sonnet-5-5 low small | 2260 | 1 | 907 / 907 | 0% | 4 | 1067 / 1117 | 49% | 644 / 2381 | 96% | 0 / 0 | 139 | 5 | 0 |
| claude-sonnet-5-5 low large | 85791 | 1 | 1951 / 1951 | 0% | 3 | 1107 / 1712 | 99% | 684 / 1032 | 100% | 0 / 1 | 44 | 4 | 1 |
| claude-sonnet-5-5 low carried | 171973 | 1 | 3834 / 3834 | 0% | 4 | 2905 / 3716 | 49% | 693 / 840 | 100% | 3 / 5 | 79 | 5 | 0 |
| claude-opus-5-5 low small | 3483 | 1 | 973 / 973 | 0% | 4 | 1194 / 1213 | 32% | 839 / 1381 | 95% | 0 / 1 | 3 | 5 | 0 |
| claude-opus-5-5 low large | 85785 | 1 | 1193 / 1193 | 0% | 4 | 1075 / 1226 | 98% | 853 / 2188 | 100% | 0 / 0 | 13 | 5 | 0 |
| claude-opus-5-5 low carried | 173211 | 1 | 2293 / 2293 | 0% | 4 | 2218 / 2473 | 49% | 851 / 2435 | 100% | 3 / 5 | 6 | 5 | 0 |

Failed conversations:

- claude-sonnet-5-5 low large, conversation 3: unavailable

## Memory test

- Interview: 3 sessions, 244393 characters, continued in a new session; 20 questions, each a typed turn
- Memory conversations per setup: 1

Counted: the answers to questions the setup's model didn't answer correctly without the conversation; left out: those it did; checks unsure: those checks that failed or stayed unmarked. Opus 5.5 marks each answer correct, partial, wrong or missing, or it stays unmarked. Wait: ms from the words reaching voice to the model's first text, median / 90th percentile.

| Setup | Counted | Correct or partial | Wrong | Missing | Unmarked | Left out | Checks unsure | Wait | Done | Failed |
|---|---|---|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 default | 20 | 20 | 0 | 0 | 0 | 0 | 0 | 628 / 666 | 1 | 0 |
| claude-sonnet-5-5 default | 20 | 20 | 0 | 0 | 0 | 0 | 0 | 802 / 1175 | 1 | 0 |
| claude-opus-5-5 default | 16 | 16 | 0 | 0 | 0 | 4 | 0 | 662 / 1741 | 1 | 0 |
| claude-haiku-5-5 low | 20 | 20 | 0 | 0 | 0 | 0 | 0 | 629 / 818 | 1 | 0 |
| claude-sonnet-5-5 low | 20 | 20 | 0 | 0 | 0 | 0 | 0 | 685 / 1564 | 1 | 0 |
| claude-opus-5-5 low | 16 | 16 | 0 | 0 | 0 | 4 | 0 | 649 / 1370 | 1 | 0 |

Correct or partial of the counted answers per label, and the wrong ones:

| Setup | early | late | once | repeated | gist | detail | one fact | two facts |
|---|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 default | 14 / 14, 0 wrong | 6 / 6, 0 wrong | 12 / 12, 0 wrong | 8 / 8, 0 wrong | 6 / 6, 0 wrong | 14 / 14, 0 wrong | 17 / 17, 0 wrong | 3 / 3, 0 wrong |
| claude-sonnet-5-5 default | 14 / 14, 0 wrong | 6 / 6, 0 wrong | 12 / 12, 0 wrong | 8 / 8, 0 wrong | 6 / 6, 0 wrong | 14 / 14, 0 wrong | 17 / 17, 0 wrong | 3 / 3, 0 wrong |
| claude-opus-5-5 default | 12 / 12, 0 wrong | 4 / 4, 0 wrong | 9 / 9, 0 wrong | 7 / 7, 0 wrong | 5 / 5, 0 wrong | 11 / 11, 0 wrong | 14 / 14, 0 wrong | 2 / 2, 0 wrong |
| claude-haiku-5-5 low | 14 / 14, 0 wrong | 6 / 6, 0 wrong | 12 / 12, 0 wrong | 8 / 8, 0 wrong | 6 / 6, 0 wrong | 14 / 14, 0 wrong | 17 / 17, 0 wrong | 3 / 3, 0 wrong |
| claude-sonnet-5-5 low | 14 / 14, 0 wrong | 6 / 6, 0 wrong | 12 / 12, 0 wrong | 8 / 8, 0 wrong | 6 / 6, 0 wrong | 14 / 14, 0 wrong | 17 / 17, 0 wrong | 3 / 3, 0 wrong |
| claude-opus-5-5 low | 12 / 12, 0 wrong | 4 / 4, 0 wrong | 9 / 9, 0 wrong | 7 / 7, 0 wrong | 5 / 5, 0 wrong | 11 / 11, 0 wrong | 14 / 14, 0 wrong | 2 / 2, 0 wrong |

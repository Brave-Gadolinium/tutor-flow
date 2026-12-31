# Reliable mutations

Reward awarding is now a server-side transaction boundary:

1. the request must include an `X-Idempotency-Key` between 8 and 128 chars;
2. the student is locked and checked against the authenticated teacher;
3. an existing `(teacher_id, idempotency_key)` returns the original transaction;
4. a wallet row is created if needed and locked with `FOR UPDATE`;
5. the balance update, reward transaction and audit row commit together;
6. a failed transaction rolls back without a partial balance change.

The database also enforces `balance >= 0` and a unique idempotency key. The same
pattern should be used for lesson completion, homework review, purchases and
imports before those operations are exposed through the API.

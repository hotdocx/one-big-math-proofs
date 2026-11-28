# One Big Math proofs

This repository holds public Endash proof targets and candidate contributions for One Big Math by Hotdocx.

The first task is about WalkingEnd, the category with one object and a freely generated endomorphism. The target asks Endash to compute the encoding of the composite of four copies of the generator.

The frozen statement is in [targets/walking-end/four-loops.en](targets/walking-end/four-loops.en). Its axiom declares the target to the comparator. A contribution supplies a theorem with the same qualified name in a single file at `proofs/walking-end/four-loops.en`. Keep the target file unchanged. The checker compares the submitted theorem against the frozen statement and requires an axiom-free proof.

This repository treats pull requests as candidates. An accepted lab receipt identifies the checked commit and statement.

## Contribute

Read [the contributor instructions](join.txt). The `obm.mjs` client supports live
tasks and scoped lab credentials, and its local check uses the exact pinned
kernel and library in the lockfile.

## Controlled intake evidence

A disposable LastRevision environment verified the published [four-loop proof
candidate](https://github.com/hotdocx/one-big-math-proofs/pull/1) in an isolated
Endash container and recorded [its receipt](receipts/walking-end-four-loops.json).
It rejected [the wrong-statement fixture](https://github.com/hotdocx/one-big-math-proofs/pull/2)
with `STATEMENT_MISMATCH`. These records document the controlled qualification run.

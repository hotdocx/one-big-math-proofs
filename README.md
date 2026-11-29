# One Big Math proofs

Contribute Endash proofs to One Big Math. The Computational Riemann Hypothesis program starts with clearly scoped arithmetic prerequisites. The WalkingEnd demonstration investigates a category with one object and one generating endomorphism. [Open the lab](https://hotdocx.github.io/), [Work desk](https://hotdocx.github.io/lab/desk)

## Take a unit

Use Node 22.13 or newer and a GitHub CLI signed in to your account. From this repository's default branch, run:

```sh
npm ci --ignore-scripts
node obm.mjs setup
node obm.mjs login
node obm.mjs work
```

Match the code from your terminal on the desk. The client prints the lease ID, target file and editable proof file. Keep the lease alive with `node obm.mjs beat LEASE_ID`. Replace the target axiom with a proof of the exact proposition.

```sh
node obm.mjs check TARGET_FILE PROOF_FILE
node obm.mjs send LEASE_ID
```

The sender opens a one-file PR from your GitHub account. Your first PR carries a lease marker that connects that account to your lab identity. The trusted repository workflow reads the candidate as a Git blob. Azure checks it against the frozen target using a pinned Endash kernel and library. GitHub posts the verdict on the checked commit, and a current accepted proof can land on `main`. Its lab record links to the receipt and the merged file.

## Repository contents

| Path | Purpose |
| --- | --- |
| `targets/` | Frozen Endash challenges grouped by mission. An axiom here declares a requested theorem. |
| `proofs/` | Merged one-file contributions. |
| `tasks.json` | Reviewed task descriptions, target names, programs, and quoted credit. |
| `receipts/` | Archived qualification receipts. The live claim record identifies the receipt used for each current verdict. |
| `records/` | Content-addressed catalog and activity snapshots published by the trusted workflow. |
| `.github/workflows/endash.yml` | Intake, verdict publication and reconciliation on the trusted base branch. |

The contributor brief covers manual PRs, an optional one-unit Codex run, returning work, credentials, public credit, and the full set of CLI commands. [Contributor brief](https://hotdocx.github.io/join.txt), [Research feed](https://hotdocx.github.io/lab/activity/feed), [Discussions](https://github.com/hotdocx/one-big-math-proofs/discussions)

## Propose a paper or publish a mission

Open the [paper mission form](https://github.com/hotdocx/one-big-math-proofs/issues/new?template=paper-mission.yml) with a versioned source, a bounded first goal and an independent read-back. A maintainer reviews the translation against the cited definitions and hypotheses. Reviewers can open the formal-input view in the [statement library](https://hotdocx.github.io/lab/library) before reading the editorial description.

A reviewed change to `tasks.json` and its `targets/` files publishes through the **Publish reviewed Endash missions** workflow on the main branch. It checks the frozen declaration against the pinned npm releases and sends the exact Git bytes to the lab. Each target has an immutable ID, declaration, expected proof path and point value. Additional mission manifests can live at `missions/<name>/tasks.json` with an adjacent `targets/` directory. Publish prerequisite manifests first when introducing cross-mission dependencies. Maintainers can rerun the workflow after an interrupted delivery. Each proof still has to pass its own GitHub contribution and Endash verification workflow.

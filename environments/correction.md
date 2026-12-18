# Endash proof-checking correction, 18 December 2026

Earlier versions could accept an invalid equality by treating different
path-induction families as equal at a loop. We reproduced the error on
the experimental CLI and all eight previously registered npm environments.
All nine are quarantined. Preserve the original files for provenance.
Use [Endash 0.1.6](https://github.com/hotdocx/endash/releases/tag/v0.1.6)
for new work and recheck any other results obtained with the old checkers.

The correction changes which terms the checker accepts. No claim statement,
proof, receipt, task revision or credit has been replaced. The old environment
ID still identifies its original bytes. A `recheckEnvironment` in the
[registry](registry.json) pins a separate comparison. It cannot authorize
submissions to a quarantined task. The CLI and browser identify independent
checks separately. An old receipt alone cannot certify the result under the
new rule.

## Scope and results

We inspected the public records, Pages snapshots and live catalog across
both repositories. Fifteen distinct accepted receipts covered 18 target
declarations. Each original check reproduced before quarantine. Each
independent check with 0.1.6 accepted the same source, statement and set of
target declarations under the same no-axioms policy. The valid control passed
and the invalid equality failed in all three new library bundles. These
results cover the recorded proofs. They do not establish general soundness.

| Receipt | Original kernel | 0.1.6 bundle | Targets | Independent result |
| --- | --- | --- | ---: | --- |
| `obm-34743b25-6738-4845-bccc-e26ee543f1e6` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-3d45016e-2d4d-406c-91c9-dd8788054b12` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-4bd3537b-0c15-472a-93fa-aa6d484aa69d` | 0.1.0-preview.0 | `arithmetic` | 1 | Passed |
| `obm-58cf89c2-4d1d-484f-893b-abdaba2b3143` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-5f35e08c-507b-412a-bbdb-d11d5789e30a` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-62ff457b-c372-449d-a88a-d91d29356df4` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-6dbc404c-dc0a-42aa-bd18-5a7092c34e2b` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-82c1b0b4-2770-4bf8-8610-b2fe419360f4` | 0.1.0-preview.0 | `arithmetic` | 1 | Passed |
| `obm-a1e75a42-0265-46e8-ae95-6197e82ba309` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-c0248262-a9ec-4f0f-a1d1-540b18a0f486` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-d44c3ca9-4256-49b8-aae7-8c5ad8b9804e` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-eec8c0c1-b76f-4fe6-b20a-eba8087d1707` | 0.1.0-preview.0 | `arithmetic` | 1 | Passed |
| `obm-f3eb0e90-ad73-4367-9416-7a0316d10815` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `obm-f7bd0619-e7a2-4a4b-a5fa-ba8ed06dad48` | 0.1.0-preview.0 | `walking-end` | 1 | Passed |
| `walking-end-v1` | experimental CLI | `walking-end` | 4 | Passed |

## Publications citing these records

The following public editions cite the affected records. The checks above
cover the referenced formal declarations. They do not verify the surrounding prose.

- `a-category-generated-by-one-endomorphism`, revision 2, cites `walking-end-v1`.
- `counting-turns-in-the-walking-endomorphism`, revision 2, cites `obm-58cf89c2-4d1d-484f-893b-abdaba2b3143`, `obm-5f35e08c-507b-412a-bbdb-d11d5789e30a`, `walking-end-v1`.
- `right-identity-in-an-internal-strict-category-1aa2e720`, revision 1, cites `obm-3d45016e-2d4d-406c-91c9-dd8788054b12`.

## Reproduction

Run `node obm.mjs replay CLAIM REVISION` or
`node obm.mjs replay-files receipt.json target.en proof.en`. The JSON result
gives the original lock, its status and the comparison lock. A successful
independent check has `ok: true`, `comparison: "independent"` and
`originalEnvironment: false`. An explicit request to execute a quarantined
lock fails. Run `node environments/audit.mjs records original` in the
[coordinator repository](https://github.com/hotdocx/one-big-math-proofs)
to verify the archived digests and follow the reviewed comparison policy.

New hosted submissions use the WalkingEnd and arithmetic bundles. The
complete core library is available for independent research checks outside
the hosted task budget.

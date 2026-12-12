# Feedback triage, follow-through and return verification

Maintainer operating runbook for voluntary workspace feedback submitted through
[workspace_feedback.yml](../../.github/ISSUE_TEMPLATE/workspace_feedback.yml)
and other public issues. This document defines how maintainers triage reports,
protect privacy, verify fixes in tests and on real returns, and route
generalized host requirements.

## Principles

1. **Voluntary and non-coercive.** Participation never affects access, help or
   standing. Never request private repositories, screenshots, logs or
   transcripts.
2. **Invented examples only.** Public issues are public and permanent. If a
   submission appears to contain private material, credentials or a security
   vulnerability, stop public discussion immediately, do not quote or reproduce
   it in a fixture, and direct the reporter to [private reporting](../../SECURITY.md).
3. **Merged is not released, and a lab test is not return proof.** Distinguish
   clearly between `reproduced`, `corrected in a test`, `released`, and
   `verified-on-return`. Silence after a release never counts as validation.

## Label taxonomy

Every incoming issue from the workspace feedback form carries `workspace-feedback`.
Maintainers apply one **kind** label and one current **milestone** label:

| Label | Category | Meaning |
|---|---|---|
| `workspace-feedback` | Queue | Submitted through the voluntary workspace feedback workflow |
| `setup-help` | Kind | Question or friction getting Atelier working in a workspace |
| `product-problem` | Kind | Reproducible defect, refusal gap or unexpected CLI/API behavior |
| `opportunity` | Kind | Discovery, workflow idea or capability suggestion |
| `needs-example` | Milestone | Waiting on minimal invented steps, version, expected and observed output |
| `reproduced` | Milestone | Reproduced locally with a minimal invented fixture or test |
| `accepted` | Milestone | Accepted for code, contract or documentation change |
| `deferred` | Milestone | Deferred with an explicit unblock condition or future milestone |
| `desktop-handoff` | Routing | Generalized requirement needing host-level enforcement beyond CLI guidance |
| `verified-on-return` | Closure | Confirmed by a real practitioner returning on the released version |

## Triage workflow

Run triage on a regular cadence (at least weekly during active releases):

1. **Privacy and security screen (first pass).** Confirm no private names,
   paths, secrets or security disclosures appear. If any appear, pause public
   quoting and escalate via `SECURITY.md`.
2. **Acknowledge and classify.** Restate the reporter's goal in plain words.
   Search open and closed issues for duplicates; when duplicating, cross-link
   both threads, preserve any distinct invented example and point to the
   canonical issue. Apply `setup-help`, `product-problem` or `opportunity`.
3. **Request only missing public facts (`needs-example`).** If reproduction
   details are missing, ask only for the Atelier version, shortest invented
   steps, expected result and observed result. Never ask for private files.
4. **Reproduce with an invented fixture (`reproduced`).**
   - For `setup-help`: provide the smallest reversible check or workaround and
     verify whether it resolved the difficulty without taking over the setup.
   - For `product-problem`: convert the minimal invented example into a
     regression test under `test/` before changing implementation code.
   - For `opportunity`: record expected benefit, upkeep cost, alternatives and
     what observable improvement would justify adopting it.
   - If reliable behavior requires deterministic host enforcement rather than
     CLI or instruction guidance, apply `desktop-handoff` and carry only the
     generalized invented case to host engineering.
5. **Record the decision (`accepted` / `deferred` / declined).** State the
   exact verification criterion for accepted work, the unblock condition for
   deferred work, or the alternative for declined work.
6. **Draft replies offline with `atelier workspace follow-up`.** Use
   `atelier workspace follow-up --stdin` to verify milestone wording before
   posting manually:
   - Never claim a fix is live until npm publication, GitHub Release and a
     clean install test confirm it.
   - Include the exact issue reference in `CHANGELOG.md` and in the release
     reply, alongside upgrade precautions and retry steps.
7. **Validate on return (`verified-on-return`).** Ask whether the issue still
   reproduces when returning to ordinary work on the named version. Apply
   `verified-on-return` only after explicit confirmation. If it still fails,
   reopen or cross-link with the differing step and version.

## Verification checklist before closing an issue

- [ ] No private work, logs, machine paths or unconsented attribution appear in
      the thread or regression fixture.
- [ ] For product fixes: an invented regression test fails before the fix and
      passes after it.
- [ ] If claiming a release: npm version, tag and clean install have been
      verified independently.
- [ ] Linked duplicate issues received the same resolution update.
- [ ] Unresolved or deferred items name an owner, workaround (if any) and what
      would change the decision.

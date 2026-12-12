# Give and follow up on workspace feedback

Feedback is optional. You can keep working, get help or discard a draft
without submitting anything. For a possible vulnerability, stop and use
[private reporting](../../SECURITY.md), not the public form.

## Send a small example, not a workspace

Use the [workspace feedback form](https://github.com/MNSTRY/atelier/issues/new?template=workspace_feedback.yml)
for setup questions, product problems or opportunities. No CLI is required.
Issues are public and permanent. Invent the structure as well as the content.
Leave out real names, paths, private methods, client material, secrets,
screenshots, transcripts, logs and reports. If the mechanism cannot be shown
safely, describe only the difficulty or skip sharing.

To rehearse locally, [workspace contribute](workspace.md) can preview the five
fields. This invented example is a request for a different view, not a bug claim:

```sh
atelier workspace contribute --stdin --json <<'JSON'
{"attempt":"Run workspace discover with two tasks that use one recording","expected":"See which tasks need a rights check","observed":"The shared input alone does not tell me that","recovery":"I check both uses by hand","request":"Could the review prompt ask which uses need separate permission?"}
JSON
```

Read `preview.message`. Copy only the reviewed `attempt`, `expected`,
`observed`, `recovery` and `request` text into the corresponding form fields.
Choose the closest category or “Not sure yet.” A scan cannot decide whether
you have permission to publish. Check the exact text, audience and retention
before submitting manually. Never attach the JSON. `atelier feedback create`
is a separate local report that can contain environment details.

Keep the issue number. Follow the public thread for replies and decisions;
there is no promised response time, acceptance or release. Outside pull
requests are not open. See the [contribution agreement](https://github.com/MNSTRY/atelier/blob/main/CONTRIBUTING.md)
before offering work or proposing changes to contracts, guards or networking.

## Receive and decide on the issue

The issue is the public record. Maintainers can use these milestones without
the CLI. Do not quote a suspected disclosure in a reply or reproduce it in a
fixture. Stop public discussion and use the private reporting route instead.

1. **Received.** Acknowledge the goal in your own words. Search for the same
   behavior. For a **duplicate**, explain the match, cross-link both threads,
   preserve any distinct example and point to the canonical issue for updates.
2. **Needs example.** Ask only for missing public facts: supported version,
   minimal fictional steps, expected and observed result. For example, in a
   disposable empty directory run `atelier workspace discover --stdin` with
   `[{"task":"edit","inputs":["recording"],"output":"cut"},{"task":"caption","inputs":["recording"],"output":"text"}]`.
   Check whether the shared recording appears. No real recording is needed.
3. **Triage.** For **setup**, offer a reversible check and ask whether it
   helped (`answered`). For a **product** problem, record the exact failing
   example (`reproduced`) and keep it as a regression test. For an
   **opportunity**, describe the cost, alternative and observable improvement;
   lack of a feature is not itself a defect. Change the route as evidence changes.
4. **Decision.** Explain what is `accepted` and how to check it, why it is
   `deferred` and what would unblock it, or why it is `declined` and what
   alternatives exist. Link the decision on the original issue. Ask before
   attributing someone by name.
5. **Merged is not released.** Link the merged change and test. Include the
   exact issue reference in the applicable changelog section. Only after
   independently confirming publication and the actual fix, reply with the
   released version, public release link, upgrade or migration precautions and
   steps to retry. Update linked duplicates too. Check `atelier announcements list`
   for relevant [verified announcements](../reference/announcements.md);
   this offline channel is not an issue tracker or proof of publication.
6. **Validate or reopen.** With local approval, try the example on the named
   version and compare the result. Record what was checked and by whom with
   consent. Silence is not validation. If it still fails, comment with the
   differing step and version, ask to reopen or link a new issue. Revisit the
   classification rather than assuming the same cause.

## Prepare a reply offline

```sh
atelier workspace follow-up --stdin <<'JSON'
{"issue":"#81001","kind":"product","milestone":"duplicate","duplicateOf":81002}
JSON
```

These numbers are invented. Supply one JSON object. The only required field
at intake is `issue`: a positive integer, `#` followed by that number, or an
exact `https://github.com/MNSTRY/atelier/issues/` URL ending in the number.
Do not supply issue bodies, workspace details or arbitrary links.

- `kind`: `unclassified` (default), `setup`, `product` or `opportunity`.
- `milestone`: `received` (default), `needs-example`, `reproduced`, `answered`,
  `duplicate`, `accepted`, `deferred`, `declined`, `merged`, `released`,
  `validated` or `reopened`. This is your assertion, not a verified state.
- `duplicateOf`: a different Atelier issue, required only for `duplicate`.
- `version`: exact package version to check, such as `1.2.3` or `1.2.3-alpha.1`.
  Required for `released`; otherwise defaults to the running package for lookup.

`followUp` contains the route, next action and a **draft**, not a posted reply.
Check each claim, replace placeholders and review the exact public text before
posting manually. The command reads package metadata and the bundled changelog,
not the project or GitHub. It never saves, sends, subscribes, closes or reopens.

`changelog.lines` gives one-based locations of literal issue references (`#N`
or the full issue URL) under the exact `## version` heading, using the canonical
issue for a duplicate. `referenced` is a reading aid only: the line might describe
a related change or a pull request. `not-referenced`, `version-not-found`,
`ambiguous` or `unavailable` are not proof that a fix is absent. A checkout can
contain unreleased notes. `publication` is always `unverified`.

See also [our commitments on privacy, credit and follow-through](reciprocity.md#what-you-can-expect-from-us).

# Reciprocity

Use Atelier freely. No star, report, introduction or explanation is owed.
You can help another person with their work without telling anyone here.
You don't need a GitHub account to use the local tools or read these options.

## Choose what fits

Run `atelier contribute` for the menu or go directly to one option:

| Command | What you can do |
| --- | --- |
| `atelier contribute star` | If it helped you, choose **Star** on [GitHub](https://github.com/MNSTRY/atelier) to help others find it. Your account may appear publicly among the stargazers. |
| `atelier contribute share` | Edit or discard a short introduction for someone who might find it useful. No referral codes, mailing lists or introductions to us. |
| `atelier contribute feedback` | Tell us what you tried, what happened and what you needed. “I couldn't use it” is as welcome as a success. |
| `atelier contribute discovery` | Teach a reusable technique with a made-up example, including where it fails. |
| `atelier contribute improve` | Suggest a correction, a test or a change in a [public issue](https://github.com/MNSTRY/atelier/issues). Outside pull requests are not open. |

No command is necessary. You can also ask a suitably equipped assistant
“How can I give back to Atelier?” The bundled `atelier-contribute` skill
responds to explicit interest only. It does not turn thanks, a completed task
or a request for help into a prompt for a star. Don't organize group starring,
offer rewards, require evidence or remind people who haven't participated.

## Review an example locally

The command prints information only. It does not read a workspace, sign in,
open a browser, write files, send a draft or track a choice. Only `feedback`
and `discovery` accept `--stdin`. Use one UTF-8 JSON object up to 128 KiB,
with all the fields shown, each a nonempty single line of up to 1,000 UTF-16
code units. Add `--json` to any option for structured output.

```sh
atelier contribute feedback --stdin <<'JSON'
{"attempt":"Compare two invented event lists","expected":"See cancellations","observed":"Only additions stood out","recovery":"Compared rows by hand","request":"Could the summary separate removals?"}
JSON
```

```sh
atelier contribute discovery --stdin --json <<'JSON'
{"problem":"Two routes share a stop","approach":"Use one stable stop ID in both lists","result":"A rename is easier to trace","limits":"Temporary detours still need a separate check"}
JSON
```

Use only invented material, including the structure. A scan catches some
mistakes but cannot establish permission. Your shell, terminal or assistant
may retain what you enter. Don't supply names, real work, private methods,
paths, credentials, screenshots, transcripts or logs. A possible vulnerability
belongs in [private security reporting](../../SECURITY.md), not an issue.

Read the preview (`preview.message` in JSON). Stop here or manually copy the
parts you approve into the [Workspace feedback form](https://github.com/MNSTRY/atelier/issues/new?template=workspace_feedback.yml).
For a discovery, choose the opportunity option. Put the problem and approach
under what you tried, the goal under expected, the result under what happened
and any limits under recovery. Never attach the report. GitHub issues are
**public, not anonymous**. Treat them as permanent. If that doesn't suit you,
keep the draft to yourself. There is no anonymous submission service here.

Read the [contribution agreement](https://github.com/MNSTRY/atelier/blob/main/CONTRIBUTING.md)
before offering material. Contributions are Apache-2.0, which permits
commercial reuse by anyone, including MNSTRY. Share only what you can license.

## What you can expect from us

- **Access and help are independent of participation.** We don't track who
  declined, use feedback as a sales lead or treat a star as a testimonial.
- **Protect the person and their work.** Ask for the smallest fictional
  example. Never quote a suspected disclosure back into the thread. Don't
  forward private correspondence or publish a person's story without separate
  permission for the exact use.
- **Acknowledge and explain.** Use the public issue to acknowledge the goal,
  link duplicates and explain what we accept, defer or decline and why. No
  response time, individual setup service, implementation or release is promised.
- **Credit is a separate choice.** Ask before naming or thanking someone in
  release notes or elsewhere. Agree on wording and where it will appear.
  Silence means no personal credit. The public issue may still identify its
  author; a link to it is not anonymous.
- **Close the loop.** Link the change and test on the issue. Cite the issue
  in the applicable changelog entry. After checking publication and the fix,
  report the version, migration precautions and how to retry, including on
  duplicates. A merge isn't a release, and silence isn't evidence of success.

See [how to follow an issue or draft a reply offline](workspace-feedback.md).

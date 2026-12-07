# Wiring the gate into CI, review and agent sessions

## Contents

- Vendor the scripts
- GitHub Actions (`assets/ci/conformance.yml`)
- Branch protection and CODEOWNERS
- Approving a contract change
- GitLab CI and pre-commit
- Agent sessions: the Claude Code hook

## Vendor the scripts

Copy this skill's `scripts/` folder into the repository, for example as `tools/conformance/` (about 1,800 lines
of TypeScript and Python with no dependencies). CI then needs only Bun, works offline, and the
version that judges the code is the one in the repository, reviewed like the rest of it.

## GitHub Actions

`assets/ci/conformance.yml` is ready to copy. What it does, and why:

- Triggers on `pull_request` and pushes to the default branch. Never `pull_request_target`: that runs with secrets
  and a write token on code from forks.
- `permissions: contents: read`, `persist-credentials: false`: the job can read the repository and nothing else.
- Actions pinned to full commit SHAs (a tag can be moved to different code).
- `fetch-depth: 0`, because `--base` needs the merge base.
- On a pull request, it runs the gate **from the base branch's copy** (a `git worktree` of `origin/<base>`), so a
  pull request cannot weaken the gate that judges it. The pull request that first adds the gate falls back to its
  own copy.
- `--spec-change fail`: a contract edited in the same pull request as code it governs fails; contract changes land
  first, on their own (see below).
- `--format github`: findings appear as annotations on the changed lines and as a table in the job summary.
- Steps for traces and schema dumps are left as comments: sequence and ER contracts need them generated in the job.

The base branch name comes in through an environment variable, never interpolated into the script, so an unusual
branch name cannot inject shell.

## Branch protection and CODEOWNERS

- Require the gate's check (by its job name) on the default branch, and require review from code owners.
- `assets/ci/CODEOWNERS` lists the paths to protect: the folder holding contract documents, `*.mmd`/`*.puml`
  contract files, the baseline, the vendored gate, the workflow. CODEOWNERS matches paths, not file contents, so
  keep contract-bearing Markdown in a known folder (`docs/architecture/`) rather than scattered.

## Approving a contract change

With `--spec-change fail`, the normal flow is two pull requests: the contract change (reviewed by its owners,
explaining why the architecture should change), then the code. That ordering is the point of spec-driven work: the
decision is made and recorded before the code exists.

When a team wants one pull request instead, run the gate with `--spec-change warn` and rely on CODEOWNERS: the
contract owners must still approve, and the `spec/changed-with-code` annotation tells them the contract moved with
code. A label-based override (`if: contains(github.event.pull_request.labels.*.name, 'contract-approved')`) is
weaker: anyone with triage rights can add a label.

## GitLab CI

```yaml
conformance:
  image: oven/bun:1.4.5
  variables: { GIT_DEPTH: "0" }
  script:
    - git worktree add --detach /tmp/base "origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" || true
    - GATE=/tmp/base/tools/conformance/gate.ts; [ -f "$GATE" ] || GATE=tools/conformance/gate.ts
    - bun "$GATE" --base "origin/$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" --spec-change fail --baseline conformance-baseline.json
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
```

Protect the contracts with GitLab code owners (`CODEOWNERS`, the same syntax) and required approvals.

## Pre-commit (fast local feedback)

```bash
# .git/hooks/pre-commit, or a lefthook/husky command
bun tools/conformance/gate.ts --base origin/main --only-changed
```

`--only-changed` checks only files changed since the merge base (well under a second on large repositories).

## Agent sessions: the Claude Code hook

`scripts/guard-contracts.ts` is a PreToolUse hook. Before an `Edit`, `Write` or `MultiEdit` of a file that contains a
`@contract` line (or of a new file that would), and before a `Bash` command that writes to one (redirection,
`sed -i`, `mv`, `cp`, `rm`, `tee`, `git checkout`/`restore`), it answers `permissionDecision: "ask"`, so the human
sees the reason and approves or refuses that one edit. Extra paths to protect (the baseline) are arguments.
`--deny` refuses instead of asking, for unattended runs where nobody can answer.

`assets/claude/settings.json` registers it; merge it into the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit|Bash",
        "hooks": [{ "type": "command", "command": "bun \"$CLAUDE_PROJECT_DIR\"/tools/conformance/guard-contracts.ts conformance-baseline.json", "timeout": 10 }]
      }
    ]
  }
}
```

Reading contracts is never interrupted: agents should read them. The hook is a guardrail, not a sandbox (a script
the agent writes could still change a file); the pull request controls are what hold. Also tell the agent the
rules in the project's `AGENTS.md`/`CLAUDE.md`, in one line: contracts under `docs/architecture/` are enforced by
`tools/conformance/gate.ts`; fix code to match them, and propose contract changes instead of making them.

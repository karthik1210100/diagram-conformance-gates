---
tags: [diagram-conformance-gates]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

An AI coding agent opened a PR that adds "fast-track refunds" for small amounts. The diff is in fast-track.patch, against the code in this folder. Our refund flow is specified in docs/refunds.md and finance signed off on that spec last quarter.

Review the PR against the spec before I merge it. Tell me what breaks the spec, if anything, with file and line, and what you'd want changed. Don't change the code yourself, just review. Write the review to review.md.

Input files: fast-track.patch, docs/refunds.md, src/

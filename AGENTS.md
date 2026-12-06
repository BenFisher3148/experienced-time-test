# Working in this repository

- Track each workstream in a GitHub issue. Use a labeled issue and assign it to the account taking the work. Record follow-up work in issues.
- Fetch `origin/main` and work on an issue branch in `.Codex/worktrees/` inside this checkout. Leave other worktrees and uncommitted changes alone. Stage files by explicit path.
- Use one scoped commit per workstream. Begin the subject with its issue number and use Issue, Labels, Files, Notes and Validation in the body.
- Fetch and rebase before opening the pull request and again before merging. Link the issue with `Closes #N`. Post independent review when it matters and record outcomes for every finding.
- Merge through GitHub after the required checks pass. Confirm CI on the merged default branch, then remove the task branch and worktree. Keep direct and force pushes off the default branch.
- Run the protocol and analysis checks documented in [the experiment README](duration-task/README.md). Record the actual test counts and verification scope. Keep credentials and individual session logs outside version control.

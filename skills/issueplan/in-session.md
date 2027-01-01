# In-session mode

The main agent writes the plan to the step 2 plan rules, with no subagent. This file adds three rules to [SKILL.md](SKILL.md); everything else there applies.

1. **First snapshot.** In step 1, after the trace base and before the issue read, write the `fable-dispatch` section 7 snapshot.
2. **Read-only.** From that snapshot until the run ends, obey the section 7 read-only rule in full. The only exceptions are the snapshot files and the plan file, all outside the working tree, a revert the user approves, and the step 3 post.
3. **Write check.** After the step 2 check saves the plan file, write the snapshot again and `diff` the two files under section 7's rules for added items and writes. On a write, post nothing: tell the user and ask whether to revert, and diff again after a revert. Go to step 3 only when no write remains, or when the user explicitly says to keep the change and post. Otherwise stop and keep the plan file.

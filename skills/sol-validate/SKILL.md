---
name: sol-validate
description: Validates a GitHub issue with Sol on the Codex CLI. It runs the astra-validate procedure as a read-only Codex CLI pass on Sol 6.2 at high, with the session as the driver, and relays the verdict to the main agent. Use for "/sol-validate", "sol validate" with an issue, or "validate this with sol".
---

# sol-validate

`sol-validate` is `astra-validate` with a different default model. **Load the `astra-validate` skill and follow it completely and unchanged**, with these differences only:

- The default model is `Sol 6.2 (Codex CLI, gpt-6.2-sol)` at `high`, in place of the Astra default in the `astra-validate` Model and effort paragraph. The catalog check in step 1 runs against this id.
- `<skill>` in the `astra-validate` step 6 footer suffix is `sol-validate`.

Every other rule, including the request override, the run limits, the no-edit mode, and the follow-on actions, comes from `astra-validate`.

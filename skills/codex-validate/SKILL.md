---
name: codex-validate
description: Validates a GitHub issue with the default Codex model, which is Astra 6.3 on the Codex CLI. It is the same pass as astra-validate and relays the verdict to the main agent. Use for "/codex-validate", "codex validate" with an issue, or "validate this with codex".
---

# codex-validate

`codex-validate` is `astra-validate` under the generic Codex name. **Load the `astra-validate` skill and follow it completely and unchanged**, with this difference only: `<skill>` in the `astra-validate` step 6 footer suffix is `codex-validate`.

The default model is `Astra 6.3 (Codex CLI, gpt-6.3-astra)` at `high`. When the default Codex model changes, change it in `astra-validate`; use `sol-validate` for Sol.

"""Compose the authoritative body for a claude[bot] comment.

Single source of truth for the model-id display names, the LLM footer, and
the workflow status note that both claude.yml patch steps (success footer and
cancellation/failure note) append. As a CLI, reads the current comment body
from $BODY_IN plus $MODEL_ID, $EFFORT, $CLAUDE_HARNESS, and optional
$STATUS_NOTE; prints the recomposed body to stdout.

Idempotent: a stale LLM footer (Claude guesses the effort; the workflow is
authoritative) and any previous workflow status note are stripped before the
fresh note and footer are appended, so retries and repeated failures never
stack. The "Create PR" link's prefilled body= param is rewritten to end with
the same footer (see rewrite_create_pr_link.py).
"""

import os
import re
import sys

from rewrite_create_pr_link import rewrite_create_pr_link
from strip_llm_footer import strip_llm_footer

MODEL_DISPLAY_NAMES = {
    "claude-opus-4-8[1m]": "Claude Opus 4.8 (1M)",
    "claude-opus-5-5": "Claude Opus 5.5",
    "claude-opus-5-6": "Claude Opus 5.6",
    "claude-sonnet-5-5": "Claude Sonnet 5.5",
    "claude-sonnet-5-6": "Claude Sonnet 5.6",
    "claude-fable-5-1": "Claude Fable 5.1",
    "claude-fable-5-2": "Claude Fable 5.2",
    "gpt-6.3-astra": "GPT-6.3 Astra",
    "gpt-6.2-sol": "GPT-6.2 Sol",
    "gpt-6.1-terra": "GPT-6.1 Terra",
    "gpt-6-luna": "GPT-6 Luna",
    "gpt-5.6-terra": "GPT-5.6 Terra",
    "gpt-5.6-luna": "GPT-5.6 Luna",
    "gpt-5.3-codex-spark": "GPT-5.3 Codex Spark",
}

_STATUS_NOTE = re.compile(
    r"\n*\*\*Workflow (?:cancelled|failed) before completion\.\*\*[^\n]*\n?"
)


def model_display_name(model_id: str) -> str:
    if not model_id:
        return "(model not resolved)"
    return MODEL_DISPLAY_NAMES.get(model_id, model_id)


def compose(
    body: str, model_id: str, effort: str, harness: str, status_note: str = ""
) -> str:
    body = strip_llm_footer(body)
    body = _STATUS_NOTE.sub("", body).rstrip()
    footer = (
        f"---\nLLM: {model_display_name(model_id)}"
        f" | {effort or 'unknown'} | Harness: {harness}"
    )
    parts = [body] if body else []
    if status_note:
        parts.append(status_note)
    parts.append(footer)
    return rewrite_create_pr_link("\n\n".join(parts), footer)


if __name__ == "__main__":
    sys.stdout.write(
        compose(
            os.environ["BODY_IN"],
            os.environ.get("MODEL_ID", ""),
            os.environ.get("EFFORT", ""),
            os.environ["CLAUDE_HARNESS"],
            os.environ.get("STATUS_NOTE", ""),
        )
    )

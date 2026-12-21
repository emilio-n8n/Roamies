## Roamies 0.1.64-jev.2 — Jev computer use (fork update)

A fork update of [Roamies](https://github.com/KenKaiii/Roamies) by KenKaiii
(AGPL-3.0, same licence here), based on upstream 0.1.64. This release adds
**Jev 1.16 as the GUI grounder** for computer use.

### What changed

- **Plan once, ground in a loop.** The planner LLM writes the whole task
  once as a JSON plan of named targets ("the blue Send button", "the email
  field"). A new `jev_act` tool then executes it step by step: fresh
  screenshot → Jev 1.16 localizes the target with its native bounding box
  (plus an optional yes/no state check in the same call) → click at the box
  centre → next step. No large vision model is repaid at every step.
- **Confidence threshold, never click blind.** Jev always returns a box,
  even when the target is absent, so the confidence is the guardrail:
  below 0.6 (configurable) nothing is clicked. Measured on 2026-12-19:
  clear UI targets localized 5/5 in one call at confidences 0.71–0.94;
  dense 28 px icons missed at 0.42–0.52 — the low confidence announces the
  miss before any click.
- **Escalation, not guessing.** On low confidence or a false expected
  state, execution stops and the screenshot plus a per-step journal
  (confidence, latency, tokens) go back to the planner LLM to replan that
  step. Risky clicks (delete, pay, send, sign out) still prompt for
  approval first, exactly as upstream.
- **Your key, your machine (jev.2).** Jev runs through OpenCode Go. Save
  your key once in Roamies settings (Model → Accounts → OpenCode Go → Add
  key) and `jev_act` uses it, including on a Finder launch, which sees no
  terminal environment. `ROAMIES_JEV_API_KEY` in the environment still
  works and takes priority (optional overrides: `ROAMIES_JEV_MODEL`,
  `ROAMIES_JEV_THRESHOLD`, `ROAMIES_JEV_ENDPOINT`). No key is bundled,
  stored in this repo, or logged. Screenshots are sent to the Jev endpoint
  for localization: don't use Jev mode on screens showing secrets.
- **Jev is visible (jev.2).** While Jev grounds a plan, the tool tag reads
  "Jev · locating & clicking" with the current target, instead of the
  generic app-work label.
- **Unsigned builds.** This fork has no Apple Developer ID or Tauri
  signing key, so installers are unsigned and not notarized, and the
  in-app updater artifacts are off. On macOS, first launch is
  right-click → Open. The updater endpoint points at this fork so an
  upstream update can't silently replace the Jev build.

### Try it

1. Install the build for your OS below (macOS Apple silicon / Intel,
   Windows, Linux AppImage/.deb/.rpm).
2. Save your OpenCode Go key in Roamies settings (Model → Accounts →
   OpenCode Go → Add key), connect a planner model as usual, and allow
   file edits & commands (app control) in General → Permissions. Launch
   Roamies normally from the Finder, no terminal needed.
3. Ask for a harmless multi-step task in a visible app, e.g. "open
   TextEdit, click the Format menu, then verify the menu is open" — the
   planner should emit one `jev_act` plan and Jev grounds each step.

### Attribution

Upstream: [KenKaiii/Roamies](https://github.com/KenKaiii/Roamies),
AGPL-3.0. Fork changes: `jev.mjs` + `jev_act` tool in the sidecar, Jev
tests, this build/release workflow, version suffix `-jev.2`, updater
endpoint repointed to the fork. Full source is in this repository under
the same AGPL-3.0 licence.

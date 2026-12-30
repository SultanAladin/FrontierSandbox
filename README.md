# FrontierSandbox

**A game prototyping repo for Project Frontier.**

FrontierSandbox is the scratch pad where Project Frontier's gameplay ideas get built, broken, and
thrown away fast. It is not the shipping game — it is the place we answer questions like *"does this
mechanic actually feel good?"* before any of it earns a spot in the main project.

---

## What lives here

| Area | Purpose |
| --- | --- |
| `prototypes/` | One folder per playable experiment. Each is disposable by design. |
| `docs/` | Design notes, mechanic write-ups, and results of what we learned. |
| `assets/` | Placeholder art, audio, and data used by prototypes. Not production-ready. |
| `tools/` | Small scripts for building, packing, or testing experiments. |

> The repo currently contains only this README. The layout above is the intended structure for
> forthcoming prototypes and will fill in as sandbox work lands.

---

## Guiding principles

1. **Feel first, polish never.** A prototype exists to test one question. Once it answers that
   question, it is done — even if it looks rough.
2. **Throwaway is a feature.** Prototypes are expected to be deleted, rewritten, or mined for parts.
   Nothing here is load-bearing for the main game until it is deliberately promoted.
3. **No mechanic without a question.** Every folder should state the hypothesis it is testing at the
   top of its own README.
4. **Document the result.** A failed idea written down is worth more than a successful one nobody
   remembers. Findings go in `docs/`, even when the answer is "no".

---

## Prototype lifecycle

```
idea  →  spike  →  playable  →  verdict  →  promote | archive
```

- **Idea** — one paragraph describing the mechanic and the question it answers.
- **Spike** — the fastest possible proof it can run at all.
- **Playable** — enough input, feedback, and loop closure to judge the feel.
- **Verdict** — written findings: what worked, what did not, what should survive.
- **Promote / archive** — either the good parts move into Project Frontier, or the folder is archived
  and the lesson stays in `docs/`.

---

## Working in the sandbox

Everything here is expected to be unstable, so keep contributions lightweight:

- Branch freely — `proto/<mechanic-name>` for experiments, `docs/<topic>` for notes.
- Never block a prototype on art, audio, or final naming.
- Keep prototypes self-contained: a new contributor should be able to open a folder and run it
  without touching anything else in the repo.
- Prefer grey boxes, capsules, and primitives over custom assets.

Engine and tooling conventions for each prototype are documented in its own folder and will be
standardised at the repo level once the first experiments land.

---

## Status

Early. This repository is being set up as the prototyping home for Project Frontier. Expect rapid,
breaking change and abandoned folders.

## Project Frontier

Project Frontier is the parent title this sandbox supports. Details of the main project live
elsewhere; nothing in this repository should be treated as canon until it is promoted out of the
sandbox.

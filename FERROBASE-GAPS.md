# Ferrobase gaps

This list shows each Ferrobase function that is missing or slow.

## Rule

- Ferrobase can change for a bug fix.
- Ferrobase can change for a feature that is generic, or that is a natural addition and useful to other apps. Such a feature gets TS bindings.
- All other code is TS in a TinyCld package.
- TinyCld-specific code never goes into Ferrobase.
- Do not use Rust for TinyCld-specific code. A Rust package for TinyCld needs the approval of the owner for that case. If a lane finds such a need, the lane stops and gives the case to the owner.
- Ferrobase work runs as lanes in the Ferrobase repo, under the rules of that project.

## Columns

- **ID:** `G` and a number.
- **Need:** the function that is missing or slow.
- **Generic?:** `yes` for a Ferrobase addition. `no` for TS in a package.
- **Waiting lanes:** the lanes that wait for the function.
- **Brief:** the path of the brief.
- **State:** `open`, `brief written`, `in a lane`, `merged` or `not needed`.

## Gaps

| ID | Need | Generic? | Waiting lanes | Brief | State |
|----|------|----------|---------------|-------|-------|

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
| G1 | A package can have the name `core`. The built-in schema gets another name. | yes | Plan 1 waits for G1 to G3 (base lane) | `/Users/nas/code/ferrobase-control/prep/free-core-name.md` | brief written |
| G2 | A JS package can have the name `mail`. The Rust mail package gets the name `mailproto`. | yes | Plan 1 waits for G1 to G3 (base lane) | `/Users/nas/code/ferrobase-control/prep/mail-package-rename.md` | brief written |
| G3 | The app project declares extra fields on `users`, with field rules. | yes | Plan 1 waits for G1 to G3 (base lane) | `/Users/nas/code/ferrobase-control/prep/app-user-fields.md` | brief written |
| G4 | A user must change a temporary password at the next sign-in. | yes | None | `/Users/nas/code/ferrobase-control/prep/must-change-password.md` | brief written |

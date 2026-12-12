# Decisions log

Short, reversible choices made without stopping the run. Product or money
choices stay with Farouk.

## CI gate for the local demo

Decision: every pull request runs a `Docker demo smoke` job that executes
`bash scripts/demo.sh` and then `bash scripts/demo-smoke.sh`.

Why: the target environment is Farouk's own laptop running the demo under
Docker, and the unit suites plus image builds do not prove that journey works.
When something breaks in CI, the job uploads `demo-boot.log`, `demo-smoke.log`
and the container logs as an artifact, and adds a `::error::` annotation, so a
failure never comes back as a bare "step failed".

Reversible: yes. Drop the `demo` job from `.github/workflows/ci.yml`.

## Development-only sign-in stays the only auth until launch

Decision: the dev sign-in path (`POST /v1/dev/sessions`) is the auth used for
now, and the OTP integration waits for a provider choice.

Why: Farouk set the scope change himself. The path already refuses to exist
when the app runs in production, so it cannot leak into a real deployment.

Reversible: yes, it is replaced by the real provider when one is chosen.

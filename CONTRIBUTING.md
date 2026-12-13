# Contributing

Use Node.js 24.24.0 and install the locked dependencies with `npm ci`. See [local setup](README.md#run-locally) for the exact runtime inputs required by the release candidate.

Run `npm run typecheck` and the focused tests relevant to your change. For example, run `node --test tests/player-feedback.test.mjs tests/historical-import-size.test.mjs` for feedback and import boundaries. The PostgreSQL test uses a real, fresh, loopback database named `pitwall_feedback_test` when `PITWALL_TEST_POSTGRES_URL` is set. It applies the migration and leaves test data in that database.

- Explain the issue, reproduction steps and verification in your change description.
- Preserve determinism and historical checkpoint compatibility. The shipped 1.0 engine is frozen. Behavior changes require an explicitly versioned successor.
- Provide provenance and redistribution terms for any new data, images, fonts or code.
- Keep credentials, local feedback data, browser recordings and private QA files out of contributions.
- Report vulnerabilities through the private workflow in [SECURITY.md](SECURITY.md).

# PITWALL 1.0 source preview

Status: **GO for limited source-preview redistribution**.

This directory is the safe manual-upload source preview. It contains original PITWALL software and documentation under Apache-2.0, the approved PITWALL preview artwork and screenshots under the separate brand terms, dependency metadata, the native Netlify Database migration and local SQLite support.

The preview deliberately excludes 23 unresolved third-party or source-dependent runtime files. It is suitable for reviewing the source, architecture, documentation and contribution workflow. It is not a self-contained playable release. The excluded paths and qualified hashes are listed in `docs/runtime-inputs.sha256`, and the limitation is described in `docs/runtime-inputs.md`.

The original development repository, Git history, internal QA evidence, local databases, private configuration and deployment artifacts are outside this directory. The frozen simulation implementation contains 98 files and remains identified as `frenet-competitive-1.0.0`. The freeze manifest is `docs/frozen-engine.sha256`.

Before manual upload, review `LICENSE`, `NOTICE`, `BRAND_ASSETS.md`, `THIRD_PARTY_NOTICES.md` and `README.md`. Keep this directory history-free. Do not add withheld runtime inputs unless their redistribution terms have been separately cleared and the build, hash and redistribution checks are repeated.

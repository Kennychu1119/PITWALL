# PITWALL 1.0

**Behind the wall.** PITWALL is a deterministic motorsport strategy simulator. Manage two drivers, read the live timing and telemetry, and decide when to push, spend electrical energy or pit.

![PITWALL landing page with the original lime-and-carbon concept chassis](docs/landing-desktop.png)

*Actual desktop capture of the approved landing design. [View the mobile capture](docs/landing-mobile.png).*

## Play

- **The Garage** sets the team, starting tyres, circuit, distance and race model. New races use `frenet-competitive-1.0.0`.
- **Race Control** runs a 22-car race with independent pace, energy and pit commands for both drivers, live telemetry and a circuit monitor.
- **Race results and Replay** use recorded session data. Local saves and checkpoints preserve their engine version. Historical Tools hosts the older workflows.
- Monza, Silverstone and Suzuka use versioned circuit inputs. The model uses fictional performance calibration and synthetic pit and Safety Car routes. PITWALL is an independent project.

## Run locally

Install **Node.js 24.24.0** and npm. This source preview intentionally omits 23 third-party or source-dependent runtime files whose redistribution terms are still being confirmed. It is suitable for source review, documentation review and contribution discussion. It is not a self-contained playable release. A maintainer with authorized access can restore the exact files listed in [the runtime-input manifest](docs/runtime-inputs.sha256) at their original paths. See [Runtime inputs](docs/runtime-inputs.md). Verify every input before building.

```sh
npm ci
npm run dev
```

Open [PITWALL](http://127.0.0.1:3000/) or [The Garage](http://127.0.0.1:3000/race-control). For a production-mode check, package the standalone output into a new folder next to the checkout.

```sh
npm run build
npm run package:release -- ../pitwall-local-artifact
cd ../pitwall-local-artifact
node server.js
```

Feedback is optional for local development. Copy [.env.example](.env.example) to `.env.local` and fill the local settings to enable SQLite. Deployed Netlify builds require native PostgreSQL. Netlify applies the SQL under [netlify/database/migrations](netlify/database/migrations) and supplies the connection URL. Configure the exact HTTPS origin and a separate server-side rate secret using the Functions environment settings. For staging, keep access protected and leave indexing disabled.

## Architecture

| Area | Implementation |
| --- | --- |
| Web application | [Next.js App Router](src/app), React, TypeScript and CSS |
| Simulation | [Versioned engines and checkpoint formats](src/simulation), with 100 ms simulation ticks |
| Runtime | Web Worker advances the race. React renders snapshots, telemetry and race controls |
| Persistence | Browser-local saves, replay and historical checkpoints. Feedback alone goes to the configured inbox |
| Feedback | [Server-side validation](src/app/api/feedback/route.ts), SQLite locally and atomic PostgreSQL persistence on Netlify |

See [Contributing](CONTRIBUTING.md), [Security](SECURITY.md), [Changes](CHANGELOG.md), [Third-party notices](THIRD_PARTY_NOTICES.md) and [runtime limitations](docs/runtime-inputs.md).

## Licensing

[Apache-2.0](LICENSE) applies to original PITWALL software and documentation in this preview. It does not license the PITWALL name, wordmark, three-blade mark, Kenny monogram, creator signature, concept artwork or screenshots. Those materials remain available only as part of this PITWALL source preview. See [Brand assets](BRAND_ASSETS.md) and [NOTICE](NOTICE).

## Preview status

This is a limited source-preview release. The original development history, internal QA evidence, local databases, private configuration and 23 unresolved third-party files are excluded. The frozen 98-file simulation implementation and the final engine identity are preserved in the candidate. A full playable build requires the separately cleared runtime input bundle. No qualification or engine changes are part of this preview.

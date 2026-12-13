# Third-party notices

Apache-2.0 applies only to original PITWALL software and documentation. Dependency licenses and third-party data terms apply independently.

| Material | License and distribution status |
| --- | --- |
| APEX Formula scalar adapter | MIT. The adapted implementation identifies its SPDX license and retains the [original notice](src/simulation/dynamics/APEX-FORMULA-LICENSE.txt). Include this notice in distributions of the adapted code. |
| Next.js and React | MIT. Installed through npm. Retain the upstream notices if redistributing dependencies or bundled output. |
| Lucide | ISC. Installed through npm. Retain the upstream notices if redistributing the icon code. |
| Netlify Database SDK | MIT. Installed through npm with its own transitive dependencies. |
| Optional packages and tooling | See the [lockfile](package-lock.json) and [lockfile license inventory](docs/dependency-licenses.md). Dependency tarballs and the compiled Next.js distribution are outside this source export. |
| Historical track data | Bacinger outlines carry MIT; OSM-derived pit data carries ODbL-1.0. The [Legacy notices](public/data-licenses/phase-5b1.txt) and [MIT notice](public/data-licenses/monza-geometry.txt) are included. Generated data is held separately pending confirmation of corresponding sources and redistribution scope. |
| Physical circuit inputs and derived atlas | TUMFTM catalog identifies LGPL-3.0; underlying OpenStreetMap data requires attribution and applicable ODbL obligations. Satellite-derived width provenance and the exact scope of the derived-data obligations still require clearance. The geometry and the derived atlas are excluded. [TUM input revision](https://github.com/TUMFTM/racetrack-database/tree/e59595d1f3573b30d1ded6a08984935b957688e0) · [OSM attribution](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) · [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) |
| Team imagery and roster snapshot | The team illustrations were generated using factory livery references. The roster snapshot draws on event and timing sources. The images, roster file and setup fixtures containing roster data are excluded pending applicable source and mark clearance. [Formula 1 IP guidelines](https://www.formula1.com/en/information/guidelines.4EOKE9RRqevL4niTK9kWyt) |
| FIA rule and timing references | The simulation uses source-linked numeric facts and project-written models. League, event and team marks remain separate. |
| Fonts and PITWALL assets | System font stacks and local fallbacks. The export includes no standalone font files. PITWALL concept imagery, screenshots and creator identity are project-owned preview assets with separate brand terms. See [Brand assets](BRAND_ASSETS.md). |

For a hosting artifact, inventory the actual target platform’s bundled dependencies, including any optional native dependencies, and carry their applicable notices and redistribution materials. Preserve Apache NOTICE material where an upstream work supplies it. The 23 unresolved runtime files are excluded from this preview and are not covered by its license.

# Runtime inputs and build limitation

The source preview omits 23 third-party or source-dependent files whose redistribution terms are unresolved. The [SHA-256 manifest](runtime-inputs.sha256) specifies the qualified input hashes and paths used by the private verification build. The source modules import some of these inputs directly, so this preview cannot compile into the complete playable application by itself.

1. Obtain separately cleared inputs from the project maintainer through an authorized channel. The manifest contains hashes and paths only.
2. Copy the inputs into a separate checkout at the indicated paths and run `node scripts/verify-runtime-inputs.mjs` to check each SHA-256. The four race fixtures contain only their qualified `setup` field.
3. Run `npm ci`, `npm run build` and the focused tests. Use [the engine manifest](frozen-engine.sha256) to verify the 98 frozen simulation files.

The package includes the original Garage fallback to the project chassis when a team image is unavailable. The private verification build used the qualified artwork and data. A fully playable public release requires documented rights to redistribute the exact inputs or an approved release design with cleared replacements and corresponding verification.

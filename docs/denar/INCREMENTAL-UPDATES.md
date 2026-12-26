# Denar portable incremental updates and restart (V0.1.5)

## Decision
Electron-builder's existing Windows differential update is for NSIS installers; this workflow uses `--dir` and unpacked ZIPs. Denar retains its portable format, GitHub workflow provenance checks, SHA-256 verification, one-click launcher and full build fallback. No compiler or dependency installation runs on the user's PC.

## Portable file-level patches

Each successful Windows workflow creates the existing complete archive, and optionally a checked manifest and patch archive. The manifest contains the target commit SHA and SHA-256 plus size of **every** regular file in the target. The patch contains only changed files relative to a previous successful build's checksum-verified manifest. If the earlier manifest is unavailable, a bootstrap pack of app-specific resources and the executable can work against an older compatible cache. The complete archive is always published; optional patch creation or upload failure must not prevent its availability. Patches are published and selected only when the compressed patch plus manifest are at least 20% smaller than the full archive.

The downloader checks release and workflow provenance, pinned GitHub asset URLs, SHA-256 hashes and advertised lengths. It separately copies and checks reusable files from the previous build before downloading the patch. The existing hardened archive extractor handles ZIPs. All staged files are checked against the verified manifest, including unchanged files; stale, deleted or unlisted files are not copied. Any discrepancy falls back to the complete verified archive. The old cached build remains unchanged, and a new cache entry is created only after verification. The application profile is not part of this process.

The updater runs in a separate Electron-as-Node process, with ASAR file virtualization disabled there. This corrects the V0.1.2 workflow's failure when its bundled updater self-test tried writing a fixture called app.asar. The application itself still uses normal ASAR virtualization.

From V0.1.4, **Settings → About → Check for updates** waits up to 24 minutes for the latest in-progress trusted GitHub workflow, then downloads and verifies the successful release. It also waits for a concurrent background launcher update to finish. Compilation is still performed by GitHub on a qualifying push; the desktop app does not trigger authenticated builds or run a local compiler. After a verified new cache entry is selected, it uses the normal application quit guards and lifecycle cleanup, then relaunches the new executable. Active tasks may prompt before quitting, and critical write holds postpone the restart. A failed or cancelled build, verification failure, or blocked restart leaves the previous build intact. V0.1.3 users must close/reopen once after downloading V0.1.4 because automatic restart is implemented by the new version.

V0.2.9 retains no permanent rollback copy. Old verified versions are removed only after a successful managed startup, with running and newer builds protected. Directly extracted downloads can be adopted into the managed cache using the release manifest; Desktop and Start menu shortcuts are refreshed before cleanup. The first upgrade may use a full ZIP if the installed updater does not yet support patches or unchanged files do not match. Future updates can skip unchanged file downloads across compatible releases. A changed app.asar is downloaded in full; this is file-level differential delivery, not binary block-level patching or hot reload.

## CI cache policy

Use the existing pnpm store caching, version-keyed Electron download and upstream packaging tool caches, and the proven Electron-native better-sqlite3 cache. The keys include lockfile, platform, architecture and applicable package/Node/version/patch inputs. Build and type checks still run on GitHub; the upstream private-cloud JS bundle-cache workflow is not enabled, and no cached source bundle replaces compilation. Actions artifact compression uses level 1 to reduce compression CPU time; the user-facing release ZIP and patch retain optimal compression. An in-progress working-build job is no longer cancelled by a new push.

## Validation

- Run `node --test scripts/release/denar-portable-update.test.mjs`; Windows additionally exercises the existing extraction script using an actual .NET ZIP.
- Run `node resources/denar-updater/launcher.mjs --self-test` in regular Node and against the packaged Windows EXE in Electron-as-Node mode.
- CI retains the existing profile/protocol isolation smoke test. Only a successful run is considered by the launcher.
- In a controlled synthetic fixture containing 64 MiB unchanged binary files and an 8 MiB changed app.asar, the compressed complete ZIP was 75,520,859 bytes, the patch ZIP was 8,391,302 bytes, and the manifest was 475 bytes. Download size decreased 88.89%; local manifest generation took 158 ms and staged reconstruction/verification 500 ms. This is a local illustrative measurement, not production Windows timing.
- V0.1.2 CI logs showed dependency install about 135 seconds, source build about 101 seconds and unpacked Windows packaging about 183 seconds before the updater self-test failure. A cold and then warm successful CI run are required to quantify actual cache improvements. Each new release reports actual archive/patch bytes in its workflow summary; the launcher logs patch transfer savings and elapsed time.

V0.1.5 uses Electron original-fs during restart validation, records failures by phase in launcher.log, and embeds the GitHub commit in the portable build to detect the latest running version even outside the cache. V0.1.4 actual logs report 169 MB in 38 seconds (60% download saved, 588 MiB reused, 1,338 verified files). GitHub run 51766801555 restored the SQLite native cache; this version preserves the cache key and reports the packaged native SHA-256.

# educationperfected

Installs the verified EducationPerfected platform binary from the project's
GitHub releases (checksum-verified against the release's SHA256SUMS).

```
npm install -g --allow-scripts=educationperfected educationperfected
educationperfected setup
```

The `--allow-scripts` opt-in is needed on npm 12+, which blocks dependency
install scripts by default; the postinstall is what downloads and verifies the
platform binary.

This package installs the command line only. The desktop app comes with the
per-OS installers (Windows setup exe, macOS .pkg, Linux .deb/.rpm) attached
to the same releases.

Disclaimer (Last updated: 29 November 2026): independent hobby project, not affiliated with Education Perfect.
Automating schoolwork can violate school or service rules and can be detected, marked wrong, or acted on. No warranty, no liability, no
promise it keeps working. Students who choose to use this product do so at their own responsibility, and it is not recommended to use it
for homework tasks. Use only where you have permission, on your own account, supervised, and at your own risk. Full text:
https://github.com/404-Page-Found/EducationPerfected/blob/main/docs/disclaimer.md

Source and releases: https://github.com/404-Page-Found/EducationPerfected

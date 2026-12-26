#!/bin/sh
# EducationPerfected installer for macOS and Linux.
# Downloads the raw binary for this machine plus SHA256SUMS from a release,
# verifies the checksum, then installs to ~/.local/bin (no sudo).
# Usage: sh install.sh [--accept-disclaimer] [version]   (default: latest release)
#   Pass --accept-disclaimer or set EP_ACCEPT_DISCLAIMER=1 to accept without prompting (for automation).
set -eu
accept_disclaimer=0
if [ "${1:-}" = "--accept-disclaimer" ]; then
  accept_disclaimer=1
  shift
fi
if [ "${EP_ACCEPT_DISCLAIMER:-}" = "1" ]; then
  accept_disclaimer=1
fi
# Disclaimer gate: shown before any download or install side effect so users
# can decline before anything changes. Automation passes --accept-disclaimer
# or sets EP_ACCEPT_DISCLAIMER=1 (used by the Publish lane's end-to-end check).
echo "Disclaimer (Last updated: 29 November 2026): independent hobby project, not affiliated with Education Perfect."
echo "Automating schoolwork can violate school or service rules and can be detected, marked wrong, or acted on. No warranty, no liability, no promise it keeps working. Students who choose to use this product do so at their own responsibility, and it is not recommended to use it for homework tasks. Use only where you have permission, on your own account, supervised, and at your own risk."
echo "Full text: https://github.com/404-Page-Found/EducationPerfected/blob/main/docs/disclaimer.md"
if [ "$accept_disclaimer" -ne 1 ]; then
  printf 'Do you accept the disclaimer? Type Y to continue or N to cancel: '
  read -r answer || answer=N
  case "$answer" in
    [Yy]|[Yy][Ee][Ss]) ;;
    *) echo "Disclaimer declined; nothing was installed. Pass --accept-disclaimer or set EP_ACCEPT_DISCLAIMER=1 to accept without prompting." >&2; exit 1;;
  esac
fi
version=${1:-latest}
if [ "$version" = latest ]; then
  base="${EP_INSTALL_BASE_URL:-https://github.com/404-Page-Found/EducationPerfected/releases/latest/download}"
else
  base="${EP_INSTALL_BASE_URL:-https://github.com/404-Page-Found/EducationPerfected/releases/download/v$version}"
fi
case "$(uname -s)" in
  Darwin) os=macos;;
  Linux) os=linux;;
  *) echo "Unsupported OS: $(uname -s)" >&2; exit 1;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64;;
  x86_64|amd64) arch=x64;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1;;
esac
asset="educationperfected-$os-$arch"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "Downloading $asset"
curl -fsSL "$base/$asset" -o "$tmp/$asset"
curl -fsSL "$base/SHA256SUMS" -o "$tmp/SHA256SUMS"
expected=$(awk -v f="$asset" '{n=$2; sub(/^\*/, "", n); if (n == f) {print $1; exit}}' "$tmp/SHA256SUMS")
[ -n "$expected" ] || { echo "SHA256SUMS has no line for $asset" >&2; exit 1; }
actual=$(sha256sum "$tmp/$asset" 2>/dev/null || shasum -a 256 "$tmp/$asset")
actual=${actual%% *}
[ "$actual" = "$expected" ] || { echo "Checksum mismatch for $asset; download discarded." >&2; exit 1; }
dest="$HOME/.local/bin"
mkdir -p "$dest"
install -m 755 "$tmp/$asset" "$dest/educationperfected"
# Install record: uninstall reads this to remove exactly what this install created.
printf '%s\n' "{\"version\":1,\"method\":\"install-sh\",\"files\":[\"$dest/educationperfected\",\"$dest/educationperfected-install.json\"]}" > "$dest/educationperfected-install.json"
echo "Verified and installed to $dest/educationperfected"
echo "Disclaimer accepted (Last updated: 29 November 2026). Full text: https://github.com/404-Page-Found/EducationPerfected/blob/main/docs/disclaimer.md"
case ":$PATH:" in *":$dest:"*) ;; *) echo "Add $dest to your PATH to run it from anywhere.";; esac
echo "Next: educationperfected setup"

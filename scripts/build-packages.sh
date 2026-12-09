#!/usr/bin/env bash
# Build the per-platform packages (pkg/deb/rpm) around an already-validated
# candidate binary and its desktop app payload, then prove each package
# carries those exact bytes by expanding/extracting it and comparing the
# binary plus representative app files. Fails closed on any mismatch.
set -euo pipefail
target=$1; version=$2; src=$3; out=$4
[[ -f "$src" ]]
payload="$4/app-payload"
[[ -d "$payload" ]]
# The app payload includes Electron's Chromium. Package file extraction installs
# the browser; do not run the terminal CLI's separate Chrome download.
case "$version" in (*[!0-9.]*|'') echo "version must be numeric parts"; exit 1;; (*) ;; esac
identical() { local left=$1 right=$2; cmp -s "$left" "$right" || { echo "package payload is not byte-identical to the validated candidate: $left"; exit 1; }; }
mkdir -p "$out"
out=$(cd "$out" && pwd)
case "$target" in
  macos-*)
    command -v pkgbuild >/dev/null || { echo "pkgbuild not found on this runner"; exit 1; }
    payload_root=$(mktemp -d)
    mkdir -p "$payload_root/usr/local/bin" "$payload_root/Applications"
    install -m 755 "$src" "$payload_root/usr/local/bin/educationperfected"
    cp -R "$payload/EducationPerfected.app" "$payload_root/Applications/EducationPerfected.app"
    # Install record: uninstall reads this to remove exactly what this install created.
    printf '%s\n' '{"version":1,"method":"pkg","files":["/usr/local/bin/educationperfected","/usr/local/bin/educationperfected-install.json"],"directories":["/Applications/EducationPerfected.app"],"receipt":"com.404pf.educationperfected"}' > "$payload_root/usr/local/bin/educationperfected-install.json"
    pkg="$out/educationperfected-$target.pkg"
    pkgbuild --root "$payload_root" --identifier com.404pf.educationperfected --version "$version" --install-location / "$pkg" >/dev/null
    check=$(mktemp -d)
    pkgutil --expand-full "$pkg" "$check/expanded" >/dev/null
    identical "$check/expanded/Payload/usr/local/bin/educationperfected" "$src"
    identical "$check/expanded/Payload/Applications/EducationPerfected.app/Contents/Resources/app/main.cjs" "$payload/EducationPerfected.app/Contents/Resources/app/main.cjs"
    [[ -f "$check/expanded/Payload/Applications/EducationPerfected.app/Contents/MacOS/EducationPerfected" ]]
    ;;
  linux-x64|linux-arm64)
    mkdir -p "$out"
case "$target" in
      linux-x64) debarch=amd64; rpmarch=x86_64;;
      linux-arm64) debarch=arm64; rpmarch=aarch64;;
      *) echo "unsupported target: $target"; exit 1;;
    esac
    command -v dpkg-deb >/dev/null || { echo "dpkg-deb not found on this runner"; exit 1; }
    work=$(mktemp -d)
    # .desktop entry and icon shared by the deb and rpm payloads.
    desktop_file() {
      local root=$1
      mkdir -p "$root/usr/share/applications" "$root/usr/share/icons/hicolor/256x256/apps" "$root/usr/lib/educationperfected"
      printf '[Desktop Entry]\nType=Application\nName=EducationPerfected\nComment=Education Perfect helper\nExec=/usr/lib/educationperfected/app/educationperfected-app\nIcon=educationperfected\nTerminal=false\nCategories=Education;\n' > "$root/usr/share/applications/educationperfected.desktop"
      cp "$payload/resources/branding/icon-256.png" "$root/usr/share/icons/hicolor/256x256/apps/educationperfected.png"
      cp -R "$payload" "$root/usr/lib/educationperfected/app"
      chmod 755 "$root/usr/lib/educationperfected/app/educationperfected-app"
    }
    # .deb
    mkdir -p "$work/deb/DEBIAN" "$work/deb/usr/bin"
    install -m 755 "$src" "$work/deb/usr/bin/educationperfected"
    desktop_file "$work/deb"
    # Install record: uninstall reads this to remove exactly what this install created.
    printf '%s\n' '{"version":1,"method":"deb","files":["/usr/bin/educationperfected","/usr/bin/educationperfected-install.json"],"directories":["/usr/lib/educationperfected"]}' > "$work/deb/usr/bin/educationperfected-install.json"
    printf 'Package: educationperfected\nVersion: %s\nArchitecture: %s\nMaintainer: 404-Page-Found\nDescription: Education Perfect helper CLI and desktop app (packaged binary)\n' "$version" "$debarch" > "$work/deb/DEBIAN/control"
    dpkg-deb --build --root-owner-group "$work/deb" "$out/educationperfected_${version}_${debarch}.deb" >/dev/null
    ex=$(mktemp -d)
    dpkg-deb --extract "$out/educationperfected_${version}_${debarch}.deb" "$ex"
    identical "$ex/usr/bin/educationperfected" "$src"
    identical "$ex/usr/lib/educationperfected/app/resources/app/main.cjs" "$payload/resources/app/main.cjs"
    [[ -f "$ex/usr/share/applications/educationperfected.desktop" ]]
    # .rpm
    command -v rpmbuild >/dev/null || { echo "rpmbuild not found on this runner (apt-get install rpm)"; exit 1; }
    mkdir -p "$work/rpm/BUILD" "$work/rpm/RPMS" "$work/rpm/SOURCES" "$work/rpm/SPECS" "$work/rpm/SRPMS"
    cp "$src" "$work/rpm/SOURCES/educationperfected"
    rpm_payload=$(mktemp -d); desktop_file "$rpm_payload"
    (cd "$rpm_payload" && tar -cf "$work/rpm/SOURCES/app-payload.tar" usr)
    cat > "$work/rpm/SPECS/educationperfected.spec" <<SPEC
%global __os_install_post %{nil}
Name: educationperfected
Source0: educationperfected
Source1: app-payload.tar
Version: $version
Release: 1
Summary: Education Perfect helper CLI (packaged binary)
License: MIT
BuildArch: $rpmarch
%description
Packaged command-line app that opens Education Perfect in a dedicated browser window.
%install
mkdir -p %{buildroot}/usr/bin
install -m 755 %{SOURCE0} %{buildroot}/usr/bin/educationperfected
# Desktop app payload (app directory, .desktop entry, icon).
tar -xf %{SOURCE1} -C %{buildroot}
# Install record: uninstall reads this to remove exactly what this install created.
printf '%s\\n' '{"version":1,"method":"rpm","files":["/usr/bin/educationperfected","/usr/bin/educationperfected-install.json"],"directories":["/usr/lib/educationperfected"]}' > %{buildroot}/usr/bin/educationperfected-install.json
%files
/usr/bin/educationperfected
/usr/bin/educationperfected-install.json
/usr/lib/educationperfected
/usr/share/applications/educationperfected.desktop
/usr/share/icons/hicolor/256x256/apps/educationperfected.png
SPEC
    rpmbuild -bb --define "_topdir $work/rpm" "$work/rpm/SPECS/educationperfected.spec" >/dev/null
    rpm_file=$(find "$work/rpm/RPMS" -name '*.rpm' | head -1)
    [[ -n "$rpm_file" ]]
    mv "$rpm_file" "$out/educationperfected-${version}-1.${rpmarch}.rpm"
    exr=$(mktemp -d)
    (cd "$exr" && rpm2cpio "$out/educationperfected-${version}-1.${rpmarch}.rpm" | cpio -idm --quiet)
    identical "$exr/usr/bin/educationperfected" "$src"
    identical "$exr/usr/lib/educationperfected/app/resources/app/main.cjs" "$payload/resources/app/main.cjs"
    [[ -f "$exr/usr/share/applications/educationperfected.desktop" ]]
    ;;
  *)
    echo "no packages for target $target";;
esac

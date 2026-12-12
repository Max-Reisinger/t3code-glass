#!/usr/bin/env bash
# ==============================================================================
# T3 Code Glass — Liquid Glass UI & Quota Installer for macOS T3 Code (0.1.13+)
#
# Upstream Credits:
#   - Official T3 Code: https://github.com/pingdotgg/t3code (MIT License)
#   - Telemetry UI Fork: https://github.com/nanami-0713/t3code (MIT License)
#   - Quota UI Upstream: https://github.com/Leobai03/t3code-quota-ui (MIT License)
#   - Repository: https://github.com/Max-Reisinger/t3code-glass (MIT License)
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash
#
# Options:
#   --lang zh|en     UI language mode (default: zh)
#   --app <path>     Explicit path to T3 Code .app bundle
#   --update         Upgrade the official stable app and reapply Glass
#   --build-full     Clone MIT telemetry fork & build full standalone t3 (Beta).app from source
#   --relaunch       Quit and relaunch T3 Code automatically after patching
# ==============================================================================

set -euo pipefail

REPO_REF="${T3_QUOTA_UI_REF:-main}"
REPO_RAW_BASE="https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/${REPO_REF}"
REAL_HOME="${HOME}"
if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
  _SUDO_HOME="$(dscl . -read "/Users/${SUDO_USER}" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || true)"
  [[ -n "${_SUDO_HOME}" && -d "${_SUDO_HOME}" ]] && REAL_HOME="${_SUDO_HOME}"
fi
BACKUP_ROOT="${REAL_HOME}/.t3/quota-ui-backups"

LANG_MODE="zh"
TARGET_APP=""
BUILD_FULL="0"
UPDATE="0"
AUTO_RELAUNCH="0"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --lang)
      LANG_MODE="${2:-zh}"
      shift 2
      ;;
    --lang=*)
      LANG_MODE="${1#*=}"
      shift
      ;;
    --app)
      TARGET_APP="${2:-}"
      shift 2
      ;;
    --app=*)
      TARGET_APP="${1#*=}"
      shift
      ;;
    --update)
      UPDATE="1"
      shift
      ;;
    --build-full|--full)
      BUILD_FULL="1"
      shift
      ;;
    --relaunch|--restart)
      AUTO_RELAUNCH="1"
      shift
      ;;
    -h|--help)
      cat <<'EOF'
T3 Code Quota UI Installer (macOS)

Usage:
  bash install.sh [options]

Options:
  --lang zh|en     Choose Chinese (zh, default) or English (en) UI labels
  --app <path>     Target a specific .app (e.g. "/Applications/T3 Code.app")
  --update         Upgrade the official stable app and reapply Glass
  --build-full     Build full Telemetry UI Edition (t3 (Beta).app) from source
  --relaunch       Automatically restart the app after installation
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ "${UPDATE}" == 1 && "${BUILD_FULL}" == 1 ]]; then
  echo "Error: --update cannot be combined with --build-full." >&2
  exit 1
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: install.sh currently targets macOS (.app bundles)." >&2
  exit 1
fi

WORK_TMP="$(mktemp -d "${TMPDIR:-/tmp}/t3code-quota-ui.XXXXXX")"
SWAP_NEW=""
SWAP_OLD=""
BACKUP_SWAP=""
cleanup() {
  if [[ -n "${SWAP_OLD}" && -d "${SWAP_OLD}" && -n "${SWAP_NEW}" && ! -e "${SWAP_NEW}" && -e "${TARGET_APP}" ]]; then
    mv "${TARGET_APP}" "${SWAP_NEW}" || echo "Error: Previous app preserved at ${SWAP_OLD}." >&2
  fi
  if [[ -n "${SWAP_NEW}" && -e "${SWAP_NEW}" ]]; then
    rm -rf "${SWAP_NEW}" 2>/dev/null || true
  fi
  if [[ -n "${SWAP_OLD}" && -e "${SWAP_OLD}" && -n "${TARGET_APP:-}" && ! -e "${TARGET_APP}" ]]; then
    mv "${SWAP_OLD}" "${TARGET_APP}" || echo "Error: Previous app preserved at ${SWAP_OLD}." >&2
  fi
  if [[ -n "${BACKUP_SWAP}" && -d "${BACKUP_SWAP}" ]]; then
    if [[ -d "${BACKUP_SWAP}/previous" && ! -e "${BACKUP_DIR}" ]]; then
      mv "${BACKUP_SWAP}/previous" "${BACKUP_DIR}" || return 1
    fi
    rm -rf "${BACKUP_SWAP}"
  fi
  rm -rf "${WORK_TMP}" 2>/dev/null || true
}
trap cleanup EXIT

CURL_RETRY_ARGS=(--retry 3 --retry-delay 1 --connect-timeout 15 --max-time 60)

verify_remote_sha256() {
  local rel_path="$1"
  local file_path="$2"
  local manifest="${WORK_TMP}/checksums.sha256"
  if [[ ! -f "${manifest}" ]]; then
    curl -fsSL "${CURL_RETRY_ARGS[@]}" "${REPO_RAW_BASE}/checksums.sha256" -o "${manifest}" 2>/dev/null || true
  fi
  if [[ -f "${manifest}" ]]; then
    local expected
    expected="$(awk -v p="${rel_path}" '$2 == p || $2 == ("./" p) { print $1; exit }' "${manifest}")"
    if [[ -n "${expected}" ]]; then
      local actual
      actual="$(shasum -a 256 "${file_path}" | awk '{print $1}')"
      if [[ "${actual}" != "${expected}" ]]; then
        echo "Error: SHA-256 checksum mismatch for ${rel_path}!" >&2
        echo "  Expected: ${expected}" >&2
        echo "  Actual  : ${actual}" >&2
        exit 1
      fi
      return 0
    fi
  fi
  if [[ "${T3_QUOTA_UI_REQUIRE_CHECKSUM:-0}" == "1" ]]; then
    echo "Error: T3_QUOTA_UI_REQUIRE_CHECKSUM=1 set, but no checksum entry found for ${rel_path}." >&2
    exit 1
  fi
}

pin_remote_ref() {
  if [[ "${REPO_REF}" == "main" ]]; then
    local resolved_sha=""
    resolved_sha="$(curl -fsSL --connect-timeout 5 --max-time 8 -H "Accept: application/vnd.github.sha" "https://api.github.com/repos/Max-Reisinger/t3code-glass/commits/main" 2>/dev/null || true)"
    if [[ "${resolved_sha}" =~ ^[0-9a-f]{40}$ ]]; then
      REPO_REF="${resolved_sha}"
      REPO_RAW_BASE="https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/${REPO_REF}"
    fi
  fi
}

resolve_script() {
  local name="$1"
  local script_dir=""
  if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
    script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  fi
  if [[ -n "${script_dir}" && -f "${script_dir}/scripts/${name}" ]]; then
    printf '%s\n' "${script_dir}/scripts/${name}"
    return 0
  fi
  pin_remote_ref
  local dest="${WORK_TMP}/${name}"
  echo "==> Downloading ${name} (ref: ${REPO_REF:0:12})..." >&2
  curl -fsSL "${CURL_RETRY_ARGS[@]}" "${REPO_RAW_BASE}/scripts/${name}" -o "${dest}"
  verify_remote_sha256 "scripts/${name}" "${dest}"
  if [[ "${name}" == "patch-asar.mjs" ]]; then
    if [[ -z "${BASH_SOURCE[0]:-}" || ! -f "${BASH_SOURCE[0]}" ]]; then
      curl -fsSL "${CURL_RETRY_ARGS[@]}" "${REPO_RAW_BASE}/install.sh" -o "${WORK_TMP}/install.sh"
      T3_QUOTA_UI_REQUIRE_CHECKSUM=1 verify_remote_sha256 "install.sh" "${WORK_TMP}/install.sh"
    fi
    mkdir -p "${WORK_TMP}/stardust"
    curl -fsSL "${CURL_RETRY_ARGS[@]}" "${REPO_RAW_BASE}/scripts/stardust/v9-stardust.css" -o "${WORK_TMP}/stardust/v9-stardust.css"
    verify_remote_sha256 "scripts/stardust/v9-stardust.css" "${WORK_TMP}/stardust/v9-stardust.css"
  fi
  printf '%s\n' "${dest}"
}

prepare_official_update() {
  local releases="https://github.com/pingdotgg/t3code/releases"
  local manifest="${WORK_TMP}/latest-mac.yml" version arch file expected cached
  local archive="${WORK_TMP}/update.zip" unpack="${WORK_TMP}/official"
  if [[ "$(plutil -extract CFBundleIdentifier raw -o - "${PLIST_PATH}")" != com.t3tools.t3code ||
        ! "${APP_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Error: --update requires the stable T3 Code app." >&2
    exit 1
  fi
  local expected_version="${T3_GLASS_EXPECTED_VERSION:-}"
  local feed="latest/download"
  if [[ -n "${expected_version}" ]]; then
    [[ "${expected_version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
    feed="download/v${expected_version}"
  fi
  echo "==> Checking the official T3 Code macOS release..."
  curl -fsSL --proto '=https' "${CURL_RETRY_ARGS[@]}" "${releases}/${feed}/latest-mac.yml" -o "${manifest}"
  version="$(awk '/^version: / {print $2; exit}' "${manifest}" | tr -d "'\"")"
  if [[ ! "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "Error: Invalid release version." >&2
    exit 1
  fi
  if [[ -n "${expected_version}" && "${version}" != "${expected_version}" ]]; then
    echo "Error: Desktop requested ${expected_version}, received ${version}." >&2
    exit 1
  fi
  if ! awk -v old="${APP_VERSION}" -v new="${version}" 'BEGIN {
    split(old, a, /[.]/); split(new, b, /[.]/)
    for (i=1; i<=3; i++) if (a[i]+0 != b[i]+0) exit (b[i]+0 > a[i]+0 ? 0 : 1)
    exit 1
  }'; then
    if [[ -n "${expected_version}" ]]; then
      echo "Error: Desktop update must be newer than ${APP_VERSION}." >&2
      exit 1
    fi
    echo "==> No update needed (installed ${APP_VERSION}, latest ${version})."
    exit 0
  fi
  case "$(uname -m)" in
    arm64) arch=arm64 ;;
    x86_64)
      arch=x64
      if [[ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" == 1 ]]; then
        arch=arm64
      fi
      ;;
    *) echo "Error: Unsupported Mac architecture." >&2; exit 1 ;;
  esac
  file="T3-Code-${version}-${arch}.zip"
  expected="$(awk -v file="${file}" '
    $1 == "-" { selected = ($2 == "url:" && $3 == file) }
    selected && $1 == "sha512:" { print $2; exit }
  ' "${manifest}")"
  if [[ ! "${expected}" =~ ^[A-Za-z0-9+/]{86}==$ ]]; then
    echo "Error: Missing official SHA-512 for ${file}." >&2
    exit 1
  fi
  cached="${REAL_HOME}/Library/Caches/t3code-updater/pending/${file}"
  if [[ -f "${cached}" ]] && cp "${cached}" "${archive}" &&
     [[ "$(openssl dgst -sha512 -binary "${archive}" | openssl base64 -A)" == "${expected}" ]]; then
    echo "==> Using verified cached ${file}."
  else
    echo "==> Downloading ${file}..."
    curl -fSL --proto '=https' --retry 3 --connect-timeout 15 --max-time 3600 "${releases}/download/v${version}/${file}" -o "${archive}"
    if [[ "$(openssl dgst -sha512 -binary "${archive}" | openssl base64 -A)" != "${expected}" ]]; then
      echo "Error: SHA-512 mismatch for ${file}." >&2
      exit 1
    fi
  fi

  ditto -x -k "${archive}" "${unpack}"
  local bundles=("${unpack}"/*.app)
  if [[ ${#bundles[@]} != 1 || ! -d "${bundles[0]}" || -L "${bundles[0]}" ]]; then
    echo "Error: Expected one application in the official archive." >&2
    exit 1
  fi
  SOURCE_APP="${bundles[0]}"
  # Check the original Developer ID before modifying anything or running bundled Electron.
  codesign --verify --deep --strict -R='identifier "com.t3tools.t3code" and anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "ARK85ZXQ4Z"' "${SOURCE_APP}"
  PLIST_PATH="${SOURCE_APP}/Contents/Info.plist"
  ASAR_PATH="${SOURCE_APP}/Contents/Resources/app.asar"
  if [[ "$(plutil -extract CFBundleShortVersionString raw -o - "${PLIST_PATH}")" != "${version}" || ! -s "${ASAR_PATH}" ]]; then
    echo "Error: Official bundle does not match release ${version}." >&2
    exit 1
  fi
  echo "==> Verified T3 Tools signature. Updating ${APP_VERSION} -> ${version}."
  APP_VERSION="${version}"
}

fix_antigravity_install_metadata() {
  local tools_dir="${REAL_HOME}/.t3/tools/antigravity-acp"
  [[ -d "${tools_dir}" ]] || return 0
  while IFS= read -r -d '' meta_file; do
    if ! grep -q '"harness"' "${meta_file}" 2>/dev/null; then
      local parent_dir
      parent_dir="$(dirname "${meta_file}")"
      chmod u+w "${parent_dir}" "${meta_file}" 2>/dev/null || true
      python3 - "${meta_file}" <<'PY' 2>/dev/null || true
import json, sys
p = sys.argv[1]
with open(p, "r", encoding="utf-8") as f:
    data = json.load(f)
if "harness" not in data:
    data["harness"] = None
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
        f.write("\n")
PY
      chmod 0400 "${meta_file}" 2>/dev/null || true
      chmod 0500 "${parent_dir}" 2>/dev/null || true
    fi
  done < <(find "${tools_dir}" -name ".install-complete.json" -print0 2>/dev/null)
}

if [[ "${BUILD_FULL}" == "1" ]]; then
  echo "==> [Full Telemetry Build Mode] Checking build prerequisites (git, node, pnpm)..."
  for cmd in git node pnpm; do
    if ! command -v "${cmd}" >/dev/null 2>&1; then
      echo "Error: --build-full requires '${cmd}' in PATH. Install it or run without --build-full to patch your existing T3 Code app in 3 seconds." >&2
      exit 1
    fi
  done
  SOURCE_PATCHER="$(resolve_script "apply-source-patches.mjs")"
  SRC_DIR="${WORK_TMP}/t3code-src"
  echo "==> Cloning Telemetry UI branch (nanami-0713/t3code#feat/restrained-telemetry-ui)..."
  git clone --depth 1 -b feat/restrained-telemetry-ui https://github.com/nanami-0713/t3code.git "${SRC_DIR}"
  (
    cd "${SRC_DIR}"
    [[ -f .env.example && ! -f .env ]] && cp .env.example .env
    node "${SOURCE_PATCHER}" "${SRC_DIR}"
    export PATH="${SRC_DIR}/node_modules/.bin:${PATH}"
    pnpm install
    pnpm run dist:desktop:local-update
  )
  LATEST_ZIP="$(ls -t "${HOME}"/.t3/local-updates/T3-Code-*-arm64.zip "${HOME}"/.t3/local-updates/T3-Code-*.zip 2>/dev/null | head -n 1 || true)"
  if [[ -z "${LATEST_ZIP}" ]]; then
    echo "Error: Could not find built desktop archive in ~/.t3/local-updates/" >&2
    exit 1
  fi
  rm -rf "/Applications/t3 (Beta).app"
  ditto -x -k "${LATEST_ZIP}" /Applications/
  TARGET_APP="/Applications/t3 (Beta).app"
fi

if [[ -z "${TARGET_APP}" ]]; then
  CANDIDATES=(
    "/Applications/t3 (Beta).app"
    "/Applications/T3 Code (Beta).app"
    "/Applications/T3 Code.app"
    "/Applications/T3 Code (Nightly).app"
    "${HOME}/Applications/t3 (Beta).app"
    "${HOME}/Applications/T3 Code (Beta).app"
    "${HOME}/Applications/T3 Code.app"
    "${HOME}/Applications/T3 Code (Nightly).app"
  )
  for candidate in "${CANDIDATES[@]}"; do
    if [[ "${UPDATE}" == 1 && ( "${candidate}" == */"t3 (Beta).app" || "${candidate}" == *"(Nightly).app" ) ]]; then
      continue
    fi
    if [[ -d "${candidate}" ]]; then
      TARGET_APP="${candidate}"
      break
    fi
  done
fi

if [[ -z "${TARGET_APP}" || ! -d "${TARGET_APP}" ]]; then
  echo "Error: No T3 Code installation found in /Applications." >&2
  echo "Please install T3 Code from https://t3.codes first (or run with --build-full), then re-run this command." >&2
  exit 1
fi

if [[ "${TARGET_APP}" != *.app || "${TARGET_APP}" == *".."* ]]; then
  echo "Error: Target path must be a valid .app bundle: ${TARGET_APP}" >&2
  exit 1
fi

ASAR_PATH="${TARGET_APP}/Contents/Resources/app.asar"
PLIST_PATH="${TARGET_APP}/Contents/Info.plist"
if [[ ! -f "${PLIST_PATH}" || ! -d "${TARGET_APP}/Contents/Resources" ]]; then
  echo "Error: Invalid app bundle structure at ${TARGET_APP}" >&2
  exit 1
fi

APP_BASENAME="$(basename "${TARGET_APP}" .app)"
SAFE_ID="$(printf '%s' "${APP_BASENAME}" | tr ' ()/' '____')"
APP_VERSION="$(plutil -extract CFBundleShortVersionString raw -o - "${PLIST_PATH}" 2>/dev/null || echo "unknown")"
SOURCE_APP="${TARGET_APP}"
if [[ "${UPDATE}" == 1 ]]; then
  prepare_official_update
fi
BACKUP_DIR="${BACKUP_ROOT}/${SAFE_ID}"
mkdir -p "${BACKUP_DIR}"

SAVED_VERSION=""
if [[ -f "${BACKUP_DIR}/version.txt" ]]; then
  SAVED_VERSION="$(cat "${BACKUP_DIR}/version.txt")"
fi

if [[ ! -f "${ASAR_PATH}" ]]; then
  if [[ -f "${BACKUP_DIR}/app.asar.orig" && -f "${BACKUP_DIR}/Info.plist.orig" ]]; then
    echo "==> Detected missing app.asar in ${TARGET_APP}; will recover clean base from ${BACKUP_DIR}..."
  else
    echo "Error: ${ASAR_PATH} is missing and no clean backup was found in ${BACKUP_DIR}." >&2
    echo "Please reinstall T3 Code from https://t3.codes first, then re-run this installer." >&2
    exit 1
  fi
fi

# Download & verify patcher assets BEFORE touching any app bundle
PATCHER_MJS="$(resolve_script "patch-asar.mjs")"

if [[ "${UPDATE}" == 1 ]]; then
  # Publish the new snapshot only after the new app passes final verification.
  BACKUP_SWAP="$(mktemp -d "${BACKUP_ROOT}/.update.XXXXXX")"
  mkdir "${BACKUP_SWAP}/next"
  cp "${ASAR_PATH}" "${BACKUP_SWAP}/next/app.asar.orig"
  cp "${PLIST_PATH}" "${BACKUP_SWAP}/next/Info.plist.orig"
  printf '%s\n' "${APP_VERSION}" > "${BACKUP_SWAP}/next/version.txt"
  printf '%s\n' "${TARGET_APP}" > "${BACKUP_SWAP}/next/target-app.txt"
elif [[ ! -f "${BACKUP_DIR}/app.asar.orig" || "${SAVED_VERSION}" != "${APP_VERSION}" ]]; then
  if [[ -f "${ASAR_PATH}" ]] && ! grep -q "T3_QUOTA_UI_START" "${ASAR_PATH}" 2>/dev/null; then
    echo "==> Backing up original ${APP_BASENAME} (${APP_VERSION}) to ${BACKUP_DIR}..."
    cp -f "${ASAR_PATH}" "${BACKUP_DIR}/app.asar.orig"
    cp -f "${PLIST_PATH}" "${BACKUP_DIR}/Info.plist.orig"
    printf '%s\n' "${APP_VERSION}" > "${BACKUP_DIR}/version.txt"
    printf '%s\n' "${TARGET_APP}" > "${BACKUP_DIR}/target-app.txt"
    SAVED_VERSION="${APP_VERSION}"
  else
    echo "==> Existing Quota UI patch detected on ${APP_BASENAME} (${APP_VERSION})."
    printf '%s\n' "${TARGET_APP}" > "${BACKUP_DIR}/target-app.txt"
  fi
fi

# Patch, re-sign, and verify on an isolated writable staging copy first so the original app is never corrupted
STAGE_APP="${WORK_TMP}/stage/${APP_BASENAME}.app"
mkdir -p "${WORK_TMP}/stage"
echo "==> Creating writable staging copy of ${APP_BASENAME}.app..."
ditto "${SOURCE_APP}" "${STAGE_APP}"
chmod -R u+w "${STAGE_APP}" 2>/dev/null || true
xattr -cr "${STAGE_APP}" 2>/dev/null || true

if [[ "${UPDATE}" == 0 && -f "${BACKUP_DIR}/app.asar.orig" && -f "${BACKUP_DIR}/Info.plist.orig" && ( ! -f "${STAGE_APP}/Contents/Resources/app.asar" || "${SAVED_VERSION}" == "${APP_VERSION}" ) ]]; then
  echo "==> Restoring clean base (${APP_VERSION}) into staging copy..."
  cp -f "${BACKUP_DIR}/app.asar.orig" "${STAGE_APP}/Contents/Resources/app.asar"
  cp -f "${BACKUP_DIR}/Info.plist.orig" "${STAGE_APP}/Contents/Info.plist"
fi

PATCH_ARGS=("${PATCHER_MJS}" --app "${STAGE_APP}" --lang "${LANG_MODE}")
if [[ "${UPDATE}" == 1 ]]; then
  PATCH_ARGS+=(--require-core)
fi

# Resolve JS runtime: system node (>=18) or bundled Electron binary from the source app
if command -v node >/dev/null 2>&1; then
  echo "==> Applying Quota UI patch to staging copy using Node ($(node -v))..."
  node "${PATCH_ARGS[@]}"
else
  # Running the staging bundle can make macOS protect it from subsequent writes.
  EXEC_NAME="$(/usr/libexec/PlistBuddy -c "Print :CFBundleExecutable" "${SOURCE_APP}/Contents/Info.plist")"
  ELECTRON_BIN="${SOURCE_APP}/Contents/MacOS/${EXEC_NAME}"
  echo "==> Applying Quota UI patch to staging copy using bundled Electron runtime..."
  ELECTRON_RUN_AS_NODE=1 ELECTRON_NO_ASAR=1 "${ELECTRON_BIN}" "${PATCH_ARGS[@]}"
fi

if [[ ! -s "${STAGE_APP}/Contents/Resources/app.asar" ]]; then
  echo "Error: Patched app.asar is missing or empty in staging copy; aborting without modifying ${TARGET_APP}." >&2
  exit 1
fi

# Clear stale V8 compile cache in staging copy so patched server bundles load immediately
if [[ -d "${STAGE_APP}/Contents/Resources/server-compile-cache" ]]; then
  rm -rf "${STAGE_APP}/Contents/Resources/server-compile-cache/"* 2>/dev/null || true
fi

# Ship the same installer and patch assets for the next in-app update, independent of the checkout.
UPDATER_DIR="${STAGE_APP}/Contents/Resources/t3-glass"
INSTALLER_SH="${BASH_SOURCE[0]:-}"
if [[ ! -f "${INSTALLER_SH}" ]]; then
  INSTALLER_SH="${WORK_TMP}/install.sh"
fi
mkdir -p "${UPDATER_DIR}/scripts/stardust"
cp -f "${INSTALLER_SH}" "${UPDATER_DIR}/install.sh"
cp -f "${PATCHER_MJS}" "${UPDATER_DIR}/scripts/patch-asar.mjs"
cp -f "$(dirname "${PATCHER_MJS}")/stardust/v9-stardust.css" "${UPDATER_DIR}/scripts/stardust/"

# Re-sign and strictly verify staging copy BEFORE touching the original app
xattr -cr "${STAGE_APP}" 2>/dev/null || true
echo "==> Re-signing & verifying staging copy..."
codesign --force --deep --sign - "${STAGE_APP}"
codesign --verify --deep --strict "${STAGE_APP}"

# Atomically replace the target app only after patching and signature verification succeed
TARGET_PARENT="$(dirname "${TARGET_APP}")"
SWAP_NEW="${TARGET_PARENT}/.${APP_BASENAME}.quota-ui-new.$$.app"
SWAP_OLD="${TARGET_PARENT}/.${APP_BASENAME}.quota-ui-old.$$.app"
rm -rf "${SWAP_NEW}" "${SWAP_OLD}" 2>/dev/null || true

echo "==> Installing verified bundle to ${TARGET_APP}..."
if ! ditto "${STAGE_APP}" "${SWAP_NEW}" || [[ ! -s "${SWAP_NEW}/Contents/Resources/app.asar" ]]; then
  rm -rf "${SWAP_NEW}" 2>/dev/null || true
  SWAP_NEW=""
  echo "" >&2
  echo "Error: Patch & codesign succeeded on staging copy, but macOS blocked writing into ${TARGET_PARENT}." >&2
  echo "Your original app at ${TARGET_APP} was NOT modified." >&2
  echo "Fix: Press Cmd + Q to quit T3 Code, enable your terminal in System Settings -> Privacy & Security -> App Management (or re-run with sudo), then retry." >&2
  exit 1
fi

if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
  chown -R "${SUDO_USER}:admin" "${SWAP_NEW}" 2>/dev/null || chown -R "${SUDO_USER}" "${SWAP_NEW}" 2>/dev/null || true
  chown -R "${SUDO_USER}" "${BACKUP_DIR}" 2>/dev/null || true
fi

if ! mv "${TARGET_APP}" "${SWAP_OLD}"; then
  rm -rf "${SWAP_NEW}" 2>/dev/null || true
  SWAP_NEW=""
  echo "" >&2
  echo "Error: macOS blocked replacing ${TARGET_APP} (Operation not permitted)." >&2
  echo "Your original app at ${TARGET_APP} was NOT modified." >&2
  echo "Fix: Press Cmd + Q to quit T3 Code, enable your terminal in System Settings -> Privacy & Security -> App Management (or re-run with sudo), then retry." >&2
  exit 1
fi

if ! mv "${SWAP_NEW}" "${TARGET_APP}"; then
  echo "Error: Failed to move verified bundle into place. Restoring original app." >&2
  exit 1
fi

# Keep the previous bundle available to the EXIT trap until both checks and backup publication succeed.
codesign --verify --deep --strict "${TARGET_APP}"
if [[ "${UPDATE}" == 1 ]]; then
  if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != root ]]; then
    chown -R "${SUDO_USER}" "${BACKUP_SWAP}/next"
  fi
  mv "${BACKUP_DIR}" "${BACKUP_SWAP}/previous"
  mv "${BACKUP_SWAP}/next" "${BACKUP_DIR}"
fi
SWAP_NEW=""
rm -rf "${SWAP_OLD}" 2>/dev/null || true
SWAP_OLD=""

# Ensure Antigravity release metadata compatibility across T3 builds
fix_antigravity_install_metadata

if [[ "${AUTO_RELAUNCH}" == "1" ]]; then
  echo "==> Restarting ${APP_BASENAME}..."
  osascript -e 'on run argv' -e 'tell application (item 1 of argv) to quit' -e 'end run' -- "${APP_BASENAME}" >/dev/null 2>&1 || true
  sleep 1
  open -a "${TARGET_APP}"
fi

cat <<EOF

====================================================================
  ✅ T3 Code Glass v1.5.0 (0.1.13+ Liquid Glass & Quota UI) Installed!
====================================================================
  • Patched App : ${TARGET_APP}
  • Default UI  : ${LANG_MODE} (Switchable live via [中 / EN] in Usage)
  • Currency    : [¥ CNY / \$ USD] live toggle in Usage toolbar
  • Safe Backup : ${BACKUP_DIR}

  👉 Next Step:
     Press Cmd + Q to quit T3 Code completely, then reopen it!
     (Open "用量与配额 / Usage" to switch [¥ CNY / \$ USD] & [中 / EN])

  🔄 Rollback anytime:
     curl -fsSL ${REPO_RAW_BASE}/uninstall.sh | bash
====================================================================
EOF

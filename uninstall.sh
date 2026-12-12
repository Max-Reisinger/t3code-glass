#!/usr/bin/env bash
# ==============================================================================
# T3 Code Glass — One-Command Safe Rollback / Uninstaller
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/uninstall.sh | bash
# ==============================================================================

set -euo pipefail

REAL_HOME="${HOME}"
if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
  _SUDO_HOME="$(dscl . -read "/Users/${SUDO_USER}" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || true)"
  [[ -n "${_SUDO_HOME}" && -d "${_SUDO_HOME}" ]] && REAL_HOME="${_SUDO_HOME}"
fi
BACKUP_ROOT="${REAL_HOME}/.t3/quota-ui-backups"
TARGET_APP=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app)
      TARGET_APP="${2:-}"
      shift 2
      ;;
    --app=*)
      TARGET_APP="${1#*=}"
      shift
      ;;
    -h|--help)
      echo "Usage: bash uninstall.sh [--app \"/Applications/T3 Code.app\"]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! -d "${BACKUP_ROOT}" ]]; then
  echo "No backups found in ${BACKUP_ROOT}. Nothing to restore."
  exit 0
fi

WORK_TMP="$(mktemp -d "${TMPDIR:-/tmp}/t3code-quota-ui-uninstall.XXXXXX")"
SWAP_NEW=""
SWAP_OLD=""
ACTIVE_APP=""
cleanup() {
  if [[ -n "${SWAP_NEW}" && -e "${SWAP_NEW}" ]]; then
    rm -rf "${SWAP_NEW}" 2>/dev/null || true
  fi
  if [[ -n "${SWAP_OLD}" && -e "${SWAP_OLD}" && -n "${ACTIVE_APP}" && ! -e "${ACTIVE_APP}" ]]; then
    mv "${SWAP_OLD}" "${ACTIVE_APP}" 2>/dev/null || true
  fi
  rm -rf "${WORK_TMP}" 2>/dev/null || true
}
trap cleanup EXIT

restored_count=0

for dir in "${BACKUP_ROOT}"/*; do
  [[ -d "${dir}" ]] || continue
  app_path=""
  if [[ -f "${dir}/target-app.txt" ]]; then
    app_path="$(cat "${dir}/target-app.txt")"
  fi
  if [[ -n "${TARGET_APP}" && "${app_path}" != "${TARGET_APP}" ]]; then
    continue
  fi
  if [[ -z "${app_path}" || ! -d "${app_path}" ]]; then
    continue
  fi
  if [[ "${app_path}" != /* || "${app_path}" != *.app || "${app_path}" == *".."* || ! -f "${app_path}/Contents/Info.plist" || ! -d "${app_path}/Contents/Resources" ]]; then
    echo "==> Skipping invalid bundle path recorded in ${dir}/target-app.txt: ${app_path}" >&2
    continue
  fi
  if [[ ! -f "${dir}/app.asar.orig" || ! -f "${dir}/Info.plist.orig" ]]; then
    echo "==> Skipping ${app_path}: no original backup snapshot recorded (app was already customized before backup)."
    continue
  fi

  echo "==> Staging restored bundle for ${app_path}..."
  app_basename="$(basename "${app_path}" .app)"
  stage_app="${WORK_TMP}/${app_basename}.app"
  rm -rf "${stage_app}" 2>/dev/null || true
  ditto "${app_path}" "${stage_app}"
  chmod -R u+w "${stage_app}" 2>/dev/null || true
  xattr -cr "${stage_app}" 2>/dev/null || true
  cp -f "${dir}/app.asar.orig" "${stage_app}/Contents/Resources/app.asar"
  cp -f "${dir}/Info.plist.orig" "${stage_app}/Contents/Info.plist"
  if [[ -d "${stage_app}/Contents/Resources/server-compile-cache" ]]; then
    rm -rf "${stage_app}/Contents/Resources/server-compile-cache/"* 2>/dev/null || true
  fi
  rm -rf "${stage_app}/Contents/Resources/t3-glass"
  codesign --force --deep --sign - "${stage_app}"
  codesign --verify --deep --strict "${stage_app}"

  parent_dir="$(dirname "${app_path}")"
  ACTIVE_APP="${app_path}"
  SWAP_NEW="${parent_dir}/.${app_basename}.quota-ui-restore.$$.app"
  SWAP_OLD="${parent_dir}/.${app_basename}.quota-ui-old.$$.app"
  rm -rf "${SWAP_NEW}" "${SWAP_OLD}" 2>/dev/null || true

  if ! ditto "${stage_app}" "${SWAP_NEW}" || [[ ! -s "${SWAP_NEW}/Contents/Resources/app.asar" ]]; then
    rm -rf "${SWAP_NEW}" 2>/dev/null || true
    SWAP_NEW=""
    echo "Error: macOS blocked writing restored bundle into ${parent_dir}. Quit T3 Code (Cmd + Q) and grant App Management permission to Terminal (or re-run with sudo)." >&2
    exit 1
  fi
  if ! mv "${app_path}" "${SWAP_OLD}"; then
    rm -rf "${SWAP_NEW}" 2>/dev/null || true
    SWAP_NEW=""
    echo "Error: macOS blocked replacing ${app_path}. Quit T3 Code (Cmd + Q) and grant App Management permission to Terminal (or re-run with sudo)." >&2
    exit 1
  fi
  if ! mv "${SWAP_NEW}" "${app_path}"; then
    mv "${SWAP_OLD}" "${app_path}" 2>/dev/null || true
    rm -rf "${SWAP_NEW}" 2>/dev/null || true
    SWAP_NEW=""
    SWAP_OLD=""
    echo "Error: Failed to finalize restore swap; previous app bundle kept intact." >&2
    exit 1
  fi
  SWAP_NEW=""
  rm -rf "${SWAP_OLD}" 2>/dev/null || true
  SWAP_OLD=""
  ACTIVE_APP=""
  codesign --verify --deep --strict "${app_path}"
  rm -rf "${dir}"
  restored_count=$((restored_count + 1))
  echo "==> Successfully restored: ${app_path}"
done

if [[ "${restored_count}" -eq 0 ]]; then
  echo "No matching backup snapshot found to restore."
else
  echo ""
  echo "✅ Rollback complete! Press Cmd + Q and reopen T3 Code to load the original UI."
fi

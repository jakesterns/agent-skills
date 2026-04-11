#!/usr/bin/env bash
#
# config.sh — Shared constants and configuration loader
#
# Sources marketplace.json and exposes configuration as shell variables.
# All other lib/ modules source this file.

set -euo pipefail

# Resolve paths
SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$SCRIPTS_DIR/.." && pwd)"
MANIFEST="$REPO_ROOT/skills.json"
MARKETPLACE_CONFIG="$REPO_ROOT/marketplace.json"
STAGING_DIR="${TMPDIR:-/tmp}/agent-skills-staging"
SCAN_RULES_DIR="$SCRIPTS_DIR/scan-rules"
TEMPLATES_DIR="$SCRIPTS_DIR/templates"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

# Output helpers
info()    { echo -e "${GREEN}[OK]${NC}      $1"; }
warn()    { echo -e "${YELLOW}[WARN]${NC}    $1"; }
error()   { echo -e "${RED}[ERROR]${NC}   $1"; }
step()    { echo -e "${BLUE}[STEP]${NC}    $1"; }
header()  { echo -e "\n${BOLD}${CYAN}$1${NC}\n"; }

# Check required dependencies
check_deps() {
  local missing=()
  for cmd in jq curl git grep; do
    if ! command -v "$cmd" &> /dev/null; then
      missing+=("$cmd")
    fi
  done
  if [[ ${#missing[@]} -gt 0 ]]; then
    error "Missing required dependencies: ${missing[*]}"
    echo "  Install them before using the skill installer."
    exit 1
  fi
}

# Load marketplace configuration
load_marketplace_config() {
  if [[ ! -f "$MARKETPLACE_CONFIG" ]]; then
    error "marketplace.json not found at $MARKETPLACE_CONFIG"
    exit 1
  fi

  # SkillsMP API config
  SKILLSMP_API_BASE=$(jq -r '.marketplaces.skillsmp.api_base' "$MARKETPLACE_CONFIG")
  SKILLSMP_SEARCH_ENDPOINT=$(jq -r '.marketplaces.skillsmp.search_endpoint' "$MARKETPLACE_CONFIG")
  SKILLSMP_AI_SEARCH_ENDPOINT=$(jq -r '.marketplaces.skillsmp.ai_search_endpoint' "$MARKETPLACE_CONFIG")
  SKILLSMP_AUTH_ENV_VAR=$(jq -r '.marketplaces.skillsmp.auth_env_var' "$MARKETPLACE_CONFIG")

  # Resolve API key from environment
  SKILLSMP_API_KEY="${!SKILLSMP_AUTH_ENV_VAR:-}"

  # Provider list
  PROVIDERS=$(jq -r '.providers[]' "$MARKETPLACE_CONFIG")

  # Scan config
  SCAN_MIN_STARS=$(jq -r '.scan.min_github_stars' "$MARKETPLACE_CONFIG")
  SCAN_BLOCK_SHELL=$(jq -r '.scan.block_shell_execution' "$MARKETPLACE_CONFIG")
  SCAN_BLOCK_NETWORK=$(jq -r '.scan.block_network_calls' "$MARKETPLACE_CONFIG")
  SCAN_REQUIRE_SCRIPT_REVIEW=$(jq -r '.scan.require_review_for_scripts' "$MARKETPLACE_CONFIG")

  # Install defaults
  INSTALL_DEFAULT_VERSION=$(jq -r '.install.default_version' "$MARKETPLACE_CONFIG")
  INSTALL_DEFAULT_AUTHOR=$(jq -r '.install.default_author' "$MARKETPLACE_CONFIG")
}

# Ensure staging directory exists and is clean
prepare_staging() {
  rm -rf "$STAGING_DIR"
  mkdir -p "$STAGING_DIR"
}

# Clean up staging directory
cleanup_staging() {
  rm -rf "$STAGING_DIR"
}

# Convert kebab-case to Title Case
kebab_to_title() {
  echo "$1" | sed 's/-/ /g' | sed 's/\b\(.\)/\u\1/g'
}

# Get current date in ISO format
today_iso() {
  date +%Y-%m-%d
}

# Validate that a string is valid kebab-case
is_valid_kebab() {
  local name="$1"
  if [[ "$name" =~ ^[a-z][a-z0-9]*(-[a-z0-9]+)*$ ]] && [[ ${#name} -le 64 ]]; then
    return 0
  fi
  return 1
}

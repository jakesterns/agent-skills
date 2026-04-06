#!/usr/bin/env bash
#
# validate-manifest.sh
#
# Validates that skills.json is consistent with the filesystem:
# - Every skill.md on disk has an entry in skills.json
# - Every entry in skills.json has a corresponding skill.md on disk
# - Provider adaptations listed in skills.json exist on disk
#
# Usage: ./scripts/validate-manifest.sh
# Exit code: 0 if valid, 1 if errors found

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$REPO_ROOT/skills.json"
ERRORS=0

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

info()  { echo -e "${GREEN}[OK]${NC}    $1"; }
warn()  { echo -e "${YELLOW}[WARN]${NC}  $1"; }
error() { echo -e "${RED}[ERROR]${NC} $1"; ERRORS=$((ERRORS + 1)); }

echo "Validating agent-skills manifest..."
echo ""

# Check manifest exists
if [[ ! -f "$MANIFEST" ]]; then
  error "skills.json not found at $MANIFEST"
  exit 1
fi
info "skills.json exists"

# Check jq is available
if ! command -v jq &> /dev/null; then
  error "jq is required but not installed. Install it: https://jqlang.github.io/jq/download/"
  exit 1
fi

# Validate JSON syntax
if ! jq empty "$MANIFEST" 2>/dev/null; then
  error "skills.json contains invalid JSON"
  exit 1
fi
info "skills.json is valid JSON"

# Get all skill paths from manifest
MANIFEST_PATHS=$(jq -r '.skills[].path' "$MANIFEST" 2>/dev/null || echo "")

# Get all skill.md files on disk
DISK_PATHS=$(find "$REPO_ROOT/skills" -name "skill.md" -type f 2>/dev/null | while read -r f; do
  echo "${f#$REPO_ROOT/}"
done | sort)

# Check: every manifest entry has a file on disk
if [[ -n "$MANIFEST_PATHS" ]]; then
  while IFS= read -r path; do
    if [[ -f "$REPO_ROOT/$path" ]]; then
      info "Manifest entry found on disk: $path"
    else
      error "Manifest entry missing from disk: $path"
    fi
  done <<< "$MANIFEST_PATHS"
fi

# Check: every skill.md on disk has a manifest entry
if [[ -n "$DISK_PATHS" ]]; then
  while IFS= read -r path; do
    if echo "$MANIFEST_PATHS" | grep -qF "$path"; then
      info "Disk skill found in manifest: $path"
    else
      error "Disk skill missing from manifest: $path"
    fi
  done <<< "$DISK_PATHS"
fi

# Check: provider adaptations listed in manifest exist on disk
if [[ -n "$MANIFEST_PATHS" ]]; then
  jq -r '.skills[] | .path as $p | .provider_adaptations[]? as $a | "\($p | split("/") | .[:-1] | join("/"))/providers/\($a).md"' "$MANIFEST" 2>/dev/null | while IFS= read -r adaptation_path; do
    if [[ -f "$REPO_ROOT/$adaptation_path" ]]; then
      info "Provider adaptation found: $adaptation_path"
    else
      error "Provider adaptation missing: $adaptation_path"
    fi
  done
fi

# Check: frontmatter name matches directory name for each skill
if [[ -n "$MANIFEST_PATHS" ]]; then
  while IFS= read -r path; do
    if [[ -f "$REPO_ROOT/$path" ]]; then
      dir_name=$(basename "$(dirname "$REPO_ROOT/$path")")
      fm_name=$(sed -n '/^---$/,/^---$/{ /^name:/{ s/^name:[[:space:]]*//p; q; } }' "$REPO_ROOT/$path" 2>/dev/null || echo "")
      if [[ -n "$fm_name" && "$fm_name" != "$dir_name" ]]; then
        error "Frontmatter name '$fm_name' does not match directory name '$dir_name' in $path"
      elif [[ -n "$fm_name" ]]; then
        info "Frontmatter name matches directory: $dir_name"
      fi
    fi
  done <<< "$MANIFEST_PATHS"
fi

echo ""
if [[ $ERRORS -gt 0 ]]; then
  echo -e "${RED}Validation failed with $ERRORS error(s).${NC}"
  exit 1
else
  echo -e "${GREEN}Validation passed. Manifest is consistent with filesystem.${NC}"
  exit 0
fi

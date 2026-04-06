#!/usr/bin/env bash
#
# sync-plugins.sh — Auto-generate Claude Code plugin wrappers from skills.json
#
# Reads the skills manifest and generates the plugins/ directory structure
# so this repo can serve as a Claude Code plugin marketplace. Each skill
# gets a plugin wrapper with .claude-plugin/plugin.json and a SKILL.md
# in the Claude Code native format.
#
# Also regenerates .claude-plugin/marketplace.json with all current skills.
#
# Usage: ./scripts/sync-plugins.sh
# Prerequisites: jq

set -euo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPTS_DIR/.." && pwd)"
MANIFEST="$REPO_ROOT/skills.json"
PLUGINS_DIR="$REPO_ROOT/plugins"
MARKETPLACE_FILE="$REPO_ROOT/.claude-plugin/marketplace.json"

# Colors
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

info()   { echo -e "${GREEN}[OK]${NC}    $1"; }
warn()   { echo -e "${YELLOW}[WARN]${NC}  $1"; }
step()   { echo -e "${BLUE}[STEP]${NC}  $1"; }
header() { echo -e "\n${BOLD}${CYAN}$1${NC}\n"; }

# Check prerequisites
if [[ ! -f "$MANIFEST" ]]; then
  echo "Error: skills.json not found"
  exit 1
fi
if ! command -v jq &> /dev/null; then
  echo "Error: jq is required"
  exit 1
fi

header "Syncing Plugin Marketplace"

# Read all skills from manifest
SKILLS=$(jq -c '.skills[]' "$MANIFEST")
SKILL_COUNT=$(jq '.skills | length' "$MANIFEST")

if [[ "$SKILL_COUNT" == "0" ]]; then
  warn "No skills in manifest — nothing to sync"
  exit 0
fi

step "Found $SKILL_COUNT skill(s) in manifest"

# Build plugins for each skill
PLUGIN_ENTRIES="[]"

while IFS= read -r skill_json; do
  local_name=$(echo "$skill_json" | jq -r '.name')
  local_display=$(echo "$skill_json" | jq -r '.display_name')
  local_desc=$(echo "$skill_json" | jq -r '.description')
  local_version=$(echo "$skill_json" | jq -r '.version')
  local_path=$(echo "$skill_json" | jq -r '.path')
  local_tags=$(echo "$skill_json" | jq -c '.tags')
  local_category=$(echo "$skill_json" | jq -r '.category')

  step "Generating plugin: $local_name"

  # Create plugin directory structure
  local plugin_dir="$PLUGINS_DIR/$local_name"
  local plugin_meta_dir="$plugin_dir/.claude-plugin"
  local plugin_skills_dir="$plugin_dir/skills/$local_name"

  mkdir -p "$plugin_meta_dir" "$plugin_skills_dir"

  # Generate plugin.json
  jq -n \
    --arg name "$local_name" \
    --arg version "$local_version" \
    --arg description "$local_desc" \
    --argjson keywords "$local_tags" \
    '{
      name: $name,
      version: $version,
      description: $description,
      author: { name: "agent-skills contributors" },
      repository: "https://github.com/jakesterns/agent-skills",
      license: "MIT",
      keywords: $keywords
    }' > "$plugin_meta_dir/plugin.json"

  # Generate SKILL.md from the skill.md source
  local source_file="$REPO_ROOT/$local_path"
  if [[ -f "$source_file" ]]; then
    # Extract the body (everything after the second ---)
    local body
    body=$(awk '/^---$/{n++; next} n>=2' "$source_file")

    # Write SKILL.md with Claude Code native frontmatter
    cat > "$plugin_skills_dir/SKILL.md" << SKILLEOF
---
name: $local_name
description: $local_desc
---
$body
SKILLEOF

    info "Generated plugins/$local_name/skills/$local_name/SKILL.md"
  else
    warn "Source skill not found: $local_path (skipped SKILL.md generation)"
  fi

  # Build marketplace plugin entry
  local entry
  entry=$(jq -n \
    --arg name "$local_name" \
    --arg source "./plugins/$local_name" \
    --arg description "$local_desc" \
    --arg version "$local_version" \
    --argjson keywords "$local_tags" \
    --arg category "$local_category" \
    '{
      name: $name,
      source: $source,
      description: $description,
      version: $version,
      author: { name: "agent-skills contributors" },
      repository: "https://github.com/jakesterns/agent-skills",
      license: "MIT",
      keywords: $keywords,
      category: $category
    }')

  PLUGIN_ENTRIES=$(echo "$PLUGIN_ENTRIES" | jq --argjson e "$entry" '. += [$e]')

done <<< "$SKILLS"

# Regenerate marketplace.json
step "Regenerating .claude-plugin/marketplace.json"

mkdir -p "$REPO_ROOT/.claude-plugin"

jq -n \
  --argjson plugins "$PLUGIN_ENTRIES" \
  '{
    name: "agent-skills-hub",
    owner: {
      name: "Jake Sterns",
      email: "jake@jakesterns.com"
    },
    metadata: {
      description: "Universal agent skills for Claude Code, Codex, Copilot, and more. Security-scanned, multi-vendor, version-pinned.",
      version: "0.1.0",
      pluginRoot: "./plugins"
    },
    plugins: $plugins
  }' > "$MARKETPLACE_FILE"

info "Updated marketplace.json with $SKILL_COUNT plugin(s)"

# Summary
echo ""
header "Sync Complete"
echo "  Plugins directory: plugins/"
echo "  Marketplace file:  .claude-plugin/marketplace.json"
echo ""
echo "  Claude Code users can now:"
echo "    /plugin marketplace add jakesterns/agent-skills"
echo "    /plugin install $local_name@agent-skills-hub"
echo ""
echo -e "  ${GREEN}${BOLD}$SKILL_COUNT plugin(s) synced.${NC}"
echo ""

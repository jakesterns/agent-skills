#!/usr/bin/env bash
#
# install-skill.sh — Agent Skills Marketplace CLI
#
# Automates the full lifecycle of discovering, scanning, installing, and
# linking marketplace skills into this repo.
#
# Usage:
#   ./scripts/install-skill.sh <command> [options]
#
# Commands:
#   search <query>                Search SkillsMP by keyword
#   search --ai <query>          Search SkillsMP with AI semantic search
#   scan <github-url>            Security scan a skill without installing
#   install <id> [options]       Install a skill from marketplace or GitHub
#   update <name>                Update an installed marketplace skill
#   update --all                 Update all installed marketplace skills
#   uninstall <name>             Remove an installed skill
#   list                         List all installed skills
#   list --marketplace           List only marketplace-installed skills
#   help                         Show this help message
#
# Install options:
#   --category=<name>            Target category (required for install)
#   --providers=<a,b,c>          Comma-separated provider list (default: all)
#   --ref=<tag-or-sha>           Git ref to pin (default: latest tag or HEAD)
#   --github <url>               Install from a direct GitHub URL
#   --plugin <name@marketplace>  Install from a Claude Code plugin command
#   --force                      Override WARN scan results
#   --skip-link                  Skip provider stub generation
#   --create-category            Allow creating a new category
#
# Environment:
#   SKILLSMP_API_KEY             API key for SkillsMP (required for search)

set -euo pipefail

# Source all library modules
SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPTS_DIR/lib/config.sh"
source "$SCRIPTS_DIR/lib/search.sh"
source "$SCRIPTS_DIR/lib/fetch.sh"
source "$SCRIPTS_DIR/lib/scan.sh"
source "$SCRIPTS_DIR/lib/transform.sh"
source "$SCRIPTS_DIR/lib/install.sh"
source "$SCRIPTS_DIR/lib/link-providers.sh"

# ============================================================
# CLI Command Handlers
# ============================================================

cmd_search() {
  local ai_mode=false
  local query=""

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --ai) ai_mode=true; shift ;;
      *)    query="$query $1"; shift ;;
    esac
  done

  query=$(echo "$query" | xargs)

  if [[ -z "$query" ]]; then
    error "Usage: $0 search [--ai] <query>"
    exit 1
  fi

  load_marketplace_config
  prepare_staging

  if $ai_mode; then
    search_skills_ai "$query"
  else
    search_skills "$query"
  fi
}

cmd_scan() {
  local target="$1"
  local force="${2:-false}"

  load_marketplace_config
  check_deps

  if [[ "$target" =~ github\.com ]]; then
    # Scan from GitHub URL
    eval "$(parse_github_url "$target")"
    fetch_skill_from_github "$repo" "$path" "$ref" > /dev/null
    scan_skill "$STAGING_DIR/skill" "$force"
    local scan_rc=$?
    scan_provenance "$repo"
    local prov_rc=$?
    cleanup_staging
    if [[ $scan_rc -ne 0 || $prov_rc -eq 1 ]]; then
      exit 1
    fi
  else
    # Scan from search result cache
    prepare_staging
    local result
    result=$(get_search_result "$target") || exit 1
    local repo_url
    repo_url=$(echo "$result" | jq -r '.repo // .repository // ""')
    local skill_path
    skill_path=$(echo "$result" | jq -r '.path // .skill_path // "."')
    fetch_skill_from_github "$repo_url" "$skill_path" "HEAD" > /dev/null
    scan_skill "$STAGING_DIR/skill" "$force"
    local scan_rc=$?
    scan_provenance "$repo_url"
    cleanup_staging
    if [[ $scan_rc -ne 0 ]]; then
      exit 1
    fi
  fi
}

cmd_install() {
  local target=""
  local category=""
  local providers=""
  local ref=""
  local github_url=""
  local plugin_id=""
  local force="false"
  local skip_link=false
  local create_category=false

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --category=*)       category="${1#*=}"; shift ;;
      --providers=*)      providers="${1#*=}"; shift ;;
      --ref=*)            ref="${1#*=}"; shift ;;
      --github)           github_url="$2"; shift 2 ;;
      --plugin)           plugin_id="$2"; shift 2 ;;
      --force)            force="--force"; shift ;;
      --skip-link)        skip_link=true; shift ;;
      --create-category)  create_category=true; shift ;;
      *)                  target="$1"; shift ;;
    esac
  done

  # Auto-detect plugin format: "name@marketplace" or pasted "claude plugin install ..."
  if [[ -z "$plugin_id" && -n "$target" ]]; then
    if [[ "$target" =~ ^claude\ +plugin ]] || [[ "$target" =~ @[a-z0-9-]+$ ]]; then
      plugin_id="$target"
      target=""
    fi
  fi

  if [[ -z "$target" && -z "$github_url" && -z "$plugin_id" ]]; then
    error "Usage: $0 install <skill-id-or-name> [options]"
    error "       $0 install --github <url> --category=<cat>"
    error "       $0 install --plugin <name@marketplace> --category=<cat>"
    error "       $0 install --plugin 'claude plugin install name@marketplace' --category=<cat>"
    exit 1
  fi

  if [[ -z "$category" ]]; then
    error "The --category flag is required for installation."
    echo ""
    echo "  Available categories:"
    jq -r '.categories[] | "    \(.name) — \(.description)"' "$MANIFEST"
    echo ""
    echo "  Use --create-category to create a new one."
    exit 1
  fi

  load_marketplace_config
  check_deps

  # Resolve source
  local repo_url="" skill_path="" source_ref="" marketplace="" is_plugin=false

  if [[ -n "$plugin_id" ]]; then
    # === Plugin format: name@marketplace or "claude plugin install ..." ===
    is_plugin=true
    eval "$(parse_plugin_id "$plugin_id")" || exit 1
    marketplace="${plugin_marketplace:-skillsmp}"

    step "Resolving plugin: $plugin_name"

    eval "$(resolve_plugin_source "$plugin_name" "$plugin_marketplace")" || exit 1

    if [[ "$local" == "true" ]]; then
      # Plugin exists in our local marketplace — just register it
      info "Plugin '$plugin_name' is already in this repository"
      info "Linking to existing skill at: $plugin_path"

      # Check if skill is already registered
      local existing
      existing=$(jq -r --arg n "$plugin_name" '.skills[] | select(.name == $n) | .name' "$MANIFEST" 2>/dev/null || echo "")
      if [[ -n "$existing" ]]; then
        info "Skill '$plugin_name' is already registered in skills.json"
        return 0
      fi

      # Find the actual skill.md in the plugin path
      local plugin_full_path="$REPO_ROOT/$plugin_path"
      if [[ -d "$plugin_full_path/skills" ]]; then
        local skill_md
        skill_md=$(find "$plugin_full_path/skills" -name "SKILL.md" -type f | head -1)
        if [[ -n "$skill_md" ]]; then
          prepare_staging
          local skill_parent
          skill_parent=$(dirname "$skill_md")
          mkdir -p "$STAGING_DIR/skill"
          cp -r "$skill_parent/." "$STAGING_DIR/skill/"
          scan_skill "$STAGING_DIR/skill" "$force" || { cleanup_staging; exit 1; }
          transform_skill "$STAGING_DIR/skill" "$category" "$providers" || { cleanup_staging; exit 1; }
          install_skill "$STAGING_DIR/skill" "$category" "" "" "" "" || { cleanup_staging; exit 1; }
          if ! $skip_link; then
            link_providers "$plugin_name" "$category" "$providers"
          fi
          cleanup_staging
        fi
      fi
      echo ""
      echo -e "${GREEN}${BOLD}Installation complete!${NC}"
      echo ""
      return 0
    fi

    # External plugin — resolve to repo
    repo_url="$repo_url"
    skill_path="${skill_path:-.}"
    source_ref="${ref:-${match_ref:-HEAD}}"

  elif [[ -n "$github_url" ]]; then
    # Direct GitHub URL
    eval "$(parse_github_url "$github_url")"
    repo_url="$repo"
    skill_path="$path"
    source_ref="${ref:-HEAD}"
    marketplace=""
  elif [[ "$target" =~ github\.com ]]; then
    # Target is a GitHub URL
    eval "$(parse_github_url "$target")"
    repo_url="$repo"
    skill_path="$path"
    source_ref="${ref:-HEAD}"
    marketplace=""
  else
    # Target is a search result number or skill name
    prepare_staging
    local result
    result=$(get_search_result "$target") || exit 1
    repo_url=$(echo "$result" | jq -r '.repo // .repository // ""')
    skill_path=$(echo "$result" | jq -r '.path // .skill_path // "."')
    source_ref="${ref:-$(echo "$result" | jq -r '.ref // .version // "HEAD"')}"
    marketplace="skillsmp"
  fi

  if [[ -z "$repo_url" ]]; then
    error "Could not determine source repository"
    exit 1
  fi

  # Override ref if specified
  [[ -n "$ref" ]] && source_ref="$ref"

  # Validate category exists (or --create-category is set)
  local category_exists
  category_exists=$(jq -r --arg c "$category" '.categories[] | select(.name == $c) | .name' "$MANIFEST" 2>/dev/null || echo "")
  if [[ -z "$category_exists" && "$create_category" != true ]]; then
    error "Category '$category' does not exist. Use --create-category to create it."
    exit 1
  fi

  # === STAGE 1: Fetch ===
  prepare_staging
  fetch_skill_from_github "$repo_url" "$skill_path" "$source_ref" > /dev/null || exit 1

  # If plugin format, extract skill from plugin structure
  if $is_plugin; then
    fetch_skill_from_plugin "$STAGING_DIR/skill" > /dev/null || exit 1
  fi

  # === STAGE 2: Security Scan ===
  scan_skill "$STAGING_DIR/skill" "$force"
  local scan_rc=$?
  if [[ $scan_rc -eq 1 ]]; then
    error "Installation blocked by security scan"
    cleanup_staging
    exit 1
  elif [[ $scan_rc -eq 2 ]]; then
    cleanup_staging
    exit 1
  fi

  # === STAGE 3: Provenance Check ===
  scan_provenance "$repo_url"
  local prov_rc=$?
  if [[ $prov_rc -eq 1 ]]; then
    error "Installation blocked by provenance check"
    cleanup_staging
    exit 1
  fi

  # === STAGE 4: Transform ===
  transform_skill "$STAGING_DIR/skill" "$category" "$providers" || {
    cleanup_staging
    exit 1
  }

  # === STAGE 5: Install ===
  install_skill "$STAGING_DIR/skill" "$category" "$repo_url" "$source_ref" "$skill_path" "$marketplace" || {
    cleanup_staging
    exit 1
  }

  # === STAGE 6: Link Providers ===
  if ! $skip_link; then
    local skill_name
    skill_name=$(sed -n '/^---$/,/^---$/{ /^name:/{ s/^name:\s*//p; q; } }' "$STAGING_DIR/skill/skill.md")
    link_providers "$skill_name" "$category" "$providers"
  fi

  # Cleanup
  cleanup_staging

  # Final validation
  header "Validation"
  step "Running manifest validation..."
  if bash "$SCRIPTS_DIR/validate-manifest.sh" 2>/dev/null; then
    info "All validations passed"
  else
    warn "Validation had issues — run scripts/validate-manifest.sh for details"
  fi

  echo ""
  echo -e "${GREEN}${BOLD}Installation complete!${NC}"
  echo ""
}

cmd_update() {
  local target="$1"

  load_marketplace_config
  check_deps

  if [[ "$target" == "--all" ]]; then
    header "Updating All Marketplace Skills"
    local names
    names=$(jq -r '.skills[] | select(.source != null) | .name' "$MANIFEST")
    if [[ -z "$names" ]]; then
      info "No marketplace skills installed"
      return 0
    fi
    while IFS= read -r name; do
      _update_single "$name"
    done <<< "$names"
  else
    _update_single "$target"
  fi
}

_update_single() {
  local name="$1"

  header "Updating: $name"

  # Get source info from manifest
  local source_info
  source_info=$(jq --arg n "$name" '.skills[] | select(.name == $n) | .source // empty' "$MANIFEST")

  if [[ -z "$source_info" ]]; then
    error "Skill '$name' has no source info — not a marketplace skill"
    return 1
  fi

  local repo category
  repo=$(echo "$source_info" | jq -r '.repo')
  category=$(jq -r --arg n "$name" '.skills[] | select(.name == $n) | .category' "$MANIFEST")
  local original_path
  original_path=$(echo "$source_info" | jq -r '.original_path')

  step "Source: $repo"
  step "Path: $original_path"

  # Uninstall the old version
  uninstall_skill "$name" || return 1

  # Re-install from source (fetches latest)
  prepare_staging
  fetch_skill_from_github "$repo" "$original_path" "HEAD" > /dev/null || return 1
  scan_skill "$STAGING_DIR/skill" || return 1
  transform_skill "$STAGING_DIR/skill" "$category" "" || return 1
  install_skill "$STAGING_DIR/skill" "$category" "$repo" "HEAD" "$original_path" "skillsmp" || return 1

  local new_name
  new_name=$(sed -n '/^---$/,/^---$/{ /^name:/{ s/^name:\s*//p; q; } }' "$STAGING_DIR/skill/skill.md")
  link_providers "$new_name" "$category" ""

  cleanup_staging
  info "Updated: $name"
}

cmd_uninstall() {
  local name="$1"

  load_marketplace_config
  check_deps

  uninstall_skill "$name" || exit 1

  # Regenerate indexes
  if [[ -x "$SCRIPTS_DIR/generate-index.sh" ]]; then
    bash "$SCRIPTS_DIR/generate-index.sh" 2>/dev/null || true
  fi
}

cmd_list() {
  local marketplace_only=false

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --marketplace) marketplace_only=true; shift ;;
      *) shift ;;
    esac
  done

  load_marketplace_config

  if $marketplace_only; then
    list_marketplace_skills
  else
    header "All Installed Skills"
    local count
    count=$(jq '.skills | length' "$MANIFEST")
    printf "  %-20s %-15s %-10s %-8s %s\n" "NAME" "CATEGORY" "VERSION" "SOURCE" "DESCRIPTION"
    printf "  %-20s %-15s %-10s %-8s %s\n" "----" "--------" "-------" "------" "-----------"
    jq -r '.skills[] | "\(.name)|\(.category)|\(.version)|\(if .source then "market" else "local" end)|\(.description)"' "$MANIFEST" | \
    while IFS='|' read -r name category version source desc; do
      local short_desc="${desc:0:40}"
      printf "  %-20s %-15s %-10s %-8s %s\n" "$name" "$category" "$version" "$source" "$short_desc"
    done
    echo ""
    info "Total: $count skill(s)"
  fi
}

cmd_help() {
  cat << 'HELP'
Agent Skills Marketplace CLI
=============================

USAGE:
  ./scripts/install-skill.sh <command> [options]

COMMANDS:
  search <query>              Search SkillsMP by keyword
  search --ai <query>         Search with AI semantic matching
  scan <github-url>           Security scan without installing
  install <id> [options]      Install a skill
  update <name>               Update a marketplace skill to latest
  update --all                Update all marketplace skills
  uninstall <name>            Remove an installed skill
  list                        List all installed skills
  list --marketplace          List marketplace-installed skills only
  help                        Show this help message

INSTALL OPTIONS:
  --category=<name>           Target category (required)
  --providers=<a,b,c>         Provider list (default: all configured)
  --ref=<tag-or-sha>          Git ref to pin (default: HEAD)
  --github <url>              Install from direct GitHub URL
  --plugin <name@market>      Install from Claude Code plugin command
  --force                     Override WARN scan results
  --skip-link                 Skip provider stub generation
  --create-category           Allow creating a new category

EXAMPLES:
  # Search for Docker skills
  ./scripts/install-skill.sh search "docker optimization"

  # AI-powered search
  ./scripts/install-skill.sh search --ai "skill for optimizing Docker builds"

  # Install from search results (by number)
  ./scripts/install-skill.sh install 3 --category=devops

  # Install from GitHub URL
  ./scripts/install-skill.sh install \
    --github https://github.com/user/repo/tree/main/skills/my-skill \
    --category=devops --ref=v1.0.0

  # Install from a SkillsMP plugin command (paste from website)
  ./scripts/install-skill.sh install \
    --plugin "my-skill@some-marketplace" --category=devops

  # Paste the full Claude Code command directly
  ./scripts/install-skill.sh install \
    --plugin "claude plugin install my-skill@some-marketplace" \
    --category=devops

  # Auto-detect plugin format (name@marketplace)
  ./scripts/install-skill.sh install my-skill@some-marketplace --category=devops

  # Scan before installing
  ./scripts/install-skill.sh scan https://github.com/user/repo/tree/main/skills/my-skill

  # Update a specific skill
  ./scripts/install-skill.sh update docker-optimize

  # List marketplace skills
  ./scripts/install-skill.sh list --marketplace

  # Remove a skill
  ./scripts/install-skill.sh uninstall docker-optimize

ENVIRONMENT:
  SKILLSMP_API_KEY            Required for search commands
                              Get a key at: https://skillsmp.com/docs/api

DEPENDENCIES:
  bash (4.0+), jq, curl, git, grep
HELP
}

# ============================================================
# Main Entry Point
# ============================================================

main() {
  local command="${1:-help}"
  shift || true

  case "$command" in
    search)     cmd_search "$@" ;;
    scan)       cmd_scan "$@" ;;
    install)    cmd_install "$@" ;;
    update)     cmd_update "$@" ;;
    uninstall)  cmd_uninstall "$@" ;;
    list)       cmd_list "$@" ;;
    help|--help|-h) cmd_help ;;
    *)
      error "Unknown command: $command"
      echo "  Run '$0 help' for usage."
      exit 1
      ;;
  esac
}

main "$@"

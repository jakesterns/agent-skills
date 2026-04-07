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
source "$SCRIPTS_DIR/lib/categorize.sh"
source "$SCRIPTS_DIR/lib/references.sh"
source "$SCRIPTS_DIR/lib/skillfile.sh"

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
  local no_skillfile=false
  local explicit_subcategory=""
  local no_auto_subcategory=false
  local explain_category=false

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
      --no-skillfile)     no_skillfile=true; shift ;;
      --subcategory=*)    explicit_subcategory="${1#*=}"; shift ;;
      --no-auto-subcategory) no_auto_subcategory=true; shift ;;
      --explain-category) explain_category=true; shift ;;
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

  # === STAGE 4b: Auto-Categorize (if not explicitly set) ===
  local subcategory=""
  if [[ -n "$explicit_subcategory" ]]; then
    subcategory="$explicit_subcategory"
    info "Using explicit subcategory: $subcategory"
  elif ! $no_auto_subcategory; then
    if $explain_category; then
      explain_categorization "$STAGING_DIR/skill" "$category"
    fi
    subcategory=$(categorize_skill "$STAGING_DIR/skill" "$category")
    if [[ -n "$subcategory" ]]; then
      info "Auto-categorized as: $category/$subcategory"
    else
      info "No subcategory match — installing flat in $category/"
    fi
  fi

  # === STAGE 5: Install ===
  install_skill "$STAGING_DIR/skill" "$category" "$repo_url" "$source_ref" "$skill_path" "$marketplace" "$subcategory" || {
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

  # Record to Skillfile (unless --no-skillfile or this is a local plugin)
  if ! $no_skillfile && [[ -n "$repo_url" ]]; then
    local skillfile_source=""
    local skillfile_flags="--category=$category"
    [[ -n "$providers" ]] && skillfile_flags+=" --providers=$providers"
    [[ -n "$source_ref" && "$source_ref" != "HEAD" ]] && skillfile_flags+=" --ref=$source_ref"
    [[ -n "$explicit_subcategory" ]] && skillfile_flags+=" --subcategory=$explicit_subcategory"
    $no_auto_subcategory && skillfile_flags+=" --no-auto-subcategory"
    $create_category && skillfile_flags+=" --create-category"

    if [[ -n "$plugin_id" ]]; then
      skillfile_source="$plugin_id"
    elif [[ -n "$github_url" ]]; then
      skillfile_source="$github_url"
    elif [[ "$target" =~ github\.com ]]; then
      skillfile_source="$target"
    elif [[ -n "$target" ]]; then
      # Search result — record the resolved name@marketplace
      local installed_name
      installed_name=$(jq -r '.skills[-1].name' "$MANIFEST" 2>/dev/null || echo "")
      if [[ -n "$installed_name" ]]; then
        skillfile_source="${installed_name}@${marketplace:-skillsmp}"
      fi
    fi

    if [[ -n "$skillfile_source" ]]; then
      add_to_skillfile "$skillfile_source" "$skillfile_flags"
    fi
  fi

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

  # Remove from Skillfile
  remove_from_skillfile "$name"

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

cmd_restore() {
  load_marketplace_config
  check_deps
  restore_skills "$@"
}

cmd_install_reference() {
  local source=""
  local topic=""
  local subtopic=""
  local name=""
  local ref="HEAD"
  local auto_subtopic=true

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --topic=*)             topic="${1#*=}"; shift ;;
      --subtopic=*)          subtopic="${1#*=}"; auto_subtopic=false; shift ;;
      --name=*)              name="${1#*=}"; shift ;;
      --ref=*)               ref="${1#*=}"; shift ;;
      --no-auto-subcategory) auto_subtopic=false; shift ;;
      *)                     source="$1"; shift ;;
    esac
  done

  if [[ -z "$source" || -z "$topic" ]]; then
    error "Usage: $0 install-reference <url> --topic=<topic> [--subtopic=<sub>] [--name=<file>] [--ref=<tag>]"
    exit 1
  fi

  load_marketplace_config
  check_deps

  # Fetch the reference
  local staged
  staged=$(fetch_reference "$source" "$ref") || exit 1

  # Scan
  scan_reference "$staged" || exit 1

  # Auto-categorize if subtopic not given
  if [[ -z "$subtopic" ]] && $auto_subtopic; then
    subtopic=$(categorize_reference "$staged" "$topic")
    if [[ -n "$subtopic" ]]; then
      info "Auto-categorized as: $topic/$subtopic"
    fi
  fi

  # Install
  install_reference "$staged" "$topic" "$subtopic" "$name" "$source" "$ref" || exit 1

  # Record in Skillfile
  local skillfile_source="reference: $source"
  local skillfile_flags="--topic=$topic"
  [[ -n "$subtopic" ]] && skillfile_flags+=" --subtopic=$subtopic"
  [[ -n "$name" ]] && skillfile_flags+=" --name=$name"
  [[ "$ref" != "HEAD" ]] && skillfile_flags+=" --ref=$ref"
  add_to_skillfile "$skillfile_source" "$skillfile_flags"

  cleanup_staging

  echo ""
  echo -e "${GREEN}${BOLD}Reference installed!${NC}"
  echo ""
}

cmd_uninstall_reference() {
  local name=""
  local topic=""

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --topic=*) topic="${1#*=}"; shift ;;
      *)         name="$1"; shift ;;
    esac
  done

  if [[ -z "$name" ]]; then
    error "Usage: $0 uninstall-reference <name> [--topic=<topic>]"
    exit 1
  fi

  load_marketplace_config
  check_deps
  uninstall_reference "$name" "$topic" || exit 1
  remove_from_skillfile "$name"
}

cmd_lock() {
  load_marketplace_config
  check_deps
  generate_lockfile
}

cmd_status() {
  load_marketplace_config
  check_deps
  diff_skillfile
}

cmd_help() {
  cat << 'HELP'
Agent Skills Marketplace CLI
=============================

USAGE:
  ./scripts/install-skill.sh <command> [options]

COMMANDS:
  search <query>                   Search SkillsMP by keyword
  search --ai <query>              Search with AI semantic matching
  scan <github-url>                Security scan without installing
  install <id> [options]           Install a skill
  install-reference <url> [opts]   Install a reference markdown document
  update <name>                    Update a marketplace skill to latest
  update --all                     Update all marketplace skills
  uninstall <name>                 Remove an installed skill
  uninstall-reference <name>       Remove an installed reference
  list                             List all installed skills
  list --marketplace               List marketplace-installed skills only
  restore                          Install all entries from Skillfile
  restore --locked                 Install exact versions from Skillfile.lock
  restore --dry-run                Show what would be installed
  restore --retry-failed           Retry previously failed entries
  lock                             Generate/update Skillfile.lock from current state
  status                           Show Skillfile entries with [OK]/[PEND]/[FAIL]/[DRIFT]
  help                             Show this help message

INSTALL OPTIONS (skills):
  --category=<name>                Target category (required)
  --subcategory=<name>             Explicit subcategory (skips auto-categorization)
  --no-auto-subcategory            Disable auto-categorization (install flat)
  --explain-category               Print categorization score table before install
  --providers=<a,b,c>              Provider list (default: all configured)
  --ref=<tag-or-sha>               Git ref to pin (default: HEAD)
  --github <url>                   Install from direct GitHub URL
  --plugin <name@market>           Install from Claude Code plugin command
  --force                          Override WARN scan results
  --skip-link                      Skip provider stub generation
  --create-category                Allow creating a new category
  --no-skillfile                   Don't record this install in Skillfile

INSTALL-REFERENCE OPTIONS:
  --topic=<name>                   Target reference topic (required)
  --subtopic=<name>                Explicit subtopic (skips auto-categorization)
  --name=<filename>                Override the destination filename
  --ref=<tag-or-sha>               Git ref to pin
  --no-auto-subcategory            Disable auto-categorization for the reference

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

  # --- Auto-Categorization ---

  # Auto-categorize a skill (default behavior)
  ./scripts/install-skill.sh install <url> --category=code-quality

  # See the categorization score table without installing
  ./scripts/install-skill.sh install <url> --category=code-quality --explain-category

  # Override auto-categorization with explicit subcategory
  ./scripts/install-skill.sh install <url> --category=code-quality --subcategory=rust

  # Disable auto-categorization (install flat)
  ./scripts/install-skill.sh install <url> --category=code-quality --no-auto-subcategory

  # --- References ---

  # Install a reference markdown file
  ./scripts/install-skill.sh install-reference \
    https://raw.githubusercontent.com/acme/styleguide/main/ts.md \
    --topic=coding-standards --subtopic=typescript

  # Auto-categorize a reference into a subtopic
  ./scripts/install-skill.sh install-reference \
    https://raw.githubusercontent.com/acme/owasp/main/top10.md \
    --topic=security

  # Remove a reference
  ./scripts/install-skill.sh uninstall-reference top10.md --topic=security

  # --- Skillfile Management ---

  # Check what needs installing
  ./scripts/install-skill.sh status

  # Install everything from Skillfile
  ./scripts/install-skill.sh restore

  # Install exact pinned versions from lock file
  ./scripts/install-skill.sh restore --locked

  # Preview what restore would do
  ./scripts/install-skill.sh restore --dry-run

  # Generate lock file from current state
  ./scripts/install-skill.sh lock

SKILLFILE:
  The Skillfile at the repo root declares external skills.
  Each line: source | --category=<cat> [flags]
  Skills are auto-recorded on install (use --no-skillfile to skip).
  Run 'lock' to pin exact versions. Run 'restore' on a new machine.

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
    search)               cmd_search "$@" ;;
    scan)                 cmd_scan "$@" ;;
    install)              cmd_install "$@" ;;
    install-reference)    cmd_install_reference "$@" ;;
    update)               cmd_update "$@" ;;
    uninstall)            cmd_uninstall "$@" ;;
    uninstall-reference)  cmd_uninstall_reference "$@" ;;
    list)                 cmd_list "$@" ;;
    restore)              cmd_restore "$@" ;;
    lock)                 cmd_lock "$@" ;;
    status)               cmd_status "$@" ;;
    help|--help|-h)       cmd_help ;;
    *)
      error "Unknown command: $command"
      echo "  Run '$0 help' for usage."
      exit 1
      ;;
  esac
}

main "$@"

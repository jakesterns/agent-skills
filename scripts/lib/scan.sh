#!/usr/bin/env bash
#
# scan.sh — Security scanning gate
#
# Scans a staged skill directory for security issues before installation.
# Returns: 0 = PASS, 1 = FAIL, 2 = WARN (requires --force)
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/scan.sh
#   scan_skill "/path/to/staged/skill-dir" [--force]

scan_skill() {
  local skill_dir="$1"
  local force="${2:-false}"
  local skill_file=""
  local fails=0
  local warns=0

  header "Security Scan"

  # Locate the skill file (SKILL.md or skill.md)
  if [[ -f "$skill_dir/SKILL.md" ]]; then
    skill_file="$skill_dir/SKILL.md"
  elif [[ -f "$skill_dir/skill.md" ]]; then
    skill_file="$skill_dir/skill.md"
  else
    error "No SKILL.md or skill.md found in $skill_dir"
    return 1
  fi

  # --- Phase 1: Frontmatter Validation ---
  step "Validating frontmatter..."
  _scan_frontmatter "$skill_file" || fails=$((fails + $?))

  # --- Phase 2: Content Pattern Scanning ---
  step "Scanning content for dangerous patterns..."
  _scan_patterns "$skill_dir" || {
    local result=$?
    if [[ $result -eq 1 ]]; then
      fails=$((fails + 1))
    elif [[ $result -eq 2 ]]; then
      warns=$((warns + 1))
    fi
  }

  # --- Phase 3: Scripts Directory Inspection ---
  step "Inspecting scripts directory..."
  _scan_scripts "$skill_dir" || warns=$((warns + 1))

  # --- Phase 4: Provenance Check ---
  # (Called separately when repo URL is available)

  # --- Results ---
  echo ""
  if [[ $fails -gt 0 ]]; then
    error "Scan result: ${RED}FAIL${NC} — $fails critical issue(s) found. Installation blocked."
    return 1
  elif [[ $warns -gt 0 ]]; then
    if [[ "$force" == "--force" || "$force" == "true" ]]; then
      warn "Scan result: ${YELLOW}WARN${NC} — $warns warning(s) found. Proceeding with --force."
      return 0
    else
      warn "Scan result: ${YELLOW}WARN${NC} — $warns warning(s) found. Use --force to override."
      return 2
    fi
  else
    info "Scan result: ${GREEN}PASS${NC} — No issues found."
    return 0
  fi
}

# Validate YAML frontmatter structure and fields
_scan_frontmatter() {
  local file="$1"
  local errors=0

  # Check frontmatter exists
  local first_line
  first_line=$(head -n 1 "$file")
  if [[ "$first_line" != "---" ]]; then
    error "Missing YAML frontmatter (file must start with ---)"
    return 1
  fi

  # Extract frontmatter block
  local frontmatter
  frontmatter=$(sed -n '1,/^---$/{ /^---$/d; p; }' "$file" | sed '1d')

  if [[ -z "$frontmatter" ]]; then
    error "Empty or malformed frontmatter"
    return 1
  fi

  # Validate name field exists and is valid
  local name
  name=$(echo "$frontmatter" | grep -oP '^name:\s*\K.*' | tr -d '[:space:]' || echo "")
  if [[ -z "$name" ]]; then
    error "Frontmatter missing required field: name"
    errors=$((errors + 1))
  elif ! is_valid_kebab "$name"; then
    error "Frontmatter 'name' is not valid kebab-case (1-64 chars, a-z0-9 and hyphens): $name"
    errors=$((errors + 1))
  else
    info "Frontmatter name: $name"
  fi

  # Validate description field exists
  local description
  description=$(echo "$frontmatter" | grep -oP '^description:\s*\K.*' || echo "")
  if [[ -z "$description" ]]; then
    error "Frontmatter missing required field: description"
    errors=$((errors + 1))
  elif [[ ${#description} -gt 1024 ]]; then
    error "Frontmatter 'description' exceeds 1024 characters"
    errors=$((errors + 1))
  else
    info "Frontmatter description: present (${#description} chars)"
  fi

  # Check for XML/HTML tags in string values (potential injection)
  if echo "$frontmatter" | grep -qP '<[a-zA-Z][^>]*>'; then
    error "Frontmatter contains HTML/XML tags — potential injection"
    errors=$((errors + 1))
  fi

  # Check for disallowed frontmatter keys (spec allows: name, description, license, compatibility, metadata, allowed-tools)
  local allowed_keys="name|description|license|compatibility|metadata|allowed-tools"
  local unknown_keys
  unknown_keys=$(echo "$frontmatter" | grep -oP '^[a-zA-Z_-]+(?=:)' | grep -vP "^($allowed_keys)$" || echo "")
  if [[ -n "$unknown_keys" ]]; then
    # Not a hard fail — the repo's own format uses extra keys (display_name, category, etc.)
    # Only warn for truly suspicious keys
    while IFS= read -r key; do
      if [[ -n "$key" ]]; then
        warn "Non-standard frontmatter key: $key"
      fi
    done <<< "$unknown_keys"
  fi

  return $errors
}

# Scan all files against pattern rules
_scan_patterns() {
  local skill_dir="$1"
  local patterns_file="$SCAN_RULES_DIR/patterns.txt"
  local has_fails=false
  local has_warns=false

  if [[ ! -f "$patterns_file" ]]; then
    warn "Scan rules file not found at $patterns_file — skipping pattern scan"
    return 0
  fi

  # Collect all scannable files (markdown + scripts)
  local files_to_scan=()
  while IFS= read -r -d '' f; do
    files_to_scan+=("$f")
  done < <(find "$skill_dir" -type f \( -name "*.md" -o -name "*.sh" -o -name "*.py" -o -name "*.js" -o -name "*.ts" \) -print0 2>/dev/null)

  if [[ ${#files_to_scan[@]} -eq 0 ]]; then
    info "No scannable files found"
    return 0
  fi

  # Read patterns and scan
  while IFS='|' read -r severity category pattern description; do
    # Skip comments and empty lines
    [[ "$severity" =~ ^#.*$ || -z "$severity" ]] && continue

    for file in "${files_to_scan[@]}"; do
      local relative_path="${file#$skill_dir/}"
      if grep -qP "$pattern" "$file" 2>/dev/null; then
        if [[ "$severity" == "FAIL" ]]; then
          error "[${category}] $description"
          echo "         File: $relative_path"
          echo "         Pattern: $pattern"
          has_fails=true
        elif [[ "$severity" == "WARN" ]]; then
          warn "[${category}] $description"
          echo "         File: $relative_path"
          has_warns=true
        fi
      fi
    done
  done < "$patterns_file"

  if $has_fails; then
    return 1
  elif $has_warns; then
    return 2
  fi
  return 0
}

# Inspect scripts/ directory for executable files
_scan_scripts() {
  local skill_dir="$1"
  local scripts_dir="$skill_dir/scripts"

  if [[ ! -d "$scripts_dir" ]]; then
    info "No scripts/ directory — no executable files to review"
    return 0
  fi

  local script_count
  script_count=$(find "$scripts_dir" -type f | wc -l)

  if [[ $script_count -eq 0 ]]; then
    info "scripts/ directory is empty"
    return 0
  fi

  warn "scripts/ directory contains $script_count file(s) — manual review required:"
  find "$scripts_dir" -type f | while read -r f; do
    local relative="${f#$skill_dir/}"
    local size
    size=$(wc -c < "$f")
    echo "         $relative ($size bytes)"
  done

  if [[ "$SCAN_REQUIRE_SCRIPT_REVIEW" == "true" ]]; then
    return 1
  fi
  return 0
}

# Check GitHub repo provenance (stars, activity, existence)
scan_provenance() {
  local repo_url="$1"
  local warns=0

  header "Provenance Check"

  # Extract owner/repo from GitHub URL
  local owner_repo
  owner_repo=$(echo "$repo_url" | grep -oP 'github\.com[/:]?\K[^/]+/[^/.\s]+' | sed 's/\.git$//')

  if [[ -z "$owner_repo" ]]; then
    error "Could not extract owner/repo from URL: $repo_url"
    return 1
  fi

  step "Checking GitHub repo: $owner_repo"

  # Fetch repo metadata via GitHub API (unauthenticated)
  local repo_data
  repo_data=$(curl -sf "https://api.github.com/repos/$owner_repo" 2>/dev/null || echo "")

  if [[ -z "$repo_data" ]]; then
    error "GitHub repo not found or not accessible: $owner_repo"
    return 1
  fi

  # Check if repo is public
  local is_private
  is_private=$(echo "$repo_data" | jq -r '.private')
  if [[ "$is_private" == "true" ]]; then
    error "Repo is private — cannot verify provenance"
    return 1
  fi
  info "Repo is public"

  # Check star count
  local stars
  stars=$(echo "$repo_data" | jq -r '.stargazers_count')
  if [[ $stars -lt $SCAN_MIN_STARS ]]; then
    warn "Repo has $stars stars (minimum: $SCAN_MIN_STARS)"
    warns=$((warns + 1))
  else
    info "Repo has $stars stars"
  fi

  # Check last push date
  local pushed_at
  pushed_at=$(echo "$repo_data" | jq -r '.pushed_at')
  local pushed_epoch
  pushed_epoch=$(date -d "$pushed_at" +%s 2>/dev/null || date -j -f "%Y-%m-%dT%H:%M:%SZ" "$pushed_at" +%s 2>/dev/null || echo "0")
  local now_epoch
  now_epoch=$(date +%s)
  local months_ago=$(( (now_epoch - pushed_epoch) / 2592000 ))

  if [[ $months_ago -gt 6 ]]; then
    warn "Last push was ~${months_ago} months ago — repo may be unmaintained"
    warns=$((warns + 1))
  else
    info "Last push: $pushed_at"
  fi

  # Check license
  local license
  license=$(echo "$repo_data" | jq -r '.license.spdx_id // "None"')
  if [[ "$license" == "None" || "$license" == "null" ]]; then
    warn "No license detected on repository"
    warns=$((warns + 1))
  else
    info "License: $license"
  fi

  if [[ $warns -gt 0 ]]; then
    return 2
  fi
  return 0
}

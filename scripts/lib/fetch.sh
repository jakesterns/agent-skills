#!/usr/bin/env bash
#
# fetch.sh — Download skill from GitHub source repository
#
# Fetches a skill directory from a GitHub repo into the staging area.
# Supports: full clone with sparse checkout, or raw file download.
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/fetch.sh
#   fetch_skill_from_github "https://github.com/user/repo" "path/to/skill" "v1.0.0"

# Fetch a skill directory from a GitHub repo via sparse checkout
fetch_skill_from_github() {
  local repo_url="$1"
  local skill_path="$2"
  local ref="${3:-HEAD}"

  header "Fetching Skill"
  step "Repo: $repo_url"
  step "Path: $skill_path"
  step "Ref:  $ref"

  prepare_staging
  local clone_dir="$STAGING_DIR/repo"
  local output_dir="$STAGING_DIR/skill"

  mkdir -p "$clone_dir" "$output_dir"

  # Clone with sparse checkout for minimal download
  step "Cloning repository (sparse checkout)..."
  git clone --no-checkout --depth 1 --filter=blob:none \
    ${ref:+--branch "$ref"} \
    "$repo_url" "$clone_dir" 2>/dev/null

  if [[ $? -ne 0 ]]; then
    # If ref-based clone fails, try without branch (fetch by ref after)
    git clone --no-checkout --depth 1 --filter=blob:none \
      "$repo_url" "$clone_dir" 2>/dev/null || {
      error "Failed to clone repository: $repo_url"
      return 1
    }
    # Fetch specific ref
    if [[ "$ref" != "HEAD" ]]; then
      (cd "$clone_dir" && git fetch origin "$ref" --depth 1 && git checkout FETCH_HEAD) 2>/dev/null || {
        error "Failed to checkout ref: $ref"
        return 1
      }
    fi
  fi

  # Enable sparse checkout and pull only the skill path
  (
    cd "$clone_dir"
    git sparse-checkout init --cone 2>/dev/null || git sparse-checkout init
    git sparse-checkout set "$skill_path" 2>/dev/null
    git checkout 2>/dev/null
  ) || {
    error "Failed to sparse checkout path: $skill_path"
    return 1
  }

  # Verify the skill path exists in the checkout
  if [[ ! -d "$clone_dir/$skill_path" ]]; then
    error "Skill path not found in repository: $skill_path"
    return 1
  fi

  # Copy skill files to output directory
  cp -r "$clone_dir/$skill_path/." "$output_dir/"

  # Verify we got a SKILL.md or skill.md
  if [[ ! -f "$output_dir/SKILL.md" && ! -f "$output_dir/skill.md" ]]; then
    error "No SKILL.md or skill.md found at $skill_path"
    return 1
  fi

  local file_count
  file_count=$(find "$output_dir" -type f | wc -l)
  info "Fetched $file_count file(s) to staging"

  # List fetched files
  find "$output_dir" -type f | while read -r f; do
    echo "         ${f#$output_dir/}"
  done

  echo "$output_dir"
  return 0
}

# Fetch a single skill file via raw GitHub URL
fetch_skill_from_url() {
  local url="$1"

  header "Fetching Skill (Raw URL)"
  step "URL: $url"

  prepare_staging
  local output_dir="$STAGING_DIR/skill"
  mkdir -p "$output_dir"

  # Download the file
  local filename
  filename=$(basename "$url")
  curl -sfL "$url" -o "$output_dir/$filename" || {
    error "Failed to download: $url"
    return 1
  }

  if [[ ! -s "$output_dir/$filename" ]]; then
    error "Downloaded file is empty"
    return 1
  fi

  info "Downloaded $filename ($(wc -c < "$output_dir/$filename") bytes)"

  echo "$output_dir"
  return 0
}

# Extract GitHub owner/repo and skill path from various URL formats
parse_github_url() {
  local url="$1"

  # Format: https://github.com/owner/repo/tree/ref/path/to/skill
  if [[ "$url" =~ github\.com/([^/]+/[^/]+)/tree/([^/]+)/(.*) ]]; then
    echo "repo=https://github.com/${BASH_REMATCH[1]}.git"
    echo "ref=${BASH_REMATCH[2]}"
    echo "path=${BASH_REMATCH[3]}"
    return 0
  fi

  # Format: https://github.com/owner/repo (whole repo, skill at root)
  if [[ "$url" =~ github\.com/([^/]+/[^/]+)/?$ ]]; then
    echo "repo=https://github.com/${BASH_REMATCH[1]}.git"
    echo "ref=HEAD"
    echo "path=."
    return 0
  fi

  error "Could not parse GitHub URL format: $url"
  return 1
}

# ============================================================
# Plugin Format Support
# ============================================================

# Parse a Claude Code plugin identifier (name@marketplace) into components
# Also handles SkillsMP plugin command format: "claude plugin install name@marketplace"
parse_plugin_id() {
  local input="$1"

  # Strip "claude plugin install " prefix if present (copy-pasted from SkillsMP)
  input=$(echo "$input" | sed 's/^claude\s\+plugin\s\+install\s\+//')

  # Strip any --scope flags
  input=$(echo "$input" | sed 's/\s*--scope\s\+\w*//')

  # Trim whitespace
  input=$(echo "$input" | xargs)

  # Parse name@marketplace
  if [[ "$input" =~ ^([a-z0-9-]+)@([a-z0-9-]+)$ ]]; then
    echo "plugin_name=${BASH_REMATCH[1]}"
    echo "plugin_marketplace=${BASH_REMATCH[2]}"
    return 0
  fi

  # Parse just a name (no marketplace specified)
  if [[ "$input" =~ ^[a-z0-9-]+$ ]]; then
    echo "plugin_name=$input"
    echo "plugin_marketplace="
    return 0
  fi

  error "Could not parse plugin identifier: $input"
  error "Expected format: skill-name@marketplace-name"
  return 1
}

# Resolve a plugin identifier to a GitHub repo URL and skill path
# Uses the SkillsMP API to look up the source repository
resolve_plugin_source() {
  local plugin_name="$1"
  local plugin_marketplace="$2"

  header "Resolving Plugin Source"
  step "Plugin: $plugin_name"
  [[ -n "$plugin_marketplace" ]] && step "Marketplace: $plugin_marketplace"

  # First, check if this plugin exists in our local marketplace
  local local_match
  local_match=$(jq -r --arg n "$plugin_name" \
    '.plugins[] | select(.name == $n) | .source' \
    "$REPO_ROOT/.claude-plugin/marketplace.json" 2>/dev/null || echo "")

  if [[ -n "$local_match" && "$local_match" != "null" ]]; then
    info "Found in local marketplace (agent-skills-hub)"
    # This is a local plugin — already in our repo
    echo "local=true"
    echo "plugin_path=$local_match"
    return 0
  fi

  # Search SkillsMP for the plugin
  if [[ -z "$SKILLSMP_API_KEY" ]]; then
    error "SKILLSMP_API_KEY required to resolve external plugins"
    return 1
  fi

  step "Searching SkillsMP for: $plugin_name"
  local response
  response=$(curl -sf \
    -H "Authorization: Bearer $SKILLSMP_API_KEY" \
    -H "Accept: application/json" \
    --get \
    --data-urlencode "q=$plugin_name" \
    "${SKILLSMP_API_BASE}${SKILLSMP_SEARCH_ENDPOINT}" 2>/dev/null)

  if [[ $? -ne 0 || -z "$response" ]]; then
    error "SkillsMP API request failed"
    return 1
  fi

  # Find exact name match in results
  local skills
  skills=$(echo "$response" | jq '.data // .skills // []')
  local match
  match=$(echo "$skills" | jq --arg n "$plugin_name" 'map(select(.name == $n)) | first // empty')

  if [[ -z "$match" || "$match" == "null" ]]; then
    # Try partial match
    match=$(echo "$skills" | jq 'first // empty')
    if [[ -z "$match" || "$match" == "null" ]]; then
      error "Plugin '$plugin_name' not found on SkillsMP"
      return 1
    fi
    local found_name
    found_name=$(echo "$match" | jq -r '.name')
    warn "Exact match not found. Closest: $found_name"
  fi

  local repo_url skill_path match_ref
  repo_url=$(echo "$match" | jq -r '.repo // .repository // ""')
  skill_path=$(echo "$match" | jq -r '.path // .skill_path // "."')
  match_ref=$(echo "$match" | jq -r '.ref // .version // "HEAD"')

  if [[ -z "$repo_url" ]]; then
    error "No repository URL found for plugin: $plugin_name"
    return 1
  fi

  info "Resolved: $repo_url"
  info "Path: $skill_path"
  info "Ref: $match_ref"

  echo "local=false"
  echo "repo_url=$repo_url"
  echo "skill_path=$skill_path"
  echo "match_ref=$match_ref"
  return 0
}

# Fetch a skill that's in Claude Code plugin format (has .claude-plugin/ and skills/ dirs)
# Extracts the SKILL.md from within the plugin structure
fetch_skill_from_plugin() {
  local staged_dir="$1"

  header "Extracting from Plugin Format"

  local output_dir="$STAGING_DIR/skill"
  mkdir -p "$output_dir"

  # Check if this is a plugin directory (has .claude-plugin/)
  if [[ -d "$staged_dir/.claude-plugin" ]]; then
    step "Detected Claude Code plugin structure"

    # Find SKILL.md files within the plugin's skills/ directory
    local skill_files=()
    while IFS= read -r -d '' f; do
      skill_files+=("$f")
    done < <(find "$staged_dir/skills" -name "SKILL.md" -print0 2>/dev/null)

    if [[ ${#skill_files[@]} -eq 0 ]]; then
      # Maybe skills are at a different location — check plugin.json
      local skills_path
      skills_path=$(jq -r '.skills // "./skills/"' "$staged_dir/.claude-plugin/plugin.json" 2>/dev/null || echo "./skills/")
      skills_path="${skills_path#./}"

      while IFS= read -r -d '' f; do
        skill_files+=("$f")
      done < <(find "$staged_dir/$skills_path" -name "SKILL.md" -print0 2>/dev/null)
    fi

    if [[ ${#skill_files[@]} -eq 0 ]]; then
      error "No SKILL.md files found in plugin"
      return 1
    fi

    if [[ ${#skill_files[@]} -eq 1 ]]; then
      # Single skill — copy its parent directory contents
      local skill_parent
      skill_parent=$(dirname "${skill_files[0]}")
      cp -r "$skill_parent/." "$output_dir/"
      info "Extracted single skill from plugin"
    else
      # Multiple skills — take the first one, warn about others
      local skill_parent
      skill_parent=$(dirname "${skill_files[0]}")
      cp -r "$skill_parent/." "$output_dir/"
      warn "Plugin contains ${#skill_files[@]} skills. Extracted first: $(basename "$skill_parent")"
      echo "  Other skills available:"
      for sf in "${skill_files[@]:1}"; do
        echo "    - $(basename "$(dirname "$sf")")"
      done
    fi
  else
    # Not a plugin structure — check if SKILL.md is at root
    if [[ -f "$staged_dir/SKILL.md" ]]; then
      cp -r "$staged_dir/." "$output_dir/"
      info "Standard SKILL.md format (not a plugin)"
    elif [[ -f "$staged_dir/skill.md" ]]; then
      cp -r "$staged_dir/." "$output_dir/"
      info "Standard skill.md format (not a plugin)"
    else
      error "No recognized skill format found"
      return 1
    fi
  fi

  # Verify output
  if [[ ! -f "$output_dir/SKILL.md" && ! -f "$output_dir/skill.md" ]]; then
    error "Failed to extract skill file"
    return 1
  fi

  local file_count
  file_count=$(find "$output_dir" -type f | wc -l)
  info "Staged $file_count file(s) for processing"

  echo "$output_dir"
  return 0
}

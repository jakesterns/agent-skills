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

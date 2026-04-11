#!/usr/bin/env bash
#
# install.sh — Directory creation, file placement, and manifest registration
#
# Creates the skill directory structure, places transformed files, and
# registers the skill in skills.json with source provenance tracking.
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/install.sh
#   install_skill "/path/to/staged/skill" "devops" "https://github.com/user/repo" "v1.0.0" "skills/path/SKILL.md" "skillsmp"

install_skill() {
  local staged_dir="$1"
  local category="$2"
  local source_repo="${3:-}"
  local source_ref="${4:-}"
  local source_path="${5:-}"
  local marketplace="${6:-}"
  local subcategory="${7:-}"

  header "Installing Skill"

  # Read skill name from the transformed skill.md frontmatter
  local skill_file="$staged_dir/skill.md"
  if [[ ! -f "$skill_file" ]]; then
    error "No skill.md found in staging directory"
    return 1
  fi

  local name
  name=$(sed -n '/^---$/,/^---$/{ /^name:/{ s/^name:\s*//p; q; } }' "$skill_file")
  if [[ -z "$name" ]]; then
    error "Could not read skill name from frontmatter"
    return 1
  fi

  # --- Build install path (with optional subcategory nesting) ---
  local relative_install_path
  if [[ -n "$subcategory" ]]; then
    relative_install_path="skills/$category/$name/$subcategory"
    step "Installing skill: $name → $relative_install_path/ (auto-categorized)"
  else
    relative_install_path="skills/$category/$name"
    step "Installing skill: $name → $relative_install_path/"
  fi

  # --- Validate category exists or create it ---
  local category_dir="$REPO_ROOT/skills/$category"
  if [[ ! -d "$category_dir" ]]; then
    local category_exists
    category_exists=$(jq -r --arg c "$category" '.categories[] | select(.name == $c) | .name' "$MANIFEST" 2>/dev/null || echo "")
    if [[ -z "$category_exists" ]]; then
      warn "Category '$category' does not exist in manifest"
      step "Creating new category: $category"
      _create_category "$category"
    fi
    mkdir -p "$category_dir"
  fi

  # --- Create skill directory ---
  local skill_dir="$REPO_ROOT/$relative_install_path"
  if [[ -d "$skill_dir" ]]; then
    error "Skill directory already exists: $relative_install_path/"
    echo "       Use 'update' command to update an existing skill, or 'uninstall' first."
    return 1
  fi

  # Uniqueness check by (category, subcategory, name) tuple
  local existing
  existing=$(jq -r --arg n "$name" --arg c "$category" --arg s "$subcategory" \
    '.skills[] | select(.name == $n and .category == $c and ((.subcategory // "") == $s)) | .name' \
    "$MANIFEST" 2>/dev/null || echo "")
  if [[ -n "$existing" ]]; then
    error "Skill already registered: $name in $category${subcategory:+/$subcategory}"
    return 1
  fi

  mkdir -p "$skill_dir"

  # --- Copy files ---
  step "Copying skill files..."

  cp "$staged_dir/skill.md" "$skill_dir/skill.md"
  info "Placed skill.md"

  if [[ -f "$staged_dir/SKILL.md" ]]; then
    cp "$staged_dir/SKILL.md" "$skill_dir/SKILL.md.original"
    info "Preserved original SKILL.md as SKILL.md.original"
  fi

  for subdir in scripts references assets; do
    if [[ -d "$staged_dir/$subdir" ]]; then
      cp -r "$staged_dir/$subdir" "$skill_dir/$subdir"
      local count
      count=$(find "$skill_dir/$subdir" -type f | wc -l)
      info "Copied $subdir/ ($count files)"
    fi
  done

  # --- Register in skills.json ---
  step "Registering in skills.json..."
  _register_skill "$name" "$category" "$skill_file" "$source_repo" "$source_ref" "$source_path" "$marketplace" "$subcategory" "$relative_install_path"

  info "Skill installed: $relative_install_path/"
  return 0
}

# Register a skill entry in skills.json
_register_skill() {
  local name="$1"
  local category="$2"
  local skill_file="$3"
  local source_repo="$4"
  local source_ref="$5"
  local source_path="$6"
  local marketplace="$7"
  local subcategory="${8:-}"
  local relative_install_path="${9:-}"

  # Extract fields from the skill.md frontmatter
  local display_name description version tags_raw providers_raw
  display_name=$(sed -n '/^---$/,/^---$/{ /^display_name:/{ s/^display_name:\s*//p; q; } }' "$skill_file")
  description=$(sed -n '/^---$/,/^---$/{ /^description:/{ s/^description:\s*>*-*\s*//p; q; } }' "$skill_file")
  version=$(sed -n '/^---$/,/^---$/{ /^version:/{ s/^version:\s*//p; q; } }' "$skill_file")

  # Extract tags as JSON array
  local tags_json="[]"
  tags_raw=$(sed -n '/^---$/,/^---$/{ /^tags:/,/^[a-z]/{  /^  - /{ s/^  - //p; } } }' "$skill_file")
  if [[ -n "$tags_raw" ]]; then
    tags_json=$(echo "$tags_raw" | jq -R -s 'split("\n") | map(select(length > 0) | gsub("^\\s+|\\s+$"; ""))')
  fi

  # Extract providers as JSON array
  local providers_json="[]"
  providers_raw=$(sed -n '/^---$/,/^---$/{ /^providers:/,/^[a-z]/{  /^  - /{ s/^  - //p; } } }' "$skill_file")
  if [[ -n "$providers_raw" ]]; then
    providers_json=$(echo "$providers_raw" | jq -R -s 'split("\n") | map(select(length > 0) | gsub("^\\s+|\\s+$"; ""))')
  fi

  # Build paths
  if [[ -z "$relative_install_path" ]]; then
    if [[ -n "$subcategory" ]]; then
      relative_install_path="skills/$category/$name/$subcategory"
    else
      relative_install_path="skills/$category/$name"
    fi
  fi
  local skill_path="$relative_install_path/skill.md"
  local install_path_dir="$relative_install_path/"

  # Build the skill entry
  local entry

  if [[ -n "$source_repo" ]]; then
    # Marketplace/external skill — include source provenance
    entry=$(jq -n \
      --arg name "$name" \
      --arg display_name "$display_name" \
      --arg description "$description" \
      --arg category "$category" \
      --arg subcategory "$subcategory" \
      --arg path "$skill_path" \
      --arg install_path "$install_path_dir" \
      --arg version "$version" \
      --argjson tags "$tags_json" \
      --argjson providers "$providers_json" \
      --arg marketplace "$marketplace" \
      --arg repo "$source_repo" \
      --arg ref "$source_ref" \
      --arg original_path "$source_path" \
      --arg installed_at "$(today_iso)" \
      '{
        name: $name,
        display_name: $display_name,
        description: $description,
        category: $category,
        subcategory: (if $subcategory == "" then null else $subcategory end),
        path: $path,
        install_path: $install_path,
        version: $version,
        tags: $tags,
        providers: $providers,
        provider_adaptations: [],
        source: {
          marketplace: $marketplace,
          repo: $repo,
          ref: $ref,
          original_path: $original_path,
          installed_at: $installed_at,
          scan_result: "pass"
        }
      }')
  else
    # Local/manual skill — no source block
    entry=$(jq -n \
      --arg name "$name" \
      --arg display_name "$display_name" \
      --arg description "$description" \
      --arg category "$category" \
      --arg subcategory "$subcategory" \
      --arg path "$skill_path" \
      --arg install_path "$install_path_dir" \
      --arg version "$version" \
      --argjson tags "$tags_json" \
      --argjson providers "$providers_json" \
      '{
        name: $name,
        display_name: $display_name,
        description: $description,
        category: $category,
        subcategory: (if $subcategory == "" then null else $subcategory end),
        path: $path,
        install_path: $install_path,
        version: $version,
        tags: $tags,
        providers: $providers,
        provider_adaptations: []
      }')
  fi

  # Append to skills.json
  local updated
  updated=$(jq --argjson entry "$entry" '.skills += [$entry]' "$MANIFEST")
  echo "$updated" > "$MANIFEST"

  info "Registered in skills.json"
}

# Create a new category in skills.json and on disk
_create_category() {
  local category="$1"
  local display_name
  display_name=$(kebab_to_title "$category")

  # Add to manifest
  local updated
  updated=$(jq --arg name "$category" \
    --arg display_name "$display_name" \
    --arg desc "Skills for $display_name tasks." \
    '.categories += [{name: $name, display_name: $display_name, description: $desc}]' "$MANIFEST")
  echo "$updated" > "$MANIFEST"

  # Create directory with README
  local category_dir="$REPO_ROOT/skills/$category"
  mkdir -p "$category_dir"
  cat > "$category_dir/README.md" << EOF
# $display_name

Skills for $display_name tasks.

## Skills

*No skills added yet. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for how to add one.*
EOF

  info "Created category: $category"
}

# Uninstall a skill by name
uninstall_skill() {
  local name="$1"

  header "Uninstalling Skill"

  # Find the skill in the manifest — prefer install_path if present
  local install_path skill_path
  install_path=$(jq -r --arg n "$name" '.skills[] | select(.name == $n) | .install_path // ""' "$MANIFEST" 2>/dev/null || echo "")
  skill_path=$(jq -r --arg n "$name" '.skills[] | select(.name == $n) | .path' "$MANIFEST" 2>/dev/null || echo "")

  if [[ -z "$skill_path" ]]; then
    error "Skill '$name' not found in skills.json"
    return 1
  fi

  local skill_dir
  if [[ -n "$install_path" && "$install_path" != "null" ]]; then
    skill_dir="$REPO_ROOT/${install_path%/}"
  else
    skill_dir="$REPO_ROOT/$(dirname "$skill_path")"
  fi

  step "Removing skill directory: ${skill_dir#$REPO_ROOT/}/"

  # Remove the skill directory
  if [[ -d "$skill_dir" ]]; then
    rm -rf "$skill_dir"
    info "Removed directory"
  else
    warn "Directory not found on disk (already removed?)"
  fi

  # Remove from skills.json
  step "Removing from skills.json..."
  local updated
  updated=$(jq --arg n "$name" '.skills = [.skills[] | select(.name != $n)]' "$MANIFEST")
  echo "$updated" > "$MANIFEST"
  info "Removed from manifest"

  info "Skill '$name' uninstalled"
  return 0
}

# List installed marketplace skills
list_marketplace_skills() {
  header "Installed Marketplace Skills"

  local count
  count=$(jq '[.skills[] | select(.source != null)] | length' "$MANIFEST" 2>/dev/null || echo "0")

  if [[ "$count" == "0" ]]; then
    echo "  No marketplace skills installed."
    return 0
  fi

  printf "  %-20s %-15s %-10s %-12s %s\n" "NAME" "CATEGORY" "VERSION" "INSTALLED" "SOURCE"
  printf "  %-20s %-15s %-10s %-12s %s\n" "----" "--------" "-------" "---------" "------"

  jq -r '.skills[] | select(.source != null) | "  \(.name)|\(.category)|\(.version)|\(.source.installed_at)|\(.source.repo)"' "$MANIFEST" | \
  while IFS='|' read -r name category version installed repo; do
    printf "%-20s %-15s %-10s %-12s %s\n" "$name" "$category" "$version" "$installed" "$repo"
  done
}

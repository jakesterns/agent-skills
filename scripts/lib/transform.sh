#!/usr/bin/env bash
#
# transform.sh — SKILL.md → skill.md format translation
#
# Translates from the Agent Skills spec format (SKILL.md) to this repo's
# skill.md convention. Handles frontmatter field mapping and content preservation.
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/transform.sh
#   transform_skill "/path/to/staged/skill" "devops" "claude-code,codex"

transform_skill() {
  local skill_dir="$1"
  local category="$2"
  local providers_csv="${3:-}"
  local source_file=""
  local output_file="$skill_dir/skill.md"

  header "Transforming Skill"

  # Locate source file
  if [[ -f "$skill_dir/SKILL.md" ]]; then
    source_file="$skill_dir/SKILL.md"
    step "Source format: SKILL.md (Agent Skills spec)"
  elif [[ -f "$skill_dir/skill.md" ]]; then
    source_file="$skill_dir/skill.md"
    step "Source format: skill.md (repo-native)"
    # Check if it already has repo-format frontmatter
    if grep -q "^category:" "$source_file" 2>/dev/null; then
      info "File already in repo format — skipping transformation"
      return 0
    fi
  else
    error "No skill file found to transform"
    return 1
  fi

  # --- Extract source frontmatter ---
  local frontmatter
  frontmatter=$(sed -n '/^---$/,/^---$/p' "$source_file" | sed '1d;$d')

  # --- Extract source body (everything after second ---) ---
  local body
  body=$(sed -n '/^---$/,/^---$/d; p' "$source_file" | sed '/./,$!d')

  # --- Map fields ---
  local name
  name=$(_extract_field "$frontmatter" "name")
  if [[ -z "$name" ]]; then
    # Derive from directory name
    name=$(basename "$skill_dir")
  fi

  local display_name
  display_name=$(kebab_to_title "$name")

  local description
  description=$(_extract_field "$frontmatter" "description")
  if [[ -z "$description" ]]; then
    description="Imported skill: $name"
  fi
  # Clean up multi-line description (collapse >- style)
  description=$(echo "$description" | tr '\n' ' ' | sed 's/  */ /g; s/^ *//; s/ *$//')

  local version
  version=$(_extract_nested_field "$frontmatter" "metadata" "version")
  if [[ -z "$version" ]]; then
    version="$INSTALL_DEFAULT_VERSION"
  fi

  local author
  author=$(_extract_nested_field "$frontmatter" "metadata" "author")
  if [[ -z "$author" ]]; then
    author="$INSTALL_DEFAULT_AUTHOR"
  fi

  # Build tags from metadata or auto-generate from name and description
  local tags
  tags=$(_extract_tags "$frontmatter" "$name" "$description")

  # Determine providers
  local providers_list
  if [[ -n "$providers_csv" ]]; then
    providers_list="$providers_csv"
  else
    # Try to parse from compatibility field
    local compat
    compat=$(_extract_field "$frontmatter" "compatibility")
    if [[ -n "$compat" ]]; then
      providers_list=$(_parse_compatibility "$compat")
    else
      # Default to all configured providers
      providers_list=$(echo "$PROVIDERS" | tr '\n' ',' | sed 's/,$//')
    fi
  fi

  # Extract allowed-tools if present
  local allowed_tools
  allowed_tools=$(_extract_field "$frontmatter" "allowed-tools")

  # --- Build new skill.md ---
  step "Writing transformed skill.md..."

  local new_content
  new_content="---
name: $name
display_name: $display_name
description: >-
  $description
category: $category
version: $version
tags:"

  # Add tags as YAML list
  IFS=',' read -ra tag_arr <<< "$tags"
  for tag in "${tag_arr[@]}"; do
    tag=$(echo "$tag" | xargs)
    new_content+="
  - $tag"
  done

  new_content+="
providers:"

  # Add providers as YAML list
  IFS=',' read -ra prov_arr <<< "$providers_list"
  for prov in "${prov_arr[@]}"; do
    prov=$(echo "$prov" | xargs)
    new_content+="
  - $prov"
  done

  new_content+="
author: $author
---
"

  # Append original body
  new_content+="$body"

  # If allowed-tools was present, append a Tools section
  if [[ -n "$allowed_tools" ]]; then
    new_content+="

## Allowed Tools

This skill was imported with the following pre-approved tools from the source:

\`\`\`
$allowed_tools
\`\`\`
"
  fi

  # If scripts/ exists, append a Scripts section
  if [[ -d "$skill_dir/scripts" ]]; then
    local script_files
    script_files=$(find "$skill_dir/scripts" -type f -printf "%P\n" 2>/dev/null || find "$skill_dir/scripts" -type f | sed "s|$skill_dir/scripts/||")
    if [[ -n "$script_files" ]]; then
      new_content+="

## Scripts

This skill includes executable scripts that were imported from the source:

$(echo "$script_files" | while read -r sf; do echo "- \`scripts/$sf\`"; done)

> **Warning**: Review all scripts before use. Scripts execute with your local permissions.
"
    fi
  fi

  # Write the transformed file
  if [[ "$source_file" == "$skill_dir/SKILL.md" ]]; then
    # Write as skill.md, keep original SKILL.md for reference
    echo "$new_content" > "$output_file"
    info "Wrote transformed skill.md"
    info "Original SKILL.md preserved for reference"
  else
    # Overwrite the existing skill.md
    echo "$new_content" > "$output_file"
    info "Wrote transformed skill.md (in-place)"
  fi

  # Report transformation
  info "Name: $name"
  info "Category: $category"
  info "Version: $version"
  info "Tags: $tags"
  info "Providers: $providers_list"

  return 0
}

# --- Helper functions ---

# Extract a top-level YAML field value
_extract_field() {
  local frontmatter="$1"
  local field="$2"
  echo "$frontmatter" | grep -oP "^${field}:\s*>?-?\s*\K.*" | head -1 || echo ""
}

# Extract a nested YAML field (e.g., metadata.version)
_extract_nested_field() {
  local frontmatter="$1"
  local parent="$2"
  local child="$3"
  # Simple extraction — looks for indented child under parent
  echo "$frontmatter" | sed -n "/^${parent}:/,/^[^ ]/{ /^  ${child}:/{ s/^  ${child}:\s*//p; } }" | head -1 || echo ""
}

# Build tags from metadata tags field, or auto-generate from name + description
_extract_tags() {
  local frontmatter="$1"
  local name="$2"
  local description="$3"

  # Try to get tags from metadata block
  local meta_tags
  meta_tags=$(echo "$frontmatter" | sed -n '/^metadata:/,/^[^ ]/{ /^  tags:/,/^  [^ ]/{ /^    - /{ s/^    - //p; } } }' | tr '\n' ',' | sed 's/,$//')

  if [[ -n "$meta_tags" ]]; then
    echo "$meta_tags"
    return
  fi

  # Auto-generate from name (split on hyphens) and first few description words
  local auto_tags
  auto_tags=$(echo "$name" | tr '-' '\n' | head -3 | tr '\n' ',')
  # Add first meaningful word from description
  local desc_word
  desc_word=$(echo "$description" | tr ' ' '\n' | grep -v -iE '^(a|an|the|and|or|for|to|in|of|with)$' | head -1 | tr '[:upper:]' '[:lower:]')
  if [[ -n "$desc_word" ]]; then
    auto_tags+="$desc_word"
  fi
  echo "$auto_tags" | sed 's/,$//'
}

# Parse compatibility field to determine provider list
_parse_compatibility() {
  local compat="$1"
  local matched=""

  # Check for known provider keywords
  echo "$compat" | grep -qi "claude" && matched+="claude-code,"
  echo "$compat" | grep -qi "codex\|openai" && matched+="codex,"
  echo "$compat" | grep -qi "copilot\|github" && matched+="copilot,"
  echo "$compat" | grep -qi "openclaw" && matched+="openclaw,"
  echo "$compat" | grep -qi "hermes" && matched+="hermes-agent,"

  if [[ -n "$matched" ]]; then
    echo "$matched" | sed 's/,$//'
  else
    # Default to all providers if we can't parse
    echo "$PROVIDERS" | tr '\n' ',' | sed 's/,$//'
  fi
}

#!/usr/bin/env bash
#
# link-providers.sh — Auto-generate provider adaptation stubs
#
# Creates provider adaptation stub files for each configured provider and
# updates the provider_adaptations array in skills.json.
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/link-providers.sh
#   link_providers "skill-name" "category" "claude-code,codex"

link_providers() {
  local skill_name="$1"
  local category="$2"
  local providers_csv="${3:-}"

  header "Linking Providers"

  local skill_dir="$REPO_ROOT/skills/$category/$skill_name"
  local providers_dir="$skill_dir/providers"

  if [[ ! -d "$skill_dir" ]]; then
    error "Skill directory not found: skills/$category/$skill_name/"
    return 1
  fi

  # Determine which providers to link
  local providers_to_link=()
  if [[ -n "$providers_csv" ]]; then
    IFS=',' read -ra providers_to_link <<< "$providers_csv"
  else
    # Use all configured providers from marketplace.json
    while IFS= read -r p; do
      providers_to_link+=("$p")
    done <<< "$PROVIDERS"
  fi

  if [[ ${#providers_to_link[@]} -eq 0 ]]; then
    warn "No providers specified for linking"
    return 0
  fi

  # Create providers directory
  mkdir -p "$providers_dir"

  # Read template
  local template="$TEMPLATES_DIR/provider-stub.md"
  if [[ ! -f "$template" ]]; then
    error "Provider stub template not found: $template"
    return 1
  fi

  local skill_display
  skill_display=$(kebab_to_title "$skill_name")

  local linked=()

  for provider in "${providers_to_link[@]}"; do
    provider=$(echo "$provider" | xargs)  # trim whitespace
    local provider_file="$providers_dir/$provider.md"

    # Skip if adaptation already exists (don't overwrite custom work)
    if [[ -f "$provider_file" ]]; then
      info "Provider adaptation already exists: $provider (skipped)"
      linked+=("$provider")
      continue
    fi

    # Generate provider display name
    local provider_display
    provider_display=$(_provider_display_name "$provider")

    # Generate stub from template
    sed \
      -e "s/{{PROVIDER}}/$provider/g" \
      -e "s/{{PROVIDER_DISPLAY}}/$provider_display/g" \
      -e "s/{{SKILL_NAME}}/$skill_name/g" \
      -e "s/{{SKILL_DISPLAY}}/$skill_display/g" \
      "$template" > "$provider_file"

    info "Created provider adaptation: providers/$provider.md"
    linked+=("$provider")
  done

  # Update provider_adaptations in skills.json
  if [[ ${#linked[@]} -gt 0 ]]; then
    step "Updating skills.json provider_adaptations..."
    local adaptations_json
    adaptations_json=$(printf '%s\n' "${linked[@]}" | jq -R -s 'split("\n") | map(select(length > 0))')

    local updated
    updated=$(jq --arg name "$skill_name" --argjson adaptations "$adaptations_json" \
      '(.skills[] | select(.name == $name)).provider_adaptations = $adaptations' "$MANIFEST")
    echo "$updated" > "$MANIFEST"
    info "Updated provider_adaptations: ${linked[*]}"
  fi

  # Regenerate indexes
  step "Regenerating indexes..."
  if [[ -x "$SCRIPTS_DIR/generate-index.sh" ]]; then
    bash "$SCRIPTS_DIR/generate-index.sh" 2>/dev/null && info "Indexes regenerated" || warn "Index regeneration failed (jq may not be installed)"
  fi

  return 0
}

# Map provider identifier to display name
_provider_display_name() {
  local provider="$1"
  case "$provider" in
    claude-code)    echo "Claude Code" ;;
    codex)          echo "Codex" ;;
    copilot)        echo "GitHub Copilot" ;;
    openclaw)       echo "OpenClaw" ;;
    hermes-agent)   echo "Hermes Agent" ;;
    *)              kebab_to_title "$provider" ;;
  esac
}

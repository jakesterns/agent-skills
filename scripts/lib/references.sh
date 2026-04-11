#!/usr/bin/env bash
#
# references.sh — Reference document installation pipeline
#
# References are non-executable markdown documents that agents read for
# context. Unlike skills, they have no SKILL.md transformation, no provider
# adaptations, and minimal scanning (size + binary check + sha256 hash).
#
# Pipeline: fetch → scan → install → register in skills.json
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/references.sh

# Maximum reference file size: 5 MB
REFERENCE_MAX_SIZE=$((5 * 1024 * 1024))

# Fetch a reference from a URL or GitHub repo
# Returns: path to staged file
fetch_reference() {
  local source="$1"
  local ref="${2:-HEAD}"

  header "Fetching Reference"
  step "Source: $source"

  prepare_staging
  local output_dir="$STAGING_DIR/reference"
  mkdir -p "$output_dir"

  # Detect source type
  if [[ "$source" =~ raw\.githubusercontent\.com ]] || [[ "$source" =~ \.md$ ]]; then
    # Direct file URL
    local filename
    filename=$(basename "$source")
    local target="$output_dir/$filename"

    curl -sfL "$source" -o "$target" || {
      error "Failed to download: $source"
      return 1
    }

    if [[ ! -s "$target" ]]; then
      error "Downloaded file is empty"
      return 1
    fi

    info "Downloaded: $filename ($(wc -c < "$target") bytes)"
    echo "$target"
    return 0
  fi

  if [[ "$source" =~ github\.com ]]; then
    # GitHub URL — use sparse checkout
    eval "$(parse_github_url "$source")"
    local clone_dir="$STAGING_DIR/refrepo"
    mkdir -p "$clone_dir"

    git clone --no-checkout --depth 1 --filter=blob:none \
      ${ref:+--branch "$ref"} \
      "$repo" "$clone_dir" 2>/dev/null || {
      git clone --no-checkout --depth 1 --filter=blob:none "$repo" "$clone_dir" 2>/dev/null || {
        error "Failed to clone repository"
        return 1
      }
    }

    (
      cd "$clone_dir"
      git sparse-checkout init --cone 2>/dev/null || git sparse-checkout init
      git sparse-checkout set "$path" 2>/dev/null
      git checkout 2>/dev/null
    ) || {
      error "Failed to sparse checkout: $path"
      return 1
    }

    # Copy fetched content to output dir
    if [[ -f "$clone_dir/$path" ]]; then
      cp "$clone_dir/$path" "$output_dir/"
      echo "$output_dir/$(basename "$path")"
      return 0
    elif [[ -d "$clone_dir/$path" ]]; then
      cp -r "$clone_dir/$path/." "$output_dir/"
      echo "$output_dir"
      return 0
    else
      error "Path not found in repository: $path"
      return 1
    fi
  fi

  error "Unsupported reference source format: $source"
  return 1
}

# Scan a reference file for safety
# Returns 0 = pass, 1 = fail, 2 = warn
scan_reference() {
  local file="$1"

  header "Scanning Reference"

  if [[ ! -f "$file" ]]; then
    error "Reference file not found: $file"
    return 1
  fi

  # Size check
  local size
  size=$(wc -c < "$file")
  if [[ $size -gt $REFERENCE_MAX_SIZE ]]; then
    error "Reference file exceeds max size of $REFERENCE_MAX_SIZE bytes: $size"
    return 1
  fi
  info "Size: $size bytes"

  # Binary check (look for null bytes in first 8KB)
  if head -c 8192 "$file" | grep -q $'\x00'; then
    error "Reference file appears to be binary"
    return 1
  fi
  info "Format: text"

  # Check for executable script blocks (warn)
  local has_warns=false
  if grep -qiE '<script\b' "$file" 2>/dev/null; then
    warn "Contains <script> tags — review before use"
    has_warns=true
  fi

  if grep -qE '```(bash|sh|powershell|python|ruby|perl)' "$file" 2>/dev/null; then
    warn "Contains executable code blocks — review before agent use"
    has_warns=true
  fi

  if $has_warns; then
    return 2
  fi

  info "Reference scan passed"
  return 0
}

# Compute SHA256 hash of a reference file (for drift detection)
hash_reference() {
  local file="$1"
  if command -v sha256sum &> /dev/null; then
    sha256sum "$file" | cut -d' ' -f1
  elif command -v shasum &> /dev/null; then
    shasum -a 256 "$file" | cut -d' ' -f1
  else
    echo "no-hash"
  fi
}

# Install a reference into references/<topic>/<subtopic>/<name>
install_reference() {
  local staged_file="$1"
  local topic="$2"
  local subtopic="${3:-}"
  local name="${4:-}"
  local source="${5:-}"
  local ref_value="${6:-}"

  header "Installing Reference"

  if [[ ! -f "$staged_file" ]]; then
    error "Staged reference not found: $staged_file"
    return 1
  fi

  # Default name to source filename
  [[ -z "$name" ]] && name=$(basename "$staged_file")

  # Build install path
  local relative_install_path
  if [[ -n "$subtopic" ]]; then
    relative_install_path="references/$topic/$subtopic/$name"
  else
    relative_install_path="references/$topic/$name"
  fi

  step "Installing: $name → $relative_install_path"

  local target_file="$REPO_ROOT/$relative_install_path"
  local target_dir
  target_dir=$(dirname "$target_file")

  # Check for collision
  if [[ -f "$target_file" ]]; then
    error "Reference already exists at: $relative_install_path"
    return 1
  fi

  # Ensure parent topic directory exists
  if [[ ! -d "$REPO_ROOT/references/$topic" ]]; then
    error "Reference topic '$topic' does not exist. Create it under references/ first."
    return 1
  fi

  mkdir -p "$target_dir"
  cp "$staged_file" "$target_file"
  info "Placed reference at $relative_install_path"

  # Compute hash for provenance
  local sha256
  sha256=$(hash_reference "$target_file")

  # Register in skills.json
  step "Registering in skills.json..."
  _register_reference "$name" "$topic" "$subtopic" "$relative_install_path" "$source" "$ref_value" "$sha256"

  info "Reference installed: $relative_install_path"
  return 0
}

# Register a reference entry in skills.json
_register_reference() {
  local name="$1"
  local topic="$2"
  local subtopic="$3"
  local install_path="$4"
  local source="$5"
  local ref_value="$6"
  local sha256="$7"

  # Ensure references array exists
  local has_refs
  has_refs=$(jq 'has("references")' "$MANIFEST")
  if [[ "$has_refs" == "false" ]]; then
    local updated
    updated=$(jq '. + {references: []}' "$MANIFEST")
    echo "$updated" > "$MANIFEST"
  fi

  local entry
  entry=$(jq -n \
    --arg name "$name" \
    --arg topic "$topic" \
    --arg subtopic "$subtopic" \
    --arg install_path "$install_path" \
    --arg source "$source" \
    --arg ref_value "$ref_value" \
    --arg sha256 "$sha256" \
    --arg installed_at "$(today_iso)" \
    '{
      name: $name,
      topic: $topic,
      subtopic: (if $subtopic == "" then null else $subtopic end),
      install_path: $install_path,
      source: {
        url: $source,
        ref: $ref_value,
        installed_at: $installed_at,
        sha256: $sha256
      }
    }')

  local updated
  updated=$(jq --argjson entry "$entry" '.references += [$entry]' "$MANIFEST")
  echo "$updated" > "$MANIFEST"

  info "Registered reference in skills.json"
}

# Uninstall a reference by name (and optional topic for disambiguation)
uninstall_reference() {
  local name="$1"
  local topic="${2:-}"

  header "Uninstalling Reference"

  # Find the reference
  local install_path
  if [[ -n "$topic" ]]; then
    install_path=$(jq -r --arg n "$name" --arg t "$topic" \
      '.references[]? | select(.name == $n and .topic == $t) | .install_path' \
      "$MANIFEST" 2>/dev/null || echo "")
  else
    install_path=$(jq -r --arg n "$name" \
      '.references[]? | select(.name == $n) | .install_path' \
      "$MANIFEST" 2>/dev/null || echo "")
  fi

  if [[ -z "$install_path" ]]; then
    error "Reference '$name' not found in skills.json"
    return 1
  fi

  # Remove file
  if [[ -f "$REPO_ROOT/$install_path" ]]; then
    rm -f "$REPO_ROOT/$install_path"
    info "Removed file: $install_path"
  fi

  # Remove from manifest
  local updated
  if [[ -n "$topic" ]]; then
    updated=$(jq --arg n "$name" --arg t "$topic" \
      '.references = [.references[]? | select(.name != $n or .topic != $t)]' "$MANIFEST")
  else
    updated=$(jq --arg n "$name" \
      '.references = [.references[]? | select(.name != $n)]' "$MANIFEST")
  fi
  echo "$updated" > "$MANIFEST"

  info "Reference '$name' uninstalled"
  return 0
}

# Check if a reference is installed by name
is_reference_installed() {
  local name="$1"
  local result
  result=$(jq -r --arg n "$name" '.references[]? | select(.name == $n) | .name' "$MANIFEST" 2>/dev/null || echo "")
  [[ -n "$result" ]]
}

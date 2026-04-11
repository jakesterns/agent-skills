#!/usr/bin/env bash
#
# search.sh — SkillsMP API search integration
#
# Searches the SkillsMP marketplace for skills via keyword or AI semantic search.
# Requires SKILLSMP_API_KEY environment variable.
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/search.sh
#   search_skills "docker optimization"
#   search_skills_ai "skill that optimizes multi-stage Docker builds"

# Keyword-based search
search_skills() {
  local query="$1"
  local sort_by="${2:-stars}"

  header "SkillsMP Search"

  _check_api_key || return 1

  step "Searching: \"$query\" (sort: $sort_by)"

  local url="${SKILLSMP_API_BASE}${SKILLSMP_SEARCH_ENDPOINT}"
  local response
  response=$(curl -sf \
    -H "Authorization: Bearer $SKILLSMP_API_KEY" \
    -H "Accept: application/json" \
    --get \
    --data-urlencode "q=$query" \
    --data-urlencode "sortBy=$sort_by" \
    "$url" 2>/dev/null)

  if [[ $? -ne 0 || -z "$response" ]]; then
    error "API request failed. Check your SKILLSMP_API_KEY and network connection."
    return 1
  fi

  # Check for API errors
  local success
  success=$(echo "$response" | jq -r '.success // true')
  if [[ "$success" == "false" ]]; then
    local error_msg
    error_msg=$(echo "$response" | jq -r '.error.message // "Unknown error"')
    error "API error: $error_msg"
    return 1
  fi

  _display_results "$response"
}

# AI semantic search
search_skills_ai() {
  local query="$1"

  header "SkillsMP AI Search"

  _check_api_key || return 1

  step "AI search: \"$query\""

  local url="${SKILLSMP_API_BASE}${SKILLSMP_AI_SEARCH_ENDPOINT}"
  local response
  response=$(curl -sf \
    -H "Authorization: Bearer $SKILLSMP_API_KEY" \
    -H "Accept: application/json" \
    --get \
    --data-urlencode "q=$query" \
    "$url" 2>/dev/null)

  if [[ $? -ne 0 || -z "$response" ]]; then
    error "API request failed. Check your SKILLSMP_API_KEY and network connection."
    return 1
  fi

  local success
  success=$(echo "$response" | jq -r '.success // true')
  if [[ "$success" == "false" ]]; then
    local error_msg
    error_msg=$(echo "$response" | jq -r '.error.message // "Unknown error"')
    error "API error: $error_msg"
    return 1
  fi

  _display_results "$response"
}

# Display search results as a formatted table
_display_results() {
  local response="$1"

  # Extract skills array (handle both .data and .skills response shapes)
  local skills
  skills=$(echo "$response" | jq '.data // .skills // []')

  local count
  count=$(echo "$skills" | jq 'length')

  if [[ "$count" == "0" ]]; then
    warn "No skills found"
    return 0
  fi

  info "Found $count skill(s)"
  echo ""

  # Print header
  printf "  ${BOLD}%-4s %-25s %-6s %-15s %s${NC}\n" "#" "NAME" "STARS" "REPO" "DESCRIPTION"
  printf "  %-4s %-25s %-6s %-15s %s\n" "---" "-------------------------" "-----" "---------------" "-----------------------------"

  # Print each result
  echo "$skills" | jq -r 'to_entries[] | "\(.key + 1)|\(.value.name // "unknown")|\(.value.stars // .value.stargazers_count // 0)|\(.value.repo // .value.repository // "")|\(.value.description // "")"' | \
  while IFS='|' read -r num name stars repo description; do
    # Truncate long fields
    local short_name="${name:0:24}"
    local short_repo
    short_repo=$(echo "$repo" | grep -oP '[^/]+/[^/]+$' | head -c 14 || echo "${repo:0:14}")
    local short_desc="${description:0:45}"
    printf "  %-4s %-25s %-6s %-15s %s\n" "$num" "$short_name" "$stars" "$short_repo" "$short_desc"
  done

  echo ""
  echo "  Use './scripts/install-skill.sh install <name-or-number>' to install a skill."
  echo ""

  # Cache results for subsequent install command
  echo "$skills" > "$STAGING_DIR/.search-results.json" 2>/dev/null || true
}

# Get a specific result from cached search results
get_search_result() {
  local selector="$1"  # number or name
  local cache="$STAGING_DIR/.search-results.json"

  if [[ ! -f "$cache" ]]; then
    error "No search results cached. Run 'search' first."
    return 1
  fi

  local result
  if [[ "$selector" =~ ^[0-9]+$ ]]; then
    # Select by number (1-indexed)
    local index=$((selector - 1))
    result=$(jq ".[$index]" "$cache")
  else
    # Select by name
    result=$(jq --arg n "$selector" '.[] | select(.name == $n)' "$cache")
  fi

  if [[ -z "$result" || "$result" == "null" ]]; then
    error "Skill not found in search results: $selector"
    return 1
  fi

  echo "$result"
}

# Check that API key is configured
_check_api_key() {
  if [[ -z "$SKILLSMP_API_KEY" ]]; then
    error "SKILLSMP_API_KEY environment variable is not set."
    echo ""
    echo "  Set your API key:"
    echo "    export SKILLSMP_API_KEY=\"sk_live_your_key_here\""
    echo ""
    echo "  Get a free API key at: https://skillsmp.com/docs/api"
    echo ""
    return 1
  fi
  return 0
}

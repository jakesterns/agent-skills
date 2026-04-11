#!/usr/bin/env bash
#
# categorize.sh — Auto-categorization engine for skills and references
#
# Scans a skill or reference and scores it against keyword rules in
# scripts/categorization-rules.json to determine the best subcategory.
#
# The scoring is deterministic and explainable — no LLM calls.
#
# Usage (sourced by install-skill.sh):
#   source scripts/lib/config.sh
#   source scripts/lib/categorize.sh
#   subcategory=$(categorize_skill "/path/to/staged/skill" "code-quality")

CATEGORIZATION_RULES="$REPO_ROOT/scripts/categorization-rules.json"

# Categorize a staged skill into a subcategory
# Returns empty string if no match or ambiguous
categorize_skill() {
  local staged_dir="$1"
  local category="$2"

  if [[ ! -f "$CATEGORIZATION_RULES" ]]; then
    echo ""
    return 0
  fi

  # Locate the skill file
  local skill_file=""
  if [[ -f "$staged_dir/skill.md" ]]; then
    skill_file="$staged_dir/skill.md"
  elif [[ -f "$staged_dir/SKILL.md" ]]; then
    skill_file="$staged_dir/SKILL.md"
  else
    echo ""
    return 0
  fi

  # Get rules for this category
  local subcats
  subcats=$(jq -r --arg c "$category" \
    '.categories[$c].subcategories // {} | keys[]' \
    "$CATEGORIZATION_RULES" 2>/dev/null || echo "")

  if [[ -z "$subcats" ]]; then
    echo ""
    return 0
  fi

  _score_and_pick "$skill_file" "$category" "categories"
}

# Categorize a staged reference into a subtopic
categorize_reference() {
  local staged_file="$1"
  local topic="$2"

  if [[ ! -f "$CATEGORIZATION_RULES" || ! -f "$staged_file" ]]; then
    echo ""
    return 0
  fi

  local subtopics
  subtopics=$(jq -r --arg t "$topic" \
    '.topics[$t].subtopics // {} | keys[]' \
    "$CATEGORIZATION_RULES" 2>/dev/null || echo "")

  if [[ -z "$subtopics" ]]; then
    echo ""
    return 0
  fi

  _score_and_pick "$staged_file" "$topic" "topics"
}

# Print the score table for a skill (used by --explain-category)
explain_categorization() {
  local staged_dir="$1"
  local category="$2"

  header "Categorization Analysis"
  step "Category: $category"

  local skill_file=""
  if [[ -f "$staged_dir/skill.md" ]]; then
    skill_file="$staged_dir/skill.md"
  elif [[ -f "$staged_dir/SKILL.md" ]]; then
    skill_file="$staged_dir/SKILL.md"
  else
    error "No skill file found in $staged_dir"
    return 1
  fi

  step "File: ${skill_file#$REPO_ROOT/}"
  echo ""

  _score_and_pick "$skill_file" "$category" "categories" "verbose"
}

# Internal scoring function
# Args: file, category_or_topic, "categories" or "topics", optional "verbose"
_score_and_pick() {
  local file="$1"
  local cat_name="$2"
  local rule_root="$3"
  local verbose="${4:-quiet}"

  # Extract scoring weights from rules file
  local w_tags w_name w_desc w_content min_margin
  w_tags=$(jq -r '.scoring.weight_tags // 5' "$CATEGORIZATION_RULES")
  w_name=$(jq -r '.scoring.weight_name // 3' "$CATEGORIZATION_RULES")
  w_desc=$(jq -r '.scoring.weight_desc // 2' "$CATEGORIZATION_RULES")
  w_content=$(jq -r '.scoring.weight_content // 1' "$CATEGORIZATION_RULES")
  min_margin=$(jq -r '.scoring.min_margin // 2' "$CATEGORIZATION_RULES")

  # Extract content from the file
  local fm body name_lc tags_lc desc_lc body_lc
  fm=$(sed -n '/^---$/,/^---$/p' "$file" | sed '1d;$d')
  body=$(sed -n '/^---$/,/^---$/d; p' "$file" | sed '/./,$!d' | head -c 4000)

  name_lc=$(echo "$fm" | grep -oP '^name:\s*\K.*' | head -1 | tr '[:upper:]' '[:lower:]')
  tags_lc=$(echo "$fm" | sed -n '/^tags:/,/^[a-z]/{ /^  - /{ s/^  - //p; } }' | tr '\n' ' ' | tr '[:upper:]' '[:lower:]')
  desc_lc=$(echo "$fm" | grep -oP '^description:\s*>?-?\s*\K.*' | head -1 | tr '[:upper:]' '[:lower:]')
  body_lc=$(echo "$body" | tr '[:upper:]' '[:lower:]')

  # Get all subcategories for this category/topic
  local subcat_keys
  subcat_keys=$(jq -r --arg c "$cat_name" --arg root "$rule_root" \
    'getpath([$root, $c, if $root == "categories" then "subcategories" else "subtopics" end]) // {} | keys[]' \
    "$CATEGORIZATION_RULES" 2>/dev/null || echo "")

  if [[ -z "$subcat_keys" ]]; then
    [[ "$verbose" == "verbose" ]] && warn "No rules defined for $cat_name"
    echo ""
    return 0
  fi

  # Score each subcategory and collect results
  local -a scores_list=()
  while IFS= read -r subcat; do
    [[ -z "$subcat" ]] && continue

    local rule_path
    if [[ "$rule_root" == "categories" ]]; then
      rule_path=".categories[\"$cat_name\"].subcategories[\"$subcat\"]"
    else
      rule_path=".topics[\"$cat_name\"].subtopics[\"$subcat\"]"
    fi

    # Get keyword arrays (default to empty)
    local tags_kw name_kw desc_kw content_kw
    tags_kw=$(jq -r "$rule_path.tags // [] | .[]" "$CATEGORIZATION_RULES" 2>/dev/null || echo "")
    name_kw=$(jq -r "$rule_path.name // [] | .[]" "$CATEGORIZATION_RULES" 2>/dev/null || echo "")
    desc_kw=$(jq -r "$rule_path.desc // [] | .[]" "$CATEGORIZATION_RULES" 2>/dev/null || echo "")
    content_kw=$(jq -r "$rule_path.content // [] | .[]" "$CATEGORIZATION_RULES" 2>/dev/null || echo "")

    # Count matches
    local tag_hits name_hits desc_hits content_hits
    tag_hits=$(_count_keyword_hits "$tags_lc" "$tags_kw")
    name_hits=$(_count_keyword_hits "$name_lc" "$name_kw")
    desc_hits=$(_count_keyword_hits "$desc_lc" "$desc_kw")
    content_hits=$(_count_keyword_hits "$body_lc" "$content_kw")

    # Compute weighted score
    local score=$((tag_hits * w_tags + name_hits * w_name + desc_hits * w_desc + content_hits * w_content))

    scores_list+=("$score|$subcat|tags=$tag_hits|name=$name_hits|desc=$desc_hits|content=$content_hits")

    if [[ "$verbose" == "verbose" ]]; then
      printf "  %-15s score=%-3d  (tags=%d name=%d desc=%d content=%d)\n" \
        "$subcat" "$score" "$tag_hits" "$name_hits" "$desc_hits" "$content_hits"
    fi
  done <<< "$subcat_keys"

  # Sort by score descending and pick the winner
  local sorted
  sorted=$(printf '%s\n' "${scores_list[@]}" | sort -t'|' -k1,1 -nr)

  local top_score top_name second_score
  top_score=$(echo "$sorted" | head -1 | cut -d'|' -f1)
  top_name=$(echo "$sorted" | head -1 | cut -d'|' -f2)
  second_score=$(echo "$sorted" | sed -n '2p' | cut -d'|' -f1)
  [[ -z "$second_score" ]] && second_score=0

  local margin=$((top_score - second_score))

  if [[ "$verbose" == "verbose" ]]; then
    echo ""
    if [[ $top_score -eq 0 ]]; then
      warn "No keyword matches — flat install (no subcategory)"
    elif [[ $margin -lt $min_margin ]]; then
      warn "Top score $top_score, second $second_score — margin $margin < $min_margin (ambiguous, flat install)"
    else
      info "Decision: $top_name (score $top_score, margin $margin)"
    fi
    echo ""
  fi

  # Return result
  if [[ $top_score -eq 0 ]] || [[ $margin -lt $min_margin ]]; then
    echo ""
  else
    echo "$top_name"
  fi
}

# Count how many keywords from a list appear in a haystack string
_count_keyword_hits() {
  local haystack="$1"
  local keywords="$2"
  local count=0

  if [[ -z "$keywords" || -z "$haystack" ]]; then
    echo 0
    return
  fi

  while IFS= read -r kw; do
    [[ -z "$kw" ]] && continue
    if [[ "$haystack" == *"$kw"* ]]; then
      count=$((count + 1))
    fi
  done <<< "$keywords"

  echo "$count"
}

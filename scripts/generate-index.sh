#!/usr/bin/env bash
#
# generate-index.sh
#
# Regenerates README index files from skills.json manifest.
# Updates:
#   - skills/README.md (category listing with skill counts)
#   - skills/<category>/README.md (skill listing within each category)
#
# Usage: ./scripts/generate-index.sh
# Prerequisites: jq

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$REPO_ROOT/skills.json"

GREEN='\033[0;32m'
NC='\033[0m'

info() { echo -e "${GREEN}[OK]${NC} $1"; }

# Check prerequisites
if [[ ! -f "$MANIFEST" ]]; then
  echo "Error: skills.json not found at $MANIFEST"
  exit 1
fi

if ! command -v jq &> /dev/null; then
  echo "Error: jq is required but not installed."
  exit 1
fi

echo "Generating index files from skills.json..."
echo ""

# Generate skills/README.md
SKILLS_README="$REPO_ROOT/skills/README.md"
CATEGORIES=$(jq -r '.categories[] | "\(.name)|\(.display_name)|\(.description)"' "$MANIFEST")

{
  echo "# Skills"
  echo ""
  echo "Executable agent skills organized by category. Each skill contains a \`skill.md\` file with YAML frontmatter metadata and provider-agnostic instructions that any compliant AI coding agent can execute."
  echo ""
  echo "## Categories"
  echo ""
  echo "| Category | Description | Skills |"
  echo "|---|---|---|"

  while IFS='|' read -r name display_name description; do
    count=$(jq -r --arg cat "$name" '[.skills[] | select(.category == $cat)] | length' "$MANIFEST")
    echo "| [$display_name]($name/) | $description | $count |"
  done <<< "$CATEGORIES"

  echo ""
  echo "## Conventions"
  echo ""
  echo "- Every skill lives in its own directory: \`skills/<category>/<skill-name>/\`"
  echo "- Every skill directory contains exactly one \`skill.md\`"
  echo "- Provider-specific adaptations go in an optional \`providers/\` subdirectory"
  echo "- Skill names are verb-oriented and kebab-case"
  echo "- See [CONTRIBUTING.md](../CONTRIBUTING.md) for the full frontmatter schema and naming rules"
} > "$SKILLS_README"

info "Generated skills/README.md"

# Generate category README files
while IFS='|' read -r name display_name description; do
  CATEGORY_DIR="$REPO_ROOT/skills/$name"
  CATEGORY_README="$CATEGORY_DIR/README.md"

  if [[ ! -d "$CATEGORY_DIR" ]]; then
    continue
  fi

  SKILLS_IN_CATEGORY=$(jq -r --arg cat "$name" '.skills[] | select(.category == $cat) | "\(.name)|\(.display_name)|\(.description)"' "$MANIFEST")

  {
    echo "# $display_name"
    echo ""
    echo "$description"
    echo ""
    echo "## Skills"
    echo ""

    if [[ -z "$SKILLS_IN_CATEGORY" ]]; then
      echo "*No skills added yet. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for how to add one.*"
    else
      echo "| Skill | Description |"
      echo "|---|---|"
      while IFS='|' read -r skill_name skill_display skill_desc; do
        echo "| [$skill_display]($skill_name/) | $skill_desc |"
      done <<< "$SKILLS_IN_CATEGORY"
    fi
  } > "$CATEGORY_README"

  info "Generated skills/$name/README.md"
done <<< "$CATEGORIES"

echo ""
echo -e "${GREEN}Index generation complete.${NC}"

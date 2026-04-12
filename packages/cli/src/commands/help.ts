export function runHelp(): void {
  console.log(`agent-skills — TypeScript CLI

USAGE:
  agent-skills <command> [options]

COMMANDS:
  search <query> [--source=<ids>]           Search marketplaces (skillsmp, vercel, anthropic, github)
  find <query> [--limit=N] [--type=...]     Semantic search over installed skills (Phase 7 RAG)
  list [--marketplace]                      List installed skills
  status                                    Show Skillfile entries with status markers
  lock                                      Generate Skillfile.lock from current state
  install --github <url> [opts]             Install a skill from a GitHub URL
  install --plugin <name@market> [opts]     Install via marketplace adapter (Phase 4b)
  install-reference <url> --topic=<topic>   Install a reference markdown file
  uninstall <name>                          Remove an installed skill
  uninstall-reference <name>                Remove an installed reference
  update [--all] [--force] [<name>]         Check for and apply skill updates
  restore [--force]                         Install all entries from Skillfile
  scan                                      Scan all installed skills for security issues
  help                                      Show this help

SEARCH OPTIONS:
  --source=<ids>                  Comma-separated adapter IDs to search
                                  (e.g. --source=anthropic,vercel)
                                  Defaults to all four adapters in parallel.
  --limit=<n>                     Max results per adapter (default: 25)

INSTALL OPTIONS (skills):
  --github <url>                  GitHub URL to fetch from
  --plugin <name@market>          Plugin identifier resolved through marketplace adapters
  --category=<name>               Target category (required)
  --subcategory=<name>            Explicit subcategory (skips auto-categorization)
  --no-auto-subcategory           Disable auto-categorization
  --providers=<a,b,c>             Provider list (default: all configured)
  --ref=<tag-or-sha>              Git ref to pin (default: HEAD)
  --force                         Override WARN scan results
  --skip-link                     Skip provider stub generation
  --create-category               Allow creating a new category
  --no-skillfile                  Don't record this install in Skillfile

INSTALL-REFERENCE OPTIONS:
  --topic=<topic>                 Target topic (required)
  --subtopic=<subtopic>           Optional subtopic for nested install
  --name=<filename>               Override the destination filename
  --ref=<tag-or-sha>              Git ref to pin (for GitHub sources)

FIND OPTIONS (Phase 7 — semantic retrieval):
  --limit=<n>                     Max results to return (default: 10)
  --type=skill|reference|any      Filter by record type (default: any)
  --min-score=<0..1>              Drop results below this cosine similarity
  --reindex                       Rebuild the index from skills.json before searching

LIBRARY:
  Library lives at \$AGENT_SKILLS_HOME or ~/.agent-skills/

ENVIRONMENT:
  AGENT_SKILLS_HOME              Override the library root directory
  GITHUB_TOKEN                   Optional — raises GitHub API rate limit
  SKILLSMP_API_KEY               Required for SkillsMP search (Phase 4b)
  OPENAI_API_KEY                 Optional — upgrades RAG to text-embedding-3-small (Phase 7)
  VOYAGE_API_KEY                 Optional — upgrades RAG to voyage-3 (highest quality)
`);
}

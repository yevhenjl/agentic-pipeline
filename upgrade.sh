#!/usr/bin/env bash
# Обновляет уже установленный пилот до набора skills v0.3:
# grill-me → grill-with-docs (+ domain-modeling), + to-tickets, + retro (+ writing-for-agents).
# Запускать из основной папки на ветке main после распаковки trading-lab-upgrade.zip.
set -euo pipefail

SKILLS_REPO="https://github.com/mattpocock/skills/tree/v1.3.2"
SKILLS_CLI="skills@1.10.0"
ADD=(grill-with-docs domain-modeling to-tickets retro writing-for-agents)

cd "$(dirname "$0")"
[ "$(git branch --show-current)" = "main" ] || { echo "Запусти из основной папки на ветке main" >&2; exit 1; }

if [ -d .claude/skills/grill-me ]; then
  echo "==> убираю grill-me"
  npx -y "$SKILLS_CLI" remove grill-me -y
fi

echo "==> ставлю ${ADD[*]}"
npx -y "$SKILLS_CLI" add "$SKILLS_REPO" -s "${ADD[@]}" -a claude-code -y --copy

chmod +x .ai/bin/task
mkdir -p docs/adr && touch docs/adr/.gitkeep

git add -A
git commit -q -m "chore(workflow): grill-with-docs, to-tickets, retro; tickets mode and /task-retro" \
  && echo "==> закоммичено в main" || echo "==> нечего коммитить"

cat <<'EOF'

Дальше в каждом открытом worktree задачи:
  git merge main
  и перезапусти claude (skills загружаются при старте сессии).
EOF

#!/usr/bin/env bash
# Ставит spec-kit и skills Мэтта Покока поверх файлов пилота. Повторный запуск безопасен.
set -euo pipefail

SPECKIT_REF="v1.4.7"
SKILLS_REPO="https://github.com/mattpocock/skills/tree/v1.3.2"
SKILLS_CLI="skills@1.10.0"
SKILLS=(grilling grill-with-docs domain-modeling code-review to-tickets retro writing-for-agents setup-matt-pocock-skills)

cd "$(dirname "$0")"

for bin in git uvx npx claude; do
  command -v "$bin" >/dev/null || { echo "Не найден $bin — установи и повтори." >&2; exit 1; }
done

need_node="$(head -1 .nvmrc | tr -d 'v ' | cut -d. -f1)"
have_node="$(node -p 'process.versions.node.split(".")[0]')"
[ "$have_node" -ge "$need_node" ] || { echo "Нужен Node.js $need_node+ (.nvmrc), а стоит $(node -v): nvm install && nvm use, затем повтори." >&2; exit 1; }

[ -d .git ] || git init -q -b main

echo "==> spec-kit ${SPECKIT_REF} (интеграция claude, команды только по /speckit-*)"
# Сохраняем наши файлы на случай, если --force их перезапишет.
backup="$(mktemp -d)"
cp -p CLAUDE.md .claude/settings.json "$backup"/ 2>/dev/null || true
uvx --from "git+https://github.com/github/spec-kit.git@${SPECKIT_REF}" \
  specify init --here --force --integration claude \
  --integration-options="--no-model-invocation" --script sh
cp -p "$backup"/CLAUDE.md CLAUDE.md
cp -p "$backup"/settings.json .claude/settings.json
rm -rf "$backup"

echo "==> mattpocock/skills: ${SKILLS[*]}"
npx -y "$SKILLS_CLI" add "$SKILLS_REPO" -s "${SKILLS[@]}" -a claude-code -y --copy

mkdir -p docs/adr specs
chmod +x .ai/bin/task
cp .claude/skills/setup-matt-pocock-skills/domain.md docs/agents/domain.md

git add -A
git commit -q -m "chore: bootstrap AI SDLC v2 pilot (spec-kit ${SPECKIT_REF}, mattpocock/skills v1.3.2)" \
  && echo "==> Закоммичено в main" || echo "==> Нечего коммитить"

cat <<'EOF'

Дальше (в этой папке):
  claude
  /speckit-constitution @.ai/constitution-input.md
Проверь constitution.md, закоммить, затем открой README.md → «Первая задача».
EOF

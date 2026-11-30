#!/usr/bin/env bash
set -euo pipefail

mirror_dir="${MAGICMIRROR_DIR:-$HOME/MagicMirror}"
module_dir="$mirror_dir/modules/MMM-Jeepaccess"
config_file="$mirror_dir/config/config.js"
branch="jeepaccess-tire-alerts"
pm2_app="${1:-}"

if (( $# > 1 )); then
  printf 'Usage: bash update-mirror.sh [pm2-app-name]\n' >&2
  exit 2
fi

if [[ ! -d "$module_dir/.git" ]]; then
  printf 'Jeep module Git checkout missing at %s\n' "$module_dir" >&2
  exit 1
fi

if [[ -n "$(git -C "$module_dir" status --porcelain)" ]]; then
  printf 'Save or commit local Jeep module changes before updating.\n' >&2
  exit 1
fi

node --check "$config_file"
if [[ -n "$pm2_app" ]]; then
  pm2 describe "$pm2_app" >/dev/null
fi

git -C "$module_dir" fetch origin "refs/heads/$branch"
target="$(git -C "$module_dir" rev-parse FETCH_HEAD)"
if git -C "$module_dir" show-ref --verify --quiet "refs/heads/$branch"; then
  git -C "$module_dir" merge-base --is-ancestor "$branch" "$target" || {
    printf 'Local %s has commits outside the published branch.\n' "$branch" >&2
    exit 1
  }
  git -C "$module_dir" switch "$branch"
  git -C "$module_dir" merge --ff-only "$target"
else
  git -C "$module_dir" switch -c "$branch" "$target"
fi

printf 'Jeep module updated to %s.\n' "$(git -C "$module_dir" rev-parse --short HEAD)"
if [[ -n "$pm2_app" ]]; then
  pm2 restart "$pm2_app"
else
  printf 'Restart MagicMirror using your usual method to load the update.\n'
fi

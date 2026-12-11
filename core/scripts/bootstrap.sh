#!/usr/bin/env bash

# A cmd-*.sh reads nothing from its stdin, and ddev's `docker exec -i` waits for ever on a stdin pipe that stays
# open: run from a shell whose stdin is one (a CI step, an AI agent's background shell), a build hung with no
# output at its first `ddev composer create-project` (#489). The dashboard closes stdin for every command it
# starts; a run from anywhere else gets the same here. A terminal is left as it is, and WORKSPACE_KEEP_STDIN=1
# keeps a pipe for a script that does read one.
if [ ! -t 0 ] && [ -z "${WORKSPACE_KEEP_STDIN:-}" ] ; then exec < /dev/null ; fi

current_path=$(pwd);
user_name="$USER";

# Where this tooling comes from, and where a proposed change is filed. Captured HERE, before
# settings.yml is parsed: parse_yaml would overwrite an exported override with the file's value,
# and an export is meant to win for a one-off run.
_env_workspace_repo="${WORKSPACE_REPO}";
_env_workspace_repo_ref="${WORKSPACE_REPO_REF}";
_env_ai_items_repo="${AI_ITEMS_REPO}";
_env_ai_items_ref="${AI_ITEMS_REF}";

# These were WEBSHIP_WORKSPACE_* until the rename. Anyone still exporting the old names meant them
# as an override, so honour them rather than silently ignoring the override and picking the
# checkout instead.
WORKSPACE_ROOT="${WORKSPACE_ROOT:-${WEBSHIP_WORKSPACE_ROOT}}";
WORKSPACE_PATH="${WORKSPACE_PATH:-${WEBSHIP_WORKSPACE_PATH}}";
WORKSPACE_SCRIPTS="${WORKSPACE_SCRIPTS:-${WEBSHIP_WORKSPACE_SCRIPTS}}";
WORKSPACE_CONFIG="${WORKSPACE_CONFIG:-${WEBSHIP_WORKSPACE_CONFIG}}";

# Locate the workspace from this file, so a fresh clone works with no setup:
# core/scripts/bootstrap.sh -> core/scripts -> core -> the workspace root.
# Exported WORKSPACE_* variables still win, for a workspace kept
# somewhere other than the checkout that is running.
WORKSPACE_SCRIPTS="${WORKSPACE_SCRIPTS:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}";
WORKSPACE_PATH="${WORKSPACE_PATH:-$(dirname "${WORKSPACE_SCRIPTS}")}";
WORKSPACE_ROOT="${WORKSPACE_ROOT:-$(dirname "${WORKSPACE_PATH}")}";
WORKSPACE_CONFIG="${WORKSPACE_CONFIG:-${WORKSPACE_PATH}/config}";
export WORKSPACE_ROOT WORKSPACE_PATH WORKSPACE_SCRIPTS WORKSPACE_CONFIG ;

# Include Bootstrap libraries.
source ${WORKSPACE_SCRIPTS}/bootstrap-libraries.sh || exit 1 ;

# Include Bootstrap functions.
source ${WORKSPACE_SCRIPTS}/bootstrap-functions.sh || exit 1 ;

# Load settings.
eval $(parse_yaml ${WORKSPACE_CONFIG}/settings.yml);

# The product's name (settings.yml brand.name, one string or one per language: its English one),
# for what the scripts print and the prompts they write (#1120).
WORKSPACE_BRAND="${brand_name_en:-${brand_name:-Webship Workspace}}";
# Written on one line, { en: Acme Workspace, ar: ... }: its en value.
if [[ "${WORKSPACE_BRAND}" == "{"* ]] ; then
  WORKSPACE_BRAND="$(printf '%s' "${WORKSPACE_BRAND}" | sed -nE 's/.*[{,][[:space:]]*en:[[:space:]]*"?([^",}]+)"?.*/\1/p' | sed 's/[[:space:]]*$//')";
  WORKSPACE_BRAND="${WORKSPACE_BRAND:-Webship Workspace}";
fi

# The settings files installed plugins own (core/config/plugin.<name>.settings.yml), as
# plugin_<name>_<key> variables, so a plugin's bash hooks read the same values the dashboard does.
for plugin_settings_file in "${WORKSPACE_CONFIG}"/plugin.*.settings.yml ; do
  [ -f "${plugin_settings_file}" ] || continue ;
  plugin_settings_name="$(basename "${plugin_settings_file}" .settings.yml)";
  plugin_settings_name="${plugin_settings_name#plugin.}";
  eval $(parse_yaml "${plugin_settings_file}" "plugin_${plugin_settings_name//-/_}_");
done
unset plugin_settings_file plugin_settings_name ;

# settings.yml carries no paths: they follow the checkout, for whoever is running
# it. Set root/path/scripts/config/backups there only to override that.
root="${root:-${WORKSPACE_ROOT}}";
path="${path:-${WORKSPACE_PATH}}";
scripts="${scripts:-${WORKSPACE_SCRIPTS}}";
config="${config:-${WORKSPACE_CONFIG}}";
backups="${backups:-${root}/backups}";

# The tooling repository, from sources.tooling in settings.yml. The commands tooling compares
# against it, pulls from it, and proposes back to it.
WORKSPACE_REPO="${_env_workspace_repo:-${sources_tooling_repo:-webship/workspace}}";
WORKSPACE_REPO_REF="${_env_workspace_repo_ref:-${sources_tooling_ref:-1.0.x}}";

# The shared AI agents, skills and prompts come from their own repository, and go back to it the
# same way commands go back to the tooling one.
AI_ITEMS_REPO="${_env_ai_items_repo:-${sources_ai_items_repo:-webship/ai-agents}}";
AI_ITEMS_REF="${_env_ai_items_ref:-${sources_ai_items_ref:-main}}";
export WORKSPACE_REPO WORKSPACE_REPO_REF AI_ITEMS_REPO AI_ITEMS_REF ;

# The backups folder is the one directory that is not in the checkout.
mkdir -p "${backups}" 2>/dev/null ;

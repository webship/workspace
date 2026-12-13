#!/usr/bin/env bash
## Plugins of the Webship Workspace dashboard: require, activate, install, configure.
##
##   bash core/scripts/plugins.sh --list                       what is installed, activated, placed
##   bash core/scripts/plugins.sh --require <npm spec>         npm install into the dashboard
##                                                             (github:webship/workspace-upsun, a tarball, a path)
##   bash core/scripts/plugins.sh --activate <name>            plugins.<name>.enabled: true in settings.yml
##   bash core/scripts/plugins.sh --install <name>             place what its manifest names in the workspace
##   bash core/scripts/plugins.sh --configure <name>           its own settings file, created from the template
##   bash core/scripts/plugins.sh --deactivate <name>          enabled: false (the files stay)
##   bash core/scripts/plugins.sh --uninstall <name>           remove what --install placed
##   bash core/scripts/plugins.sh --remove <name>              after --uninstall: the package out of the dashboard
##                                                             (npm uninstall) and plugins.<name> out of settings.yml
##   bash core/scripts/plugins.sh --check [<name>]             the commands the core and the plugins need on this
##                                                             machine: found, with the version, or missing, with
##                                                             how to install it (nothing is installed for you)
##   bash core/scripts/plugins.sh --restart                    restart the dashboard app, so it loads the change
##   bash core/scripts/plugins.sh --template <name|file|url|npm spec> [--dry-run]
##                                                             a workspace template: check it, say what changes, then
##                                                             require/activate/install its plugins and write its settings
##                                                             (core/workspace-app/TEMPLATES.md). Again: nothing changes.
##   bash core/scripts/plugins.sh --template-list              the templates core/config/templates.yml offers, by name
##   bash core/scripts/plugins.sh --template-export [<file>]   this workspace as a template (stdout, or the file)
##
## A plugin may need another plugin (its manifest's `needs`: a sites folder for a builder, the AI Agents
## folder for its agents). --require says what it needs; --activate and --install stop, with the exact
## commands, until the workspace has it. Add --with-needs to any of the three and what is missing is
## required, activated and installed first, in the same run. --deactivate and --uninstall refuse while
## another plugin in use needs this one. --list shows each plugin's needs and whether they are met.
##
## A plugin is a node package with a `workspacePlugin` manifest in its package.json, kept in its
## own repository (github.com/webship/workspace-<name>). The four steps are what it takes to turn a
## feature on; --list shows which step a plugin is at. --install is idempotent and says when the
## dashboard container needs `ddev restart` (a compose file or host mount it brought).

set -u
WORKSPACE_SCRIPTS="${WORKSPACE_SCRIPTS:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}";
WORKSPACE_ROOT="${WORKSPACE_ROOT:-$(cd "${WORKSPACE_SCRIPTS}/../.." && pwd)}";
# The dashboard app lives beside these scripts (not necessarily under WORKSPACE_ROOT: a test points the
# root at a temporary tree while the code stays here).
APP="$(cd "${WORKSPACE_SCRIPTS}/../workspace-app" && pwd)";
SETTINGS="${WORKSPACE_ROOT}/core/config/settings.yml";

# A path as the dashboard shows it, ~/workspace/... and not /home/<user>/workspace/...: the home part differs
# between machines and holds the user's name (#673).
tilde() { case "$1" in "${HOME:-/nonexistent}") printf '~' ;; "${HOME:-/nonexistent}"/*) printf '~%s' "${1#"${HOME}"}" ;; *) printf '%s' "$1" ;; esac ; }
usage() { awk 'NR > 1 && !/^##/ { exit } NR > 1 { sub(/^## ?/, ""); print }' "${BASH_SOURCE[0]}"; }

# Inside the dashboard container the app runs supervised; on the host there is nothing to restart but
# the container's process, reached through docker.
restart_app() {
  # A test drives these verbs against a temporary tree; it must never restart the dashboard that serves.
  [ -n "${WORKSPACE_PLUGINS_NO_RESTART:-}" ] && return 0 ;
  # A dashboard on Docker Compose or Kubernetes (core/docker, core/k8s: webship/workspace#694) runs from the
  # Workspace's own image, whose entrypoint keeps `node server.js` running: ending that one process restarts the
  # dashboard, and the container, with the screen sessions in it, stays.
  if [ -n "${WEBSHIP_DASHBOARD_PIDFILE:-}" ] && [ -f "${WEBSHIP_DASHBOARD_PIDFILE}" ] ; then
    # Inside that container: only when it serves this workspace, as below.
    if [ "${WORKSPACE_ROOT}" -ef "${WEBSHIP_DASHBOARD_ROOT:-/nonexistent}" ] ; then
      kill -TERM "$(cat "${WEBSHIP_DASHBOARD_PIDFILE}")" 2> /dev/null && echo "workspace-app: stopped" && echo "workspace-app: started" ;
    else
      echo "The dashboard that is running serves another workspace, so it was not restarted; this one loads the change when its own dashboard starts." ;
    fi
    return 0 ;
  fi
  local end_it='kill -TERM "$(cat "${WEBSHIP_DASHBOARD_PIDFILE:-/tmp/webship-dashboard.pid}")"' ;
  if [ -f "${WORKSPACE_ROOT}/core/docker/.env" ] ; then
    # From the host, a dashboard on Docker Compose: the container of this workspace's own compose project.
    local cid ;
    cid="$(cd "${WORKSPACE_ROOT}/core/docker" && docker compose ps -q --status running dashboard 2> /dev/null | head -1)" ;
    if [ -z "${cid}" ] ; then
      echo "The dashboard is not running; it will load the change when it starts." ;
    else
      docker exec "${cid}" sh -c "${end_it}" 2> /dev/null && echo "workspace-app: stopped" && echo "workspace-app: started" \
        || echo "The dashboard is not running; it will load the change when it starts." ;
    fi
    return 0 ;
  fi
  if [ -f "${WORKSPACE_ROOT}/core/k8s/values.local.yaml" ] ; then
    # From the host, a dashboard on Kubernetes: the pod of the release the init recorded.
    local values="${WORKSPACE_ROOT}/core/k8s/values.local.yaml" kctx kns krel ;
    kctx="$(sed -n 's/^  context: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p' "${values}" | head -1)" ;
    kns="$(sed -n 's/^  namespace: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p' "${values}" | head -1)" ;
    krel="$(sed -n 's/^  release: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p' "${values}" | head -1)" ;
    kubectl --context "${kctx}" -n "${kns}" exec "deploy/${krel}" -- sh -c "${end_it}" > /dev/null 2>&1 && echo "workspace-app: stopped" && echo "workspace-app: started" \
      || echo "The dashboard is not running; it will load the change when it starts." ;
    return 0 ;
  fi
  if command -v supervisorctl > /dev/null 2>&1 && supervisorctl status webextradaemons:workspace-app > /dev/null 2>&1 ; then
    # Inside a dashboard's container. It mounts the whole workspace tree, so a step can be run here for
    # another tree under it (a throwaway one in test/ or sandboxes/): restart only when this workspace's
    # dashboard folder is the one the container runs from, as the host side checks the mounts (#629).
    if [ "${WORKSPACE_ROOT}/core/workspace-app" -ef "${DDEV_APPROOT:-/var/www/html}" ] ; then
      supervisorctl restart webextradaemons:workspace-app ;
    else
      echo "The dashboard that is running serves another workspace, so it was not restarted; this one loads the change when its own dashboard starts." ;
    fi
  elif command -v docker > /dev/null 2>&1 ; then
    # The container is named after the DDEV project, not after the workspace: on a machine with two
    # workspaces the one that is up may be serving the other tree. It is restarted only when it has
    # THIS workspace mounted; restarting another workspace's dashboard would orphan what it is running.
    # A second workspace's dashboard has its own project name (ddev config --project-name, as
    # settings.yml says to), so its container is ddev-<that name>-web, not ddev-workspace-web (#408).
    local mounts project config ;
    config="${WORKSPACE_ROOT}/core/workspace-app/.ddev/config.yaml" ;
    [ -f "${config}" ] || config="${APP}/.ddev/config.yaml" ;
    project="$(sed -n 's/^name:[[:space:]]*//p' "${config}" 2> /dev/null | head -1 | tr -d "\"' \r")" ;
    mounts="$(docker inspect "ddev-${project:-workspace}-web" --format '{{range .Mounts}}{{println .Source}}{{end}}' 2>/dev/null)" ;
    if [ -z "${mounts}" ] ; then
      echo "The dashboard is not running; it will load the change when it starts." ;
    elif ! echo "${mounts}" | grep -qxF -e "${WORKSPACE_ROOT}" -e "$(cd "${WORKSPACE_ROOT}" 2>/dev/null && pwd -P)" ; then
      echo "The dashboard that is running serves another workspace, so it was not restarted; this one loads the change when its own dashboard starts." ;
    else
      docker exec "ddev-${project:-workspace}-web" supervisorctl restart webextradaemons:workspace-app 2>/dev/null \
        || echo "The dashboard is not running; it will load the change when it starts." ;
    fi
  fi
}

# One settings.yml edit, through the same code the Settings page uses, so comments survive.
set_plugin_setting() {
  local name="$1" key="$2" value="$3" ;
  ( cd "${APP}" && node -e '
    const [name, key, value] = process.argv.slice(1);
    const { upsertSettingsValue } = require("./settings-file");
    upsertSettingsValue("settings.yml", `plugins.${name}.${key}`, value === "true" ? true : value === "false" ? false : value);
  ' "${name}" "${key}" "${value}" ) ;
}

# What a plugin is, asked of core/workspace-app/plugin-manifest.mts as a command (its subcommands are listed at its top).
plugin_module() { ( cd "${APP}" && node plugin-manifest.mts module "$1" 2>/dev/null ) ; }
plugin_known()  { ( cd "${APP}" && node plugin-manifest.mts "$1" > /dev/null 2>&1 ) ; }
# A name this workspace has something of: a plugin the dashboard can see, or one whose package is gone
# while settings.yml or the install record still name it (that one can still be turned off and taken out).
plugin_here() {
  plugin_known "$1" && return 0 ;
  ( cd "${APP}" && node -e '
    const name = process.argv[1];
    const has = (o) => !!o && Object.prototype.hasOwnProperty.call(o, name);
    let recorded = false;
    try { recorded = has(require("js-yaml").load(require("fs").readFileSync(require("./plugin-install").RECORD, "utf8"))); } catch (_) { /* no record yet */ }
    process.exit(recorded || has(require("./workspaces").loadSettings().plugins) ? 0 : 1);
  ' "$1" 2>/dev/null ) ;
}
# The settings files a plugin has, one per line: its own (the manifest's settingsFile, or
# plugin.<name>.settings.yml when it only names a template) and, for a plugin that is a workspace folder,
# the folder's (workspace.<key>.settings.yml).
settings_files_of() { ( cd "${APP}" && node plugin-manifest.mts settings-files "$1" 2>/dev/null ) ; }
no_such_plugin() { echo "No plugin named '$1' is here: nothing was changed. --list shows the plugins of this workspace." ; }
# A plugin that IS a workspace folder names it in its manifest (workspace.key); activating it puts the
# key on settings.yml's workspaces list (the dashboard's order), deactivating takes it off.
plugin_workspace_key() { ( cd "${APP}" && node plugin-manifest.mts workspace-key "$1" 2>/dev/null ) ; }
set_workspaces_list() {
  local verb="$1" key="$2" ;
  [ -n "${key}" ] || return 0 ;
  ( cd "${APP}" && node -e '
    const [verb, key] = process.argv.slice(1);
    const { upsertSettingsList } = require("./settings-file");
    const { loadSettings } = require("./workspaces");
    const now = (loadSettings().workspaces || []).map(String);
    const next = verb === "add" ? (now.includes(key) ? now : [...now, key]) : now.filter((k) => k !== key);
    if (next.join(",") !== now.join(",")) upsertSettingsList("settings.yml", "workspaces", next);
    process.stdout.write(verb === "add" ? (now.includes(key) ? "" : `Workspace ${key} added to the workspaces list.\n`) : (now.includes(key) ? `Workspace ${key} taken off the workspaces list (the folder and its settings stay).\n` : ""));
  ' "${verb}" "${key}" ) ;
}

# ── What a plugin needs from another plugin (core/workspace-app/plugin-needs.mts) ────────────────────
SELF="${BASH_SOURCE[0]}";
needs_lines()   { ( cd "${APP}" && node plugin-needs.mts lines "$1" 2>/dev/null ) ; }
needs_say()     { ( cd "${APP}" && node plugin-needs.mts say "$1" 2>/dev/null ) ; }
needed_by()     { ( cd "${APP}" && node plugin-needs.mts dependents "$1" 2>/dev/null ) ; }
plugin_names()  { ( cd "${APP}" && node plugin-manifest.mts 2>/dev/null | cut -f1 | sort ) ; }
# Is the plugin turned on here: plugins.<name>.enabled is true in settings.yml (plugin-needs.mts state().active)?
plugin_active() { ( cd "${APP}" && node plugin-needs.mts active "$1" 2>/dev/null ) ; }

# The same script for a plugin this one needs: never a restart of its own (the outer run does one), and
# the chain of names that led here, so a cycle found after a package was fetched stops instead of looping.
sub() { WORKSPACE_PLUGINS_NEEDS_CHAIN="${WORKSPACE_PLUGINS_NEEDS_CHAIN:-} ${name}" WORKSPACE_PLUGINS_NO_RESTART=1 bash "${SELF}" "$@" ; }

# Bring one needed plugin all the way: required, activated, installed (and what IT needs, first).
ensure_plugin() {
  local need="$1" spec="$2" ;
  case " ${WORKSPACE_PLUGINS_NEEDS_CHAIN:-} ${name} " in
    *" ${need} "*) echo "A cycle of needs:${WORKSPACE_PLUGINS_NEEDS_CHAIN:-} ${name} → ${need}. None of them can be added before the other; fix the manifests." ; return 1 ;;
  esac
  if ! plugin_known "${need}" ; then
    echo "→ ${name} needs ${need}: requiring ${spec}" ;
    sub --require "${spec}" > /dev/null 2>&1 ;
    plugin_known "${need}" || { echo "${name} needs '${need}', and ${spec} could not be required as a plugin of that name (unknown plugin, or no network)." ; return 1 ; } ;
  fi
  echo "→ ${name} needs ${need}: activating and installing it" ;
  sub --activate "${need}" --with-needs | sed 's/^/    /' ; [ "${PIPESTATUS[0]}" -eq 0 ] || return 1 ;
  # The list of what it placed is in plugins.installed.yml; here, the count and whatever else it said.
  sub --install "${need}" --with-needs | awk '/^ *placed /{n++; next} {print "    " $0} END{if (n) print "    placed " n " file(s)"}' ; [ "${PIPESTATUS[0]}" -eq 0 ] || return 1 ;
  added_needs="${added_needs} ${need}" ;
}

# Before an activate or an install of ${name}: 0 when its needs are met (or were added), 1 with the
# reason and the exact commands when they are not. $1 is the verb and $2 its past form, for the wording.
resolve_needs() {
  local doing="$1" done="$2" lines unmet problems answer pick state have spec rest ;
  lines="$(needs_lines "${name}")" ;
  problems="$(echo "${lines}" | grep '^PROBLEM ' | sed 's/^PROBLEM /  /')" ;
  if [ -n "${problems}" ] ; then
    echo "${name} cannot be ${done}: its manifest's needs are wrong." ; echo "${problems}" ; return 1 ;
  fi
  unmet="$(echo "${lines}" | grep '^NEED ' | awk '$3 == "unmet"')" ;
  [ -n "${unmet}" ] || return 0 ;
  echo "${name} needs what this workspace does not have yet:" ;
  needs_say "${name}" | grep ' needs ' | grep 'not here' | sed "s/^  ${name} needs /  /" ;
  if [ -z "${with_needs}" ] && [ -t 0 ] && [ -t 1 ] ; then
    printf 'Add %s now (require, activate, install)? [y/N] ' "$(echo "${unmet}" | awk '{print $2}' | paste -sd, - | sed 's/,/, /g')" ;
    read -r answer ;
    case "${answer}" in y|Y|yes|YES) with_needs=1 ;; esac
  fi
  if [ -z "${with_needs}" ] ; then
    echo "Nothing was changed: ${name} was not ${done}. Add what it needs first:" ;
    while read -r _ pick state have spec rest ; do
      [ "${have}" = "missing" ] && echo "  bash core/scripts/plugins.sh --require ${spec}" ;
      echo "  bash core/scripts/plugins.sh --activate ${pick}" ;
      echo "  bash core/scripts/plugins.sh --install ${pick}" ;
    done <<< "${unmet}" ;
    echo "or all of it in one run:" ;
    echo "  bash core/scripts/plugins.sh --${doing} ${name} --with-needs" ;
    return 1 ;
  fi
  while read -r _ pick state have spec rest ; do
    ensure_plugin "${pick}" "${spec}" || {
      echo "Stopped: ${name} was not ${done}.${added_needs:+ Added before the stop:${added_needs} (each one complete on its own).}" ;
      return 1 ;
    } ;
  done <<< "${unmet}" ;
  return 0 ;
}

# The commands ${name} needs on this machine that are missing, said before a step starts. It never
# stops the step: a command is installed outside the workspace, and the plugin's files can be placed first.
say_missing_commands() {
  local missing ;
  missing="$( cd "${APP}" && node command-check.js "${name}" --missing 2>/dev/null )" ;
  [ -n "${missing}" ] || return 0 ;
  echo "Commands ${name} uses that are not on this machine (nothing is installed for you):" ;
  echo "${missing}" ;
}

# Who needs ${name} and would be left without: the refusal of a deactivate or an uninstall.
refuse_if_needed() {
  local doing="$1" who ;
  who="$(needed_by "${name}")" ;
  [ -n "${who}" ] || return 0 ;
  echo "${name} cannot be ${doing}: another plugin in use needs it." ;
  echo "${who}" | awk -F'\t' -v n="${name}" '{ printf "  %s needs %s, and %s is the only one here\n", $1, $2, n }' ;
  echo "Nothing was changed. Take those off first:" ;
  echo "${who}" | cut -f1 | sort -u | sed 's|^|  bash core/scripts/plugins.sh --uninstall |' ;
  return 1 ;
}

verb="${1:-}"; name=""; with_needs=""; added_needs=""; dry_run="";
for arg in "${@:2}" ; do
  case "${arg}" in
    --with-needs) with_needs=1 ;;
    --dry-run) dry_run=1 ;;
    *) [ -z "${name}" ] && name="${arg}" ;;
  esac
done
# A plugin is named by its manifest, and that is not always the last word of its package
# (@webship.co/workspace-google-drive is the plugin google-drive-sync). The catalogue and --require speak
# of packages, so every other step takes the package's short name too and says which plugin it is.
plugin_of_package() { ( cd "${APP}" && node plugin-manifest.mts of-package "$1" 2>/dev/null ) ; }
case "${verb}" in
  --activate|--install|--configure|--deactivate|--uninstall|--remove|--check)
    if [ -n "${name}" ] && ! plugin_known "${name}" ; then
      by_package="$(plugin_of_package "${name}")" ;
      if [ -n "${by_package}" ] ; then
        echo "→ '${name}' is the package of the plugin ${by_package}" ; name="${by_package}" ;
      fi
    fi ;;
esac
case "${verb}" in
  -h|--help|'') usage ; exit 0 ;;

  --list)
    echo "Plugins the dashboard can see (core/workspace-app), and the step each is at:" ;
    ( cd "${APP}" && node -e '
      const { rows, STEPS } = require("./plugins-page");
      for (const p of rows()) {
        const step = p.step >= 3 ? "ready" : `${STEPS[p.step]} · next: ${["activate", "install", "configure"][p.step]}`;
        const missing = p.placed.missing && p.placed.missing.length ? ` (missing ${p.placed.missing.length} placed file(s): --install again)` : "";
        console.log(`  ${p.name.padEnd(18)} ${(p.module || p.spec || "-").padEnd(36)} ${(p.version || "").padEnd(8)} ${step}${missing}`);
        if (p.needsLine) console.log(`  ${"".padEnd(18)} ${p.needsLine}`);
        if (p.neededBy.length) console.log(`  ${"".padEnd(18)} needed by: ${p.neededBy.join(", ")}`);
      }
    ' ) ;;

  --check)
    # Everything (the core and every plugin package), or one plugin. Exit 1 when a needed command is missing.
    ( cd "${APP}" && node command-check.js "${name:-all}" ) ; exit $? ;;

  --require)
    [ -n "${name}" ] || { echo "Which package? e.g. --require github:webship/workspace-upsun" ; exit 1 ; } ;
    # A bare name is a plugin's short name, never an npm package of that name: `--require dev` means
    # @webship.co/workspace-dev (what `webship-workspace plugin require dev` does), not the unrelated
    # package "dev". A scope, a source (github:, a URL, a path) or a tarball (it has a dot) is taken as written.
    # The same with a version or a tag after it: `dev@1.0.9`, `dev@latest`.
    if [[ "${name}" =~ ^[a-z0-9][a-z0-9-]*(@[A-Za-z0-9.^~*-]+)?$ ]] ; then
      echo "→ '${name}' is a plugin's short name: @webship.co/workspace-${name}" ; name="@webship.co/workspace-${name}" ;
    fi
    echo "→ npm install ${name} (core/workspace-app)" ;
    # The plugin repositories are private: let git borrow the gh CLI's login for github.com, the way
    # the commands tooling does, so a github: spec resolves without a token in the environment.
    if command -v gh > /dev/null 2>&1 && gh api user --jq .login > /dev/null 2>&1 ; then
      export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="credential.https://github.com.helper" GIT_CONFIG_VALUE_0="!gh auth git-credential" ;
    fi
    # How the versions installed now shipped what they placed, noted before npm replaces one: an install can
    # then tell a file a person changed from the old version's copy, and keep the change (#404).
    ( cd "${APP}" && node plugin-install.js remember > /dev/null 2>&1 ) ;
    before="$(plugin_names)" ;
    # npm's own words go by as they are, except "no such package": that wall of 404 lines is one fact,
    # said once, with where the names that do exist are listed.
    npm_err="$(mktemp)" ;
    if ! ( cd "${APP}" && npm install --no-audit --no-fund "${name}" 2> "${npm_err}" ) ; then
      if grep -qE 'E404|404 Not Found|npm error 404' "${npm_err}" ; then
        echo "Not added: there is no package ${name} to fetch (npm answered 404: not published, or the name is not a plugin's)." ;
        echo "Nothing was changed. The plugins that can be added: webship-workspace catalog  (or Settings → Add a plugin)." ;
      else
        cat "${npm_err}" >&2 ;
        echo "Not added: npm could not install ${name}. Nothing was activated or placed." ;
      fi
      rm -f "${npm_err}" ; exit 1 ;
    fi
    cat "${npm_err}" >&2 ; rm -f "${npm_err}" ;
    # The packages the plugins share (a family's base, such as workspace-hosting): npm keeps the copy its lock file
    # holds while it still fits, so the plugin just added or updated would go on running its base's old code (#650).
    shared="$( cd "${APP}" && node shared-packages.mts 2> /dev/null )" ;
    if [ -n "${shared}" ] ; then
      echo "→ npm update ${shared} (what the plugins share, to the newest that fits)" ;
      ( cd "${APP}" && npm update --no-audit --no-fund ${shared} > /dev/null 2>&1 ) \
        || echo "  npm could not update them now; the plugins keep the versions they have." ;
    fi
    # What this package brought, and what each of those plugins needs from the workspace.
    fresh="$(comm -13 <(echo "${before}") <(plugin_names))" ;
    spec_given="${name}" ;
    for name in ${fresh} ; do
      lines="$(needs_lines "${name}")" ;
      [ -n "${lines}" ] || { say_missing_commands ; continue ; } ;
      echo "${name} declares:" ; needs_say "${name}" ; say_missing_commands ;
      # With --with-needs the packages it needs are fetched too (from the same source); they are
      # activated and installed when this plugin is: --activate ${name} --with-needs.
      if [ -n "${with_needs}" ] ; then
        while read -r kind pick state have spec rest ; do
          [ "${kind}" = "NEED" ] && [ "${have}" = "missing" ] || continue ;
          case " ${WORKSPACE_PLUGINS_NEEDS_CHAIN:-} ${name} " in *" ${pick} "*) continue ;; esac
          echo "→ ${name} needs ${pick}: requiring ${spec}" ;
          sub --require "${spec}" --with-needs > /dev/null 2>&1 ;
          plugin_known "${pick}" || echo "  ${spec} could not be required as a plugin named '${pick}' (unknown plugin, or no network)." ;
        done <<< "${lines}" ;
      elif echo "${lines}" | awk '$1 == "NEED" && $3 == "unmet"' | grep -q . ; then
        echo "  --activate ${name} --with-needs adds what is not here, in the same run." ;
      fi
    done
    name="${spec_given}" ;
    # The plugin this package is, by the name the next steps take: the one that just came, or the one
    # the package already was.
    came="$(echo ${fresh})" ;
    [ -n "${came}" ] || came="$(plugin_of_package "${spec_given}")" ;
    if [ -n "${came}" ] && [ "${came}" = "${came% *}" ] ; then
      echo "Required. Next: --activate ${came}." ;
    else
      echo "Required. Next: --activate <name> (the name is the manifest's: --list shows it)." ;
    fi ;;

  --activate)
    [ -n "${name}" ] || { echo "Which plugin? --list shows them." ; exit 1 ; } ;
    plugin_known "${name}" || { echo "No plugin named '${name}' is installed in the dashboard. --require it first." ; exit 1 ; } ;
    resolve_needs activate activated || exit 1 ;
    module="$(plugin_module "${name}")" ;
    set_plugin_setting "${name}" enabled true ;
    [ -n "${module}" ] && set_plugin_setting "${name}" module "${module}" ;
    set_workspaces_list add "$(plugin_workspace_key "${name}")" ;
    # A folder that is a workspace from now on gets what the installed plugins place in folders.
    [ -n "$(plugin_workspace_key "${name}")" ] && ( cd "${APP}" && node plugin-install.js reach "${name}" 2>/dev/null ) ;
    echo "Activated: plugins.${name} in core/config/settings.yml. Next: --install ${name}." ;
    # What was added on the way is code the dashboard has not loaded yet.
    [ -n "${added_needs}" ] && restart_app ;
    true ;;

  --deactivate)
    [ -n "${name}" ] || { echo "Which plugin?" ; exit 1 ; } ;
    plugin_here "${name}" || { no_such_plugin "${name}" ; exit 1 ; } ;
    refuse_if_needed deactivated || exit 1 ;
    set_plugin_setting "${name}" enabled false ;
    set_workspaces_list remove "$(plugin_workspace_key "${name}")" ;
    # A folder that is no longer a workspace here keeps its content, not the other plugins' commands and items.
    [ -n "$(plugin_workspace_key "${name}")" ] && ( cd "${APP}" && node plugin-install.js reach "${name}" 2>/dev/null ) ;
    echo "Deactivated: plugins.${name}.enabled: false. Its files stay; --uninstall removes them." ;
    restart_app ;;

  --install)
    [ -n "${name}" ] || { echo "Which plugin? --list shows them." ; exit 1 ; } ;
    plugin_known "${name}" || { echo "No plugin named '${name}' is installed in the dashboard. --require it first." ; exit 1 ; } ;
    resolve_needs install installed || exit 1 ;
    say_missing_commands ;
    out="$( cd "${APP}" && node plugin-install.js install "${name}" 2>&1 )" || { echo "${out}" ; exit 1 ; } ;
    echo "${out}" | grep -v '^RESTART_' ;
    host="${WORKSPACE_SCRIPTS}/plugins/${name}/host-install.sh" ;
    if [ -f "${host}" ] ; then
      echo "→ the host side (${name}):" ;
      bash "${host}" --check || true ;
    fi
    if echo "${out}" | grep -q '^RESTART_NEEDED' ; then
      echo "" ;
      echo "The dashboard container needs a restart for the compose file or host mount this plugin brought:" ;
      echo "  cd $(tilde "${APP}") && ddev restart" ;
    else
      restart_app ;
    fi
    # The next step only when there is one: a plugin with no settings is ready as it is. One that is not active
    # (an --uninstall deactivates) is not ready, whatever it has to configure (#665).
    if ! plugin_active "${name}" ; then
      echo "Installed, but ${name} is not active: --activate ${name} turns it on." ;
    elif [ -n "$(settings_files_of "${name}")" ] ; then
      echo "Installed. Next: --configure ${name}." ;
    else
      echo "Installed. ${name} has nothing to configure: it is ready." ;
    fi ;;

  --uninstall)
    [ -n "${name}" ] || { echo "Which plugin?" ; exit 1 ; } ;
    plugin_here "${name}" || { no_such_plugin "${name}" ; exit 1 ; } ;
    refuse_if_needed uninstalled || exit 1 ;
    # Off the list first, so nothing another plugin places is put back into a folder that is going.
    key="$(plugin_workspace_key "${name}")" ;
    set_workspaces_list remove "${key}" ;
    out="$( cd "${APP}" && node plugin-install.js uninstall "${name}" 2>&1 )" || { echo "${out}" ; set_workspaces_list add "${key}" > /dev/null ; exit 1 ; } ;
    echo "${out}" | grep -v '^RESTART_' ;
    set_plugin_setting "${name}" enabled false ;
    [ -n "${key}" ] && ( cd "${APP}" && node plugin-install.js reach "${name}" 2>/dev/null ) ;
    echo "Uninstalled and deactivated. The package stays in node_modules: --remove ${name} takes it out, with plugins.${name} in settings.yml." ;
    restart_app ;;

  --remove)
    # The last step back: the package out of the dashboard and its record out of settings.yml, so Settings
    # lists only the plugins this workspace has. Only once nothing it placed is left (--uninstall takes
    # its files out the way they came, and keeps a file a person changed).
    [ -n "${name}" ] || { echo "Which plugin?" ; exit 1 ; } ;
    plugin_here "${name}" || { no_such_plugin "${name}" ; exit 1 ; } ;
    if ( cd "${APP}" && node -e 'const r = require("./plugin-install").readRecord(); process.exit(r && r[process.argv[1]] ? 0 : 1)' "${name}" ) ; then
      echo "${name} still has files in this workspace: --uninstall ${name} first, then --remove ${name}. Nothing was changed." ;
      exit 1 ;
    fi
    refuse_if_needed removed || exit 1 ;
    # Read before the package goes: where it comes from (an npm package, or a folder in plugins/) and the
    # settings files it named.
    where="$( cd "${APP}" && node plugin-manifest.mts source "${name}" 2>/dev/null )" ;
    kept="$(settings_files_of "${name}")" ;
    module="" ;
    case "${where}" in
      npm*)
        module="${where#npm	}" ;
        echo "→ npm uninstall ${module} (core/workspace-app)" ;
        ( cd "${APP}" && npm uninstall --no-audit --no-fund "${module}" ) || { echo "npm could not uninstall ${module}: nothing else was changed." ; exit 1 ; } ;;
      folder*)
        echo "${name} is a folder in the dashboard, not an npm package: ${where#folder	} stays. Delete it to take the plugin's code out too." ;;
    esac
    if ( cd "${APP}" && node -e 'process.exit(require("./settings-file").removeSettingsKey("settings.yml", `plugins.${process.argv[1]}`) ? 0 : 1)' "${name}" ) ; then
      echo "plugins.${name} taken out of core/config/settings.yml." ;
    fi
    for file in ${kept} ; do
      [ -f "${WORKSPACE_ROOT}/core/config/${file}" ] && echo "core/config/${file} stays: it holds the values you set. Delete it when you no longer want them." ;
    done
    echo "Removed: ${name}${module:+ (${module})} is no longer in this workspace. --require brings it back." ;
    restart_app ;;

  --configure)
    [ -n "${name}" ] || { echo "Which plugin?" ; exit 1 ; } ;
    plugin_known "${name}" || { echo "No plugin named '${name}' is installed in the dashboard. --require it first." ; exit 1 ; } ;
    files="$(settings_files_of "${name}")" ;
    [ -n "${files}" ] || { echo "${name} has nothing to configure: it has no settings file, and it is not a workspace folder." ; exit 0 ; } ;
    # A settings file that is not there yet is written by the install (from the plugin's template).
    for file in ${files} ; do
      [ -f "${WORKSPACE_ROOT}/core/config/${file}" ] || { ( cd "${APP}" && node plugin-install.js install "${name}" > /dev/null 2>&1 ) ; break ; } ;
    done
    for file in ${files} ; do
      [ -f "${WORKSPACE_ROOT}/core/config/${file}" ] || { echo "${file} is not there yet: --install ${name} writes it." ; continue ; } ;
      case "${file}" in
        workspace.*) echo "The settings of its folder: $(tilde "${WORKSPACE_ROOT}/core/config/${file}")" ;;
        *) echo "Its settings: $(tilde "${WORKSPACE_ROOT}/core/config/${file}")" ;;
      esac
      echo "Edit it there, or on the dashboard: https://workspace.ddev.site/settings/${file}" ;
      # Shown as the dashboard shows it: a secret that is set reads <hidden> (a token, a key, a password,
      # every value of a map of them), a placeholder stays, a comment is left alone.
      ( cd "${APP}" && node -e 'process.stdout.write(require("./settings-file").settingsTextForTerminal(process.argv[1]) || "")' "${file}" ) ;
    done ;;

  --restart) restart_app ;;

  --template)
    # A workspace template (#1122): one YAML file of ordinary settings, from a file, an https address or an npm
    # package (its workspace-template.yml, or the file its package.json names as "workspaceTemplate").
    [ -n "${name}" ] || { echo "Which template? --template <name | file | https://… | npm spec> (--template-list names them)" ; exit 1 ; } ;
    tpl_tmp="$(mktemp -d)" ; trap 'rm -rf "${tpl_tmp}"' EXIT ;
    # A name from core/config/templates.yml is its source; a file, an address or a spec is itself.
    if [ ! -f "${name}" ] ; then
      resolved="$(cd "${APP}" && node workspace-template.mts resolve "${name}")" ;
      [ -n "${resolved}" ] && [ "${resolved}" != "${name}" ] && { echo "→ ${name}: ${resolved}" ; name="${resolved}" ; } ;
      # A bare name that is not offered is a typo, not an npm package to fetch.
      [[ "${name}" =~ ^[a-z0-9][a-z0-9_-]*$ ]] && { echo "Not applied: there is no template named ${name} in core/config/templates.yml (--template-list names them). Nothing was changed." ; exit 1 ; } ;
    fi
    file="" ;
    if [ -f "${name}" ] ; then
      file="$(cd "$(dirname "${name}")" && pwd)/$(basename "${name}")" ;
    elif [[ "${name}" =~ ^https:// ]] ; then
      echo "→ fetching ${name}" ;
      curl -fsSL --max-time 60 --max-filesize 524288 -o "${tpl_tmp}/template.yml" "${name}" || { echo "Not applied: ${name} could not be fetched. Nothing was changed." ; exit 1 ; } ;
      file="${tpl_tmp}/template.yml" ;
    elif [[ "${name}" =~ ^[A-Za-z0-9@][A-Za-z0-9@:/._#+~^-]*$ ]] ; then
      echo "→ npm pack ${name}" ;
      if ! ( cd "${tpl_tmp}" && npm pack --silent "${name}" > pack.txt 2> pack.err ) ; then
        echo "Not applied: npm could not fetch ${name}. Nothing was changed." ; sed 's/^/  /' "${tpl_tmp}/pack.err" | tail -3 ; exit 1 ;
      fi
      tar -xzf "${tpl_tmp}/$(tail -1 "${tpl_tmp}/pack.txt")" -C "${tpl_tmp}" ;
      inner="$(cd "${APP}" && node -e 'try { const p = require(process.argv[1]); process.stdout.write(String(p.workspaceTemplate || "")); } catch (_) {}' "${tpl_tmp}/package/package.json")" ;
      case "${inner}" in *..*|/*) inner="" ;; esac
      file="${tpl_tmp}/package/${inner:-workspace-template.yml}" ;
      [ -f "${file}" ] || { echo "Not applied: ${name} has no workspace-template.yml (or a \"workspaceTemplate\" file in its package.json). Nothing was changed." ; exit 1 ; } ;
    else
      echo "Not applied: ${name} is not a file, an https:// address or an npm spec. Nothing was changed." ; exit 1 ;
    fi
    tpl() { ( cd "${APP}" && node workspace-template.mts "$@" ) ; }
    tpl check "${file}" > "${tpl_tmp}/errors" || { echo "Not applied: the template does not hold to the schema (core/workspace-app/workspace-template.schema.json). Nothing was changed." ; cat "${tpl_tmp}/errors" ; exit 1 ; } ;
    tpl plan "${file}" ;
    [ -n "${dry_run}" ] && { echo "A dry run: nothing was changed." ; exit 0 ; } ;
    changed="" ;
    # The plugins first: a plugin's settings file is written by its install, and its folder joins the list.
    while IFS=$'\t' read -r step arg ; do
      [ -n "${step}" ] || continue ;
      echo "→ --${step} ${arg}" ;
      sub "--${step}" "${arg}" --with-needs 2>&1 | sed 's/^/    /' ;
      [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "Stopped at --${step} ${arg}: what came before it stays; run the template again once that is fixed." ; exit 1 ; } ;
      changed=1 ;
    done < <(tpl steps "${file}") ;
    out="$(tpl apply "${file}" "${name}")" || { echo "${out}" ; exit 1 ; } ;
    echo "${out}" ;
    echo "${out}" | grep -q '^  set ' && changed=1 ;
    while IFS=$'\t' read -r -a words ; do
      [ "${#words[@]}" -gt 0 ] || continue ;
      echo "→ ai-items.sh ${words[*]}" ;
      bash "${WORKSPACE_SCRIPTS}/ai-items.sh" "${words[@]}" 2>&1 | sed 's/^/    /' ;
      [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "Stopped at ai-items.sh ${words[*]}: what came before it stays; run the template again once that is fixed." ; exit 1 ; } ;
      changed=1 ;
    done < <(tpl ai-steps "${file}") ;
    if [ -n "${changed}" ] ; then
      echo "Applied. Checked again: $(tpl plan "${file}" | tail -1)" ;
      restart_app ;
    else
      echo "Applied before: nothing changed." ;
    fi ;;

  --template-list)
    # The templates this workspace offers, from core/config/templates.yml.
    ( cd "${APP}" && node workspace-template.mts list ) | while IFS=$'\t' read -r tname tsource ; do
      printf '  %-24s %s\n' "${tname}" "${tsource}" ;
    done ;;

  --template-export)
    if [ -n "${name}" ] ; then
      ( cd "${APP}" && node workspace-template.mts export ) > "${name}" && echo "Written: ${name}. It holds no secrets: tokens and keys stay on this machine." ;
    else
      ( cd "${APP}" && node workspace-template.mts export ) ;
    fi ;;

  *) usage ; exit 1 ;;
esac

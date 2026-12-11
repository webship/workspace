#!/usr/bin/env bash

# One backup implementation for every workspace, because what an "item" is
# differs by workspace and that difference used to be silently wrong:
#
#   projects, demos, dev, test, sandboxes,
#   recipes, modules, components, products   an item is a DIRECTORY
#   skills                                   an item is a DIRECTORY (<name>/SKILL.md)
#   agents, prompts, docs, worklogs          an item is a FILE (<name>.md)
#
# Every backup script used to archive `${PROJECT_NAME}` as if it were always a
# directory. On the file workspaces tar therefore failed with "Cannot stat" —
# and still left a ~45 byte archive behind, so `backups/agents/` filled up with
# plausibly-named files that contained nothing. A backup that looks real and is
# empty is worse than no backup at all, so: resolve the name first, and never
# keep an archive that tar did not actually write.

# Resolve what an item name points at, relative to the current workspace folder.
# Echoes the path, or returns 1 when the name matches nothing.
function resolve_workspace_item() {
  local name="$1";
  if [ -e "${name}" ]; then echo "${name}"; return 0 ; fi
  if [ -e "${name}.md" ]; then echo "${name}.md"; return 0 ; fi
  return 1 ;
}

# The paths a platform plugin leaves out of its projects' backups (webship/workspace#1041), one per line, relative to
# the project's folder. A plugin declares `<name>_backup_excludes`, which prints them, beside its `<name>_is_project`;
# every plugin that says the project in <dir> is its own is asked. A path is taken only when it stays in the project:
# never absolute, never with a `..`, never the project itself. Any other line is named on stderr and left out of the
# list, so the backup still holds it, as it held everything before.
function backup_excludes_for() {
  local dir="$1" fn p line ;
  declare -F rt_find_project > /dev/null && { rt_find_project "${dir}" > /dev/null 2>&1 || return 0 ; } ;
  while read -r fn ; do
    p="${fn%_backup_excludes}" ;
    [ -n "${p}" ] && declare -F "${p}_is_project" > /dev/null || continue ;
    "${p}_is_project" "${dir}" > /dev/null 2>&1 || continue ;
    while IFS= read -r line || [ -n "${line}" ] ; do
      line="${line%$'\r'}" ;
      while [ "${line#./}" != "${line}" ] ; do line="${line#./}" ; done
      while [ "${line%/}" != "${line}" ] ; do line="${line%/}" ; done
      [ -n "${line}" ] || continue ;
      case "/${line}/" in
        //*|*/../*|/./|/~*) echo "The ${p} plugin named '${line}' for a backup to leave out: not a path inside the project, so it is backed up." >&2 ; continue ;;
      esac
      echo "${line}" ;
    done < <( ( cd "${dir}" && "${fn}" ) 2> /dev/null )
  done < <(declare -F | awk '{print $3}' | grep '_backup_excludes$' | sort)
}

# Archive one workspace item into backups/<workspace>/.
# Sets BACKUP_TIME and BACKUP_ARCHIVE for callers that need to name a sibling
# file (the project workspaces write a database dump next to the tarball).
function backup_workspace_item() {
  local name="$1";
  local target;

  # A backup holds the project whole: its settings with their database password, its .env files, and the
  # database dump the workspace's script writes next to it. Owner-only, like the settings files: the
  # archive and the dump were made with the shell's umask, readable by every account of the machine. Set
  # for the rest of the backup script, so the dump it exports after this is owner-only too.
  umask 077 ;

  if ! target=$(resolve_workspace_item "${name}") ; then
    echo "Nothing to back up: no '${name}' in $(pwd)." ;
    return 1 ;
  fi

  BACKUP_TIME=$( date '+%Y-%m-%d_%H-%M-%S' );
  BACKUP_ARCHIVE="${backups}/${doc_name}/${doc_name}---${name}--${BACKUP_TIME}.tar.gz";
  mkdir -p "${backups}/${doc_name}" ;

  # The paths a platform plugin leaves out (#1041): per-site keys, say, which do not belong in an archive a person may
  # hand to someone else. tar takes them literally and from the project's folder down (--anchored --no-wildcards), and
  # the archive carries their list as <project>/.webship/backup-excluded.txt, so a Restore says what is not in it.
  local -a excludes=() tar_args=() ;
  local list="" manifest_dir="" path_ ;
  if [ -d "${target}" ] ; then
    while IFS= read -r path_ ; do [ -n "${path_}" ] && excludes+=("${path_}") ; done < <(backup_excludes_for "${target}")
  fi
  if [ "${#excludes[@]}" -gt 0 ] ; then
    manifest_dir="$(mktemp -d)" || return 1 ;
    {
      echo "# Left out of this backup by the project's platform plugin (webship/workspace#1041), relative to the project:" ;
      printf '%s\n' "${excludes[@]}" ;
    } > "${manifest_dir}/backup-excluded.txt" ;
    tar_args+=(--anchored --no-wildcards) ;
    for path_ in "${excludes[@]}" ; do tar_args+=("--exclude=${target}/${path_}") ; list="${list}${list:+, }${path_}" ; done
    tar_args+=(--exclude="${target}/.webship/backup-excluded.txt") ;
    tar_args+=(--transform="s|^backup-excluded\.txt\$|${target//|/\\|}/.webship/backup-excluded.txt|") ;
    tar_args+=(-C "${manifest_dir}" backup-excluded.txt -C "$(pwd)") ;
  fi

  if ! tar -cvzf "${BACKUP_ARCHIVE}" "${tar_args[@]}" "${target}" ; then
    rm -f "${BACKUP_ARCHIVE}" ;
    [ -n "${manifest_dir}" ] && rm -rf "${manifest_dir}" ;
    echo "Backup failed for '${target}' — removed the incomplete archive." ;
    return 1 ;
  fi
  [ -n "${manifest_dir}" ] && rm -rf "${manifest_dir}" ;
  [ -n "${list}" ] && echo "Left out of the backup, as the project's platform plugin asks: ${list}." ;

  echo "Backed up ${target} to ${BACKUP_ARCHIVE}." ;
}

/**
 * A platform plugin names paths a backup leaves out (webship/workspace#1041).
 *
 * `<name>_backup_excludes` prints paths relative to the project; backup_workspace_item (fun-backup-item.sh) hands them
 * to tar as anchored, literal --exclude entries, for the projects the plugin's `<name>_is_project` claims. A path that
 * leaves the project (absolute, `..`, `~`, the project itself) is refused and stays in the backup. The archive carries
 * the list as <project>/.webship/backup-excluded.txt, and a Restore (restore_project_db) names those paths.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const FUN = path.join(__dirname, '..', '..', '..', 'scripts', 'functions');

const FILES = [
  'index.php',
  'public/legacy/Api/V8/OAuth2/private.key',
  'public/legacy/Api/V8/OAuth2/public.key',
  'vendor/lib/OAuth2/private.key',      // the same name elsewhere: not the plugin's path, so it stays
  'keys/a.pem',
  'star*',                               // a literal name, so the exclusion '*' is not a glob for everything
];

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-bx-'));
  const site = path.join(root, 'dev', 'site');
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true });
    fs.writeFileSync(path.join(site, f), f);
  }
  fs.writeFileSync(path.join(root, 'outside'), 'outside');
  return root;
}

/** backup_workspace_item site, with `plugin` as the plugin functions declared; returns the archive's listing. */
function backup(root, plugin = '') {
  const script = `cd ${JSON.stringify(path.join(root, 'dev'))}; backups=${JSON.stringify(path.join(root, 'backups'))}; doc_name=dev
source ${JSON.stringify(path.join(FUN, 'fun-backup-item.sh'))}
${plugin}
backup_workspace_item site > ../out.txt || exit 9
grep -v '^site' ../out.txt
echo "ARCHIVE=$BACKUP_ARCHIVE"`;
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  const archive = (r.stdout.match(/^ARCHIVE=(.*)$/m) || [])[1];
  assert.ok(archive, r.stdout + r.stderr);
  const list = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  return { r, archive, list };
}

const SUITE = `suitecrm_is_project() { [ -f "$1/index.php" ] ; }
suitecrm_backup_excludes() {
  echo public/legacy/Api/V8/OAuth2/private.key
  echo ./public/legacy/Api/V8/OAuth2/public.key
  echo keys/
  echo '*'
  echo ../outside
  echo /etc/passwd
  echo a/../../outside
  echo .
  echo '~/x'
}`;

test('the paths a plugin names are left out, from the project down only, and the archive lists them', () => {
  const root = sandbox();
  const { r, archive, list } = backup(root, SUITE);
  assert.ok(!list.includes('site/public/legacy/Api/V8/OAuth2/private.key'), list.join('\n'));
  assert.ok(!list.includes('site/public/legacy/Api/V8/OAuth2/public.key'));
  assert.ok(!list.some((f) => f.startsWith('site/keys/')), 'a folder is left out whole');
  assert.ok(list.includes('site/vendor/lib/OAuth2/private.key'), 'the same name deeper down is not the plugin\'s path');
  assert.ok(list.includes('site/index.php'));
  assert.ok(list.includes('site/star*'), 'a name with * is taken literally');
  assert.ok(list.includes('site/.webship/backup-excluded.txt'));
  assert.ok(!list.some((f) => /outside|passwd/.test(f)));
  // The refused ones are named, and stay in the backup (they are not in the project anyway).
  for (const bad of ['../outside', '/etc/passwd', 'a/../../outside', '~/x']) assert.match(r.stderr, new RegExp(`named '${bad.replace(/[.*/]/g, '\\$&')}'`));
  assert.match(r.stdout + r.stderr, /Left out of the backup, as the project's platform plugin asks: public\/legacy\/Api\/V8\/OAuth2\/private\.key, public\/legacy\/Api\/V8\/OAuth2\/public\.key, keys, \*\./);
  const manifest = spawnSync('tar', ['-xzOf', archive, 'site/.webship/backup-excluded.txt'], { encoding: 'utf8' }).stdout;
  assert.deepStrictEqual(manifest.split('\n').filter((l) => l && !l.startsWith('#')),
    ['public/legacy/Api/V8/OAuth2/private.key', 'public/legacy/Api/V8/OAuth2/public.key', 'keys', '*']);
  assert.ok(!fs.existsSync(path.join(root, 'dev', 'site', '.webship')), 'the project folder is not touched');
  assert.strictEqual((fs.statSync(archive).mode & 0o777), 0o600, 'still owner-only');
  fs.rmSync(root, { recursive: true, force: true });
});

test('no hook, or a plugin that does not claim the project: the archive is the whole folder, as before', () => {
  const root = sandbox();
  for (const plugin of ['', SUITE.replace('[ -f "$1/index.php" ]', 'false')]) {
    const { list } = backup(root, plugin);
    for (const f of FILES) assert.ok(list.includes(`site/${f}`), `${f} in ${list.join(',')}`);
    assert.ok(!list.some((f) => f.includes('.webship')));
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('a Restore names what the backup left out, and takes the list away', () => {
  const root = sandbox();
  const { archive } = backup(root, SUITE);
  const to = path.join(root, 'restored');
  fs.mkdirSync(to);
  spawnSync('tar', ['-xzf', archive, '-C', to]);
  const site = path.join(to, 'site');
  assert.ok(!fs.existsSync(path.join(site, 'public/legacy/Api/V8/OAuth2/private.key')));
  const r = spawnSync('bash', ['-c', `cd ${JSON.stringify(site)}
source ${JSON.stringify(path.join(FUN, 'fun-project-db.sh'))}
ddev() { echo "ddev $*" ; } ; project_dump_beside() { : ; } ; rt_has_db() { return 1 ; }
restore_project_db ${JSON.stringify(archive)}`], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Not in this backup, as the project's platform plugin asked: public\/legacy\/Api\/V8\/OAuth2\/private\.key, public\/legacy\/Api\/V8\/OAuth2\/public\.key, keys, \*\. Make them again/);
  assert.match(r.stdout, /ddev start -y/);
  assert.ok(!fs.existsSync(path.join(site, '.webship')), 'the list was the backup\'s: gone, and its empty folder with it');
  // A restore of a backup with nothing left out says nothing about it.
  const quiet = spawnSync('bash', ['-c', `cd ${JSON.stringify(site)}; source ${JSON.stringify(path.join(FUN, 'fun-project-db.sh'))}; restore_report_excluded`], { encoding: 'utf8' });
  assert.strictEqual(quiet.stdout, '');
  fs.rmSync(root, { recursive: true, force: true });
});

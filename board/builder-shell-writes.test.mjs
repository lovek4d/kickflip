// docs/adr/2026-12-31-1521-a-builder-writes-scratch-files-from-the-shell.md
// The worktree guard refuses a builder's shell edit of a file in its worktree, pointing to Edit and Write, lets the shell
// write outside it, and records no denial.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeRefusalOf } from './builder-shell-writes.mjs';
import { board, at as homeAt, home, site, write, lines, wave } from './board-fixture.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'builder-git-guard.mjs');
let savedHome;
beforeEach(() => { savedHome = process.env.HOME; process.env.HOME = home; });
afterEach(() => { process.env.HOME = savedHome; });

const root = fs.realpathSync(tempDir('write-guard-'));
const worktree = path.join(root, 'wt');
const outside = path.join(root, 'scratch');
fs.mkdirSync(path.join(worktree, 'board'), { recursive: true });
fs.mkdirSync(outside);
const refused = (command, cwd = worktree) => writeRefusalOf(command, cwd, worktree);
const all = (commands, expected) => {
  for (const command of commands) {
    if (expected) assert.match(refused(command) ?? '', /Edit or Write/, command);
    else assert.equal(refused(command), null, command);
  }
};

test('a heredoc, echo or printf into a worktree file is refused, and into a file outside it passes', () => {
  all([
    "cat >> board/scripts.mjs <<'EOF'\nexport const x = 1;\nEOF",
    "cat <<EOF > board/a.mjs\nx\nEOF", 'cat<<EOF>board/a.mjs\nx\nEOF', `cat <<< "x" > ${worktree}/a`,
    'echo "x" > board/a.mjs', "printf '%s' x >> notes.md", 'echo x 1>board/a', 'echo x &> board/a', 'echo x >| board/a',
    `cd ${outside} && echo x > ${worktree}/a`,
  ], true);
  all([
    `cat > ${outside}/edit.mjs <<'EOF'\nimport fs from 'node:fs';\nEOF\nnode ${outside}/edit.mjs`, "cat > \"$TMPDIR/notes.md\" <<'EOF'\nx\nEOF",
    `cat <<< "x" > ${outside}/a`, `echo x > ${outside}/a`, `printf '%s' x >> ${outside}/notes.md`, `cd ${outside} && echo x > a`,
  ], false);
});

test("a command's output written into the worktree is refused, and one captured outside it or into /dev passes", () => {
  all([
    'git show HEAD:board/a.mjs > board/a.mjs', 'npx tsc -p . > tsc.log 2>&1', 'cd board && ls > list.txt',
    `(cd ${outside} && ls); ls > list.txt`, '{ ls; } > board/list', '(ls; pwd) > board/list',
  ], true);
  all([
    `npm test > ${outside}/test.log 2>&1`, 'ls > /dev/null', 'ls 2>&1 | head', 'ls >&2', 'ls 2>/dev/null',
    `cd ${outside} && ls > list.txt`, `git diff > ${outside}/d.patch`, 'ls > "$TMPDIR/x"',
    `python3 - <<'EOF' > ${outside}/out.json\nprint(1)\nEOF`, `grep x <<< abc > ${outside}/hit`,
  ], false);
});

test('sd, sed -i, perl -i, patch, tee, cp, mv and install are refused on worktree files and pass on others', () => {
  all([
    "sd 'a' 'b' board/a.mjs", 'sd -F a b board/a.mjs board/b.mjs', 'fd .mjs board | xargs sd a b',
    "sed -i '' s/a/b/ board/a.mjs", "sed -i.bak -e s/a/b/ board/a.mjs", 'sed -i --expression=s/a/b/ board/a.mjs', "sed -i '' s/a/b/ board/*.mjs", "find board | xargs sed -i '' s/a/b/",
    "perl -pi -e 's/a/b/' board/a.mjs", 'patch -p1 < x.diff', `patch board/a.mjs ${outside}/x.diff`, `cd ${outside} && patch -d ${worktree} -p1 < x.diff`,
    'echo x | tee board/a.mjs', 'ls | tee -a list.txt',
    `cp ${outside}/a.mjs board/a.mjs`, `cp ${outside}/a.mjs .`, `mv ${outside}/a.mjs board/`, 'mv board/a.mjs board/b.mjs',
    `cp -t board ${outside}/a`, `install -m 644 ${outside}/a board/a`, `cd ${outside} && cp a ${worktree}/a`,
    `cd ${outside} && sd a b ${worktree}/board/a.mjs`,
  ], true);
  all([
    "echo x | sd a b", "sd -p a b board/a.mjs", 'sd -n 1 a b', "sed -n 1,5p board/a.mjs", 'perl -ne print board/a.mjs', 'patch --dry-run -p1 < x.diff',
    `sd a b ${outside}/q.json`, `sed -i '' s/a/b/ ${outside}/q.json`, `sed -i -e s/a/b/ "$TMPDIR/q"`, `perl -pi -e 's/a/b/' ${outside}/q.json`,
    `patch -d ${outside} -p1 < x.diff`, `cd ${outside} && patch -p1 < x.diff`, `cd ${outside} && fd . | xargs sd a b`,
    `tee ${outside}/s.sh <<EOF\nx\nEOF`, `echo x | tee ${outside}/a`,
    `npm test | tee ${outside}/log`, `cp board/a.mjs ${outside}/a.mjs`, `cd ${outside} && cp a b`, 'git mv board/a.mjs board/b.mjs',
    'mkdir -p board/x && rm board/x/y', 'rg "cp a board" docs', 'echo "sd a b c"',
  ], false);
});

test('git brings whole files and commits over, while cp and patch into the worktree are refused', () => {
  all([
    'git checkout abc1234 -- board/a.mjs board/b.mjs', 'git restore --source=abc1234 board/a.mjs', 'git cherry-pick abc1234', `git apply ${outside}/x.diff`,
  ], false);
  all([`cp ${outside}/a.mjs board/a.mjs`, `patch -p1 < ${outside}/x.diff`], true);
});

test('a python or node script that writes a worktree file it names is refused', () => {
  all([
    "python3 - <<'EOF'\np='board/lander.mjs'\ns=open(p).read()\nopen(p,'w').write(s)\nEOF",
    "python3 <<EOF\nfrom pathlib import Path\nPath('a').write_text('x')\nEOF",
    "python3 - <<'EOF'\nfrom pathlib import Path\np = Path(\"board/a.mjs\")\np.write_text(p.read_text())\nEOF",
    "python3 - <<'EOF'\nfor f in ['board/a.mjs', 'board/b.mjs']:\n    s = open(f).read()\n    open(f, 'w').write(s)\nEOF",
    "python -c \"open('a', 'a').write('x')\"", 'python3 -c "import os; os.rename(\'a\',\'b\')"',
    "python3 -I - <<'EOF'\nimport shutil\nshutil.copy('a','b')\nEOF",
    `cd ${outside} && python3 -c "open('${worktree}/a', mode='w')"`,
    "node -e \"require('fs').writeFileSync('a','x')\"", "node --input-type=module <<'EOF'\nimport fs from 'node:fs';\nfs.appendFileSync('a','x');\nEOF",
    "node - <<'EOF'\nawait fs.promises.writeFile('a','x')\nEOF",
    "node - <<'EOF'\nconst file = 'board/a.mjs';\nfs.writeFileSync(file, fs.readFileSync(file, 'utf8'));\nEOF",
    "node - <<'EOF'\nfor (const f of ['board/a.mjs']) fs.writeFileSync(f, '');\nEOF",
    `node -e "require('fs').copyFileSync('${outside}/a', 'board/a.mjs')"`,
    "bash <<'EOF'\nsd a b board/a.mjs\nEOF",
  ], true);
});

test('a script that writes outside the worktree, or where its text does not say, passes, as does one that only reads', () => {
  all([
    `python3 -c "open('${outside}/a', 'w').write('x')"`, `cd ${outside} && python3 - <<'EOF'\nopen('a','w').write('x')\nEOF`,
    `python3 - <<'EOF'\nimport json\nd = json.load(open('board/a.json'))\nout = '${outside}/o'\nopen(out, 'w').write(str(d))\nEOF`,
    `python3 -c "import shutil; shutil.copy('board/a.mjs', '${outside}/a')"`,
    "python3 - <<'EOF'\nimport sys\nopen(sys.argv[1], 'w').write('x')\nEOF", "python3 - <<'EOF'\nimport os\nopen(os.path.join(d, 'a'), 'w')\nEOF",
    "python3 -c \"open(f'{d}/a', 'w')\"", "python3 -c \"open(d + '/a', 'w')\"", "python3 -c \"open('$TMPDIR/a', 'w')\"",
    "python3 -c \"(Path(d) / 'a').write_text('x')\"", "python3 -c \"zipfile.ZipFile(z).open('wave.json')\"",
    `node -e "require('fs').writeFileSync('${outside}/a', 'x')"`, "node -e \"fs.writeFileSync(`${dir}/a`, 'x')\"",
    "node -e \"fs.writeFileSync(process.env.TMPDIR + '/a', 'x')\"", "node - <<'EOF'\nfs.writeFileSync(path.join(dir, 'a'), '')\nEOF",
    "python3 -c \"print(open('a').read())\"", "python3 - <<'EOF'\nimport json,sys\nsys.stdout.write(json.dumps(open('a','rb').read().decode()))\nEOF",
    "node -e \"process.stdout.write(require('fs').readFileSync('a','utf8'))\"", "node -p '1+1'",
    "node board/server.mjs <<EOF\nfs.writeFileSync('a')\nEOF", 'python3 script.py', 'node --test board/a.test.mjs',
    "git commit -F - <<'EOF'\nfix: cat > a; writeFileSync\nEOF", "[[ 3 > 2 ]] && echo yes", '(( n > 1 )) && ls', 'echo $(( 2 > 1 ))',
    'echo "a > b"', "rg '=>' board",
  ], false);
});

const hook = (command) => spawnSync(process.execPath, [HOOK, site('orch'), 'w/A1', 'bench', worktree], {
  input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: worktree, tool_input: { command } }),
  encoding: 'utf8', env: { ...process.env, HOME: homeAt('..') },
});
const thread = () => { try { return lines(site('orch', 'data', 'threads', 'w__A1.jsonl')); } catch { return []; } };

test('the hook denies a shell edit with the reason and records nothing on the card, as it is no denial of the owner\'s concern', async () => {
  write(homeAt('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] });
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'bench')).code, 0);
  const before = thread().length;
  const out = JSON.parse(hook("sd a b board/a.mjs").stdout).hookSpecificOutput;
  assert.deepEqual([out.hookEventName, out.permissionDecision], ['PreToolUse', 'deny']);
  assert.match(out.permissionDecisionReason, /Edit or Write/);
  assert.equal(thread().length, before);
});

// docs/adr/2026-12-14-1757-a-codex-build-runs-claudes-guards-as-codex-hooks.md
test("the reason names the agent's own edit tools when the guard is given them", () => {
  assert.match(writeRefusalOf('echo x > board/a.mjs', worktree, worktree, 'apply_patch'), /^Change files only with apply_patch in your worktree, .* redo this step with apply_patch\./);
  assert.match(refused('echo x > board/a.mjs'), /^Change files only with Edit or Write in your worktree, .* redo this step with Edit or Write\./);
});

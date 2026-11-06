import assert from 'node:assert/strict';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const projectRoot = path.resolve(import.meta.dirname, '../..');
const smokeScript = path.join(projectRoot, 'scripts/native-isolated-launch-smoke.sh');
const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;

test('isolated app smoke places its session directly under Foundation temporaryDirectory', { skip: process.platform !== 'darwin' }, async () => {
  const fixtureRoot = await mkdtemp(path.join(tmpdir(), 'maviso-isolated-smoke-script-'));
  const systemTemporaryDirectory = realpathSync(tmpdir());
  const scriptRoot = path.join(fixtureRoot, 'project');
  const scriptCopy = path.join(scriptRoot, 'scripts/native-isolated-launch-smoke.sh');
  const appRoot = path.join(scriptRoot, 'dist/native-acceptance/isolated-app-launch-20261029-v3-lifecycle-slow-worker/Maviso-Isolated-Lifecycle.app');
  const executable = path.join(appRoot, 'Contents/MacOS/Maviso');
  const resources = path.join(appRoot, 'Contents/Resources');
  const binDirectory = path.join(fixtureRoot, 'bin');
  const processPidFile = path.join(fixtureRoot, 'fixture-process.pid');
  const processRunningFile = path.join(fixtureRoot, 'fixture-process.running');
  const processQueryLog = path.join(fixtureRoot, 'fixture-ps-queries.log');
  const processQueryError = path.join(fixtureRoot, 'fixture-ps-error.log');

  try {
    await mkdir(path.dirname(scriptCopy), { recursive: true });
    await mkdir(path.dirname(executable), { recursive: true });
    await mkdir(path.join(resources, 'Workspace'), { recursive: true });
    await mkdir(path.join(resources, 'Worker'), { recursive: true });
    await mkdir(path.join(resources, 'Runtime/node/bin'), { recursive: true });
    await mkdir(binDirectory, { recursive: true });
    await copyFile(smokeScript, scriptCopy);
    await writeFile(path.join(resources, 'Workspace/index.html'), '<!doctype html><title>fixture</title>');
    await writeFile(path.join(resources, 'Worker/worker.cjs'), '');
    await writeFile(path.join(resources, 'Runtime/node/bin/node'), '#!/bin/sh\nexit 0\n');
    await chmod(path.join(resources, 'Runtime/node/bin/node'), 0o755);
    await writeFile(path.join(appRoot, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>app.maviso.Maviso.IsolatedAcceptance.v3.lifecycleSlowWorker</string></dict></plist>\n`);
    await writeFile(path.join(binDirectory, 'codesign'), '#!/bin/sh\nexit 0\n');
    await chmod(path.join(binDirectory, 'codesign'), 0o755);
    await writeFile(path.join(binDirectory, 'ps'), `#!/bin/bash
set -euo pipefail
pid_file=${shellQuote(processPidFile)}
running_file=${shellQuote(processRunningFile)}
query_log=${shellQuote(processQueryLog)}
error_log=${shellQuote(processQueryError)}
state=running
if [[ "$#" -ne 4 || "$1" != -o || "$2" != stat= || "$3" != -p || ! "$4" =~ ^[1-9][0-9]*$ ]]; then
  printf '%s|rejected\\n' "$*" >> "$query_log"
  printf 'unexpected ps arguments\\n' >> "$error_log"
  printf 'S\\n'
  exit 0
fi
if [[ -r "$pid_file" ]]; then
  read -r expected_pid < "$pid_file"
  if [[ "$4" != "$expected_pid" ]]; then
    printf '%s|rejected\\n' "$*" >> "$query_log"
    printf 'ps target was not the fixture child\\n' >> "$error_log"
    printf 'S\\n'
    exit 0
  fi
  if [[ ! -e "$running_file" ]]; then state=exited; fi
fi
printf '%s|%s\\n' "$*" "$state" >> "$query_log"
if [[ "$state" == running ]]; then printf 'S\\n'; fi
`);
    await chmod(path.join(binDirectory, 'ps'), 0o755);

    await writeFile(executable, `#!/bin/bash
set -euo pipefail
expected_temp=${shellQuote(systemTemporaryDirectory)}
pid_file=${shellQuote(processPidFile)}
running_file=${shellQuote(processRunningFile)}
trap 'rm -f "$running_file"' EXIT
printf '%s\\n' "$$" > "$pid_file"
: > "$running_file"
root=''
mode=''
while (($#)); do
  case "$1" in
    --maviso-isolated-acceptance-root) root="$2"; shift 2 ;;
    --maviso-isolated-acceptance-autoclose) mode=autoclose; shift ;;
    --maviso-isolated-acceptance-close-last-window) mode=last-window-close; shift ;;
    --maviso-isolated-acceptance-slow-worker-shutdown) mode=slow-worker; shift ;;
    *) shift ;;
  esac
done
actual_temp="$(cd "$TMPDIR" && pwd -P)"
root_parent="$(cd "$(dirname "$root")" && pwd -P)"
[[ "$actual_temp" == "$expected_temp" && "$root_parent" == "$expected_temp" ]] || { printf 'MAVISO_SESSION_PARENT_MISMATCH actual_tmp=%s root_parent=%s expected=%s\\n' "$actual_temp" "$root_parent" "$expected_temp" >&2; exit 64; }
mkdir -m 700 "$root"
rmdir "$root"
printf 'MAVISO_ISOLATED_READY fixture\\n'
if [[ "$mode" == autoclose ]]; then
  printf 'MAVISO_ISOLATED_AUTOCLOSE_ARMED\\n'
  printf 'MAVISO_ISOLATED_AUTOCLOSE_SCHEDULED\\n'
  printf 'MAVISO_ISOLATED_TERMINATE_REQUESTED source=ready\\n'
  printf 'MAVISO_ISOLATED_WORKER_STOP_BEGIN\\n'
  printf 'MAVISO_ISOLATED_WORKER_STOP_FINISHED stopped=true\\n'
  printf 'MAVISO_ISOLATED_TERMINATE_CALLBACK\\n'
else
  printf 'MAVISO_ISOLATED_LAST_WINDOW_CLOSE_ARMED\\n'
  printf 'MAVISO_ISOLATED_LAST_WINDOW_CLOSE_SCHEDULED\\n'
  printf 'MAVISO_ISOLATED_LAST_WINDOW_CLOSE_BEGIN\\n'
  printf 'MAVISO_ISOLATED_LAST_WINDOW_CLOSED\\n'
  printf 'MAVISO_ISOLATED_TERMINATE_CALLBACK\\n'
  printf 'MAVISO_ISOLATED_WORKER_STOP_BEGIN\\n'
  if [[ "$mode" == slow-worker ]]; then printf 'MAVISO_ISOLATED_SLOW_WORKER_STOP_DURATION_MS=1200\\n'; fi
  printf 'MAVISO_ISOLATED_WORKER_STOP_FINISHED stopped=true\\n'
fi
printf 'MAVISO_ISOLATED_WILL_TERMINATE\\n'
printf 'MAVISO_ISOLATED_CLEANUP_COMPLETE\\n'
`);
    await chmod(executable, 0o755);

    for (const mode of ['autoclose', 'last-window-close-slow-worker']) {
      await rm(processPidFile, { force: true });
      await rm(processRunningFile, { force: true });
      await rm(processQueryLog, { force: true });
      await rm(processQueryError, { force: true });
      const result = spawnSync('/bin/bash', [scriptCopy, mode], {
        cwd: scriptRoot,
        encoding: 'utf8',
        env: { ...process.env, PATH: `${binDirectory}:${process.env.PATH}` },
        timeout: 15_000,
      });
      const queryStates = (await readFile(processQueryLog, 'utf8')).trim().split('\n').map(line => {
        const match = line.match(/^-o stat= -p ([1-9][0-9]*)\|(running|exited)$/);
        assert.ok(match, `unexpected fake ps invocation: ${line}`);
        return { pid: match[1], state: match[2] };
      });
      const fixturePid = (await readFile(processPidFile, 'utf8')).trim();
      assert.ok(queryStates.length > 0, 'the smoke script must poll its launched fixture child');
      assert.ok(queryStates.every(({ pid }) => pid === fixturePid), 'the smoke script may inspect only its test-owned child');
      assert.ok(queryStates.some(({ state }) => state === 'exited'), 'the fake process-state fixture must observe child completion');
      assert.equal(await readFile(processQueryError, 'utf8').catch(() => ''), '', 'the process query fixture rejects unknown targets and arguments');
      const evidenceRoot = path.join(scriptRoot, 'dist/native-acceptance/isolated-app-launch-20261029-v3-lifecycle-slow-worker/smoke-evidence');
      const resultText = await readFile(path.join(evidenceRoot, `app-launch-${mode}-result.txt`), 'utf8');
      const logText = await readFile(path.join(evidenceRoot, `app-launch-${mode}.log`), 'utf8');
      assert.equal(result.error, undefined);
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${logText}`);
      assert.match(resultText, /^status=passed$/m);
      assert.match(resultText, /^termination_lifecycle_complete=true$/m);
      assert.match(logText, /^MAVISO_ISOLATED_READY fixture$/m);
      if (mode === 'last-window-close-slow-worker') {
        assert.match(logText, /^MAVISO_ISOLATED_LAST_WINDOW_CLOSED$/m);
        assert.match(logText, /^MAVISO_ISOLATED_SLOW_WORKER_STOP_DURATION_MS=1200$/m);
      }
      else assert.match(logText, /^MAVISO_ISOLATED_AUTOCLOSE_SCHEDULED$/m);
    }
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true });
  }
});

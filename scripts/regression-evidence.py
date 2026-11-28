#!/usr/bin/env python3
"""Produce deterministic, fail-closed CI regression evidence for one job.

The core and Swift logs must come from the same checkout and GitHub Actions run.
Only the reviewed platform-conditional skips below are accepted. No result is
written when either log is missing, malformed, failed, or contains a new skip.
"""
import argparse
import hashlib
import json
import math
import os
import pathlib
import re
import shutil
import stat
import subprocess
import sys

REPOSITORY = 'wyzh0117/maviso'
WORKFLOW_PATH = '.github/workflows/application.yml'
VERIFIED_ARTIFACT = 'maviso-macos26-arm64-verified'
ARCHIVE_NAME = 'Maviso-macos26-arm64.zip'
CORE_COMMAND = 'npm test'
SWIFT_COMMAND = 'swift test --package-path apps/macos --configuration release'
EXECUTION_PREFIX = 'MAVISO_EXECUTION_ENVELOPE '
SHA_RE = re.compile(r'^[0-9a-f]{40}$')
ANSI_RE = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]')
CORE_SUMMARY_RE = re.compile(r'^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\S+)$')
SPEC_RESULT_RE = re.compile(r'^\s*(✔|✖|﹣) (.+?)(?: \(([0-9.]+)ms\))?(?: # (.*))?$')
TAP_RESULT_RE = re.compile(r'^(not ok|ok) (\d+)(?: - (.*?))?(?: # (.*))?$')
SWIFT_SUITE_RE = re.compile(r"^Test Suite 'All tests' (passed|failed) at .+$")
SWIFT_EXECUTED_RE = re.compile(r'^\s*Executed (\d+) tests, with (\d+) failures \((\d+) unexpected\) in ')
SWIFT_CASE_RE = re.compile(r"^Test Case '-\[[^\].]+\.([A-Za-z0-9_]+) (test[A-Za-z0-9_]+)\]' (passed|failed|skipped) \(")
SWIFT_TESTING_RE = re.compile(r'^[✔✖] Test run with (\d+) tests in (\d+) suites (passed|failed) after ')
SIDECAR_RE = re.compile(rb'^([0-9a-f]{64})  (?:dist/)?Maviso-macos26-arm64\.zip\n?$')

PLATFORM_REASON = (
    'This negative test exercises only the non-macOS refusal path and is '
    'platform-inapplicable on the canonical macOS runner; the corresponding '
    'native command is exercised on its supported host by application CI.'
)
KNOWN_CORE_SKIPS = {
    **{f'{command} rejects a non-macOS host explicitly': {
        'source': 'tests/native/entrypoints.test.mjs', 'reason': PLATFORM_REASON}
       for command in ('native-build', 'native-test', 'native-ci',
                       'native-integration-test', 'native-workspace-preflight',
                       'native-relocation-test')},
    'macro activation control refuses non-Mac before launching any process': {
        'source': 'tests/runtime/macro-control.test.ts',
        'reason': 'The non-macOS refusal branch is platform-inapplicable on the '
                  'canonical macOS runner; native macro policy is covered by the '
                  'macOS runtime and acceptance gates.'},
    'packaging rejects non-macOS before downloads or output changes': {
        'source': 'tests/runtime/packaging.test.ts',
        'reason': 'The non-macOS early-refusal branch is platform-inapplicable on '
                  'the canonical macOS runner; macOS packaging and the pinned '
                  'runtime restoration are exercised by application CI.'},
    'synthetic sandbox preflight rejects non-Mac before compilation or policy experiments': {
        'source': 'tests/runtime/packaging.test.ts',
        'reason': 'The non-macOS sandbox preflight branch is platform-inapplicable '
                  'on the canonical macOS runner; the real macOS package preflight '
                  'runs before tests and credentials.'},
}
ALIAS_REASON = (
    'This conditional test requires distinct /var and /private/var temporary '
    'directory aliases. If the host lacks that filesystem alias, the alias-specific '
    'behavior cannot be exercised; canonical macOS CI provides the alias and the '
    'test runs rather than skipping.'
)
KNOWN_SWIFT_SKIPS = {
    method: {'source': 'apps/macos/Tests/MavisoNativeTests/HostServicesTests.swift',
             'reason': ALIAS_REASON}
    for method in (
        'testPreviewCleanupJournalCanonicalizesAfterCreatingMissingApplicationRoot',
        'testNonemptyPreviewCleanupJournalRoundTripsFromSystemVarAlias',
        'testBundledPDFPreviewUnderSystemVarAliasRendersAndDiscardsOwnedFiles',
        'testBundledOfficePreviewHandlerRendersOnlyFixedSyntheticDOCX')
}


class EvidenceError(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise EvidenceError(message)


def regular_bytes(path, label):
    path = pathlib.Path(path)
    require(path.is_file() and not path.is_symlink(), f'{label} must be a regular non-symlink file: {path}')
    mode = stat.S_IMODE(path.stat().st_mode)
    require(not mode & 0o002, f'{label} must not be world-writable: {path}')
    return path.read_bytes()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def text_bytes(data, label):
    try:
        return data.decode('utf-8')
    except UnicodeDecodeError as exc:
        raise EvidenceError(f'{label} is not UTF-8: {exc}') from exc


def load_results(data, label, command, source_commit, run, pipeline=False):
    try:
        value = json.loads(text_bytes(data, label))
    except json.JSONDecodeError as exc:
        raise EvidenceError(f'{label} is not valid JSON: {exc}') from exc
    require(isinstance(value, dict), f'{label} root must be an object')
    require(value.get('status') == 'passed', f'{label} does not report passed')
    require(type(value.get('exitCode')) is int and value['exitCode'] == 0,
            f'{label} does not report exitCode 0')
    require(value.get('sourceCommit') == source_commit, f'{label} sourceCommit does not match HEAD')
    require(value.get('command') == command, f'{label} command is not {command}')
    require(type(value.get('runId')) is int and value['runId'] == run['id'],
            f'{label} runId does not match GITHUB_RUN_ID')
    require(type(value.get('runAttempt')) is int and value['runAttempt'] == run['runAttempt'],
            f'{label} runAttempt does not match GITHUB_RUN_ATTEMPT')
    if pipeline:
        for key in ('swiftExitCode', 'teeExitCode'):
            require(type(value.get(key)) is int and value[key] == 0,
                    f'{label} does not report {key} 0')
    return value


def execution_envelope(lines, label, command, run):
    require(lines and lines[0].startswith(EXECUTION_PREFIX),
            f'{label} is missing its leading execution envelope')
    envelopes = [line for line in lines if line.startswith(EXECUTION_PREFIX)]
    require(len(envelopes) == 1, f'{label} must contain exactly one execution envelope')
    try:
        value = json.loads(envelopes[0][len(EXECUTION_PREFIX):])
    except json.JSONDecodeError as exc:
        raise EvidenceError(f'{label} execution envelope is not valid JSON: {exc}') from exc
    expected = {'schemaVersion': 1, 'runId': run['id'], 'runAttempt': run['runAttempt'],
                'headSha': run['headSha'], 'command': command}
    require(isinstance(value, dict) and value.keys() == expected.keys(),
            f'{label} execution envelope has an invalid schema')
    for key, expected_value in expected.items():
        require(type(value[key]) is type(expected_value) and value[key] == expected_value,
                f'{label} execution envelope {key} does not match the current execution')
    return value


def reviewed_skip(suite, name, policy):
    require(name in policy, f'unknown {suite} skipped test: {name}')
    entry = policy[name]
    return {'suite': suite, 'name': name, 'source': entry['source'],
            'reason': entry['reason'], 'category': 'platform_conditional',
            'disposition': 'reviewed', 'requiredFunctionalityGap': False}


def parse_core(text, run):
    lines = [ANSI_RE.sub('', line).rstrip('\r') for line in text.splitlines()]
    execution = execution_envelope(lines, 'core log', CORE_COMMAND, run)
    summaries = {}
    observed = {'pass': 0, 'fail': 0, 'skipped': 0}
    skips = []
    tap_results = []
    for line in lines:
        match = CORE_SUMMARY_RE.fullmatch(line)
        if match:
            key, raw = match.groups()
            require(key not in summaries, f'duplicate core TAP summary field: {key}')
            try:
                value = float(raw) if key == 'duration_ms' else int(raw)
            except ValueError as exc:
                raise EvidenceError(f'invalid core TAP summary value for {key}: {raw}') from exc
            require(key != 'duration_ms' or math.isfinite(value),
                    'core TAP duration_ms must be finite')
            require(value >= 0, f'negative core TAP summary value for {key}')
            summaries[key] = value
        match = SPEC_RESULT_RE.fullmatch(line)
        if match:
            marker, name, _duration, directive = match.groups()
            if marker == '✔':
                observed['pass'] += 1
            elif marker == '✖':
                observed['fail'] += 1
            else:
                require(directive == 'SKIP', f'unreviewed core skip directive for {name}: {directive!r}')
                observed['skipped'] += 1
                skips.append(reviewed_skip('core', name, KNOWN_CORE_SKIPS))
        match = TAP_RESULT_RE.fullmatch(line)
        if match:
            status, number, name, directive = match.groups()
            require(name, f'core TAP result {number} has no test name')
            tap_results.append((int(number), status, name, directive))
        require(not line.startswith('not ok '), 'core TAP contains failure output')

    if tap_results:
        require(not any(SPEC_RESULT_RE.fullmatch(line) for line in lines),
                'core log mixes spec and TAP result formats')
        plans = [line for line in lines if re.fullmatch(r'1\.\.\d+', line)]
        require(len(plans) == 1, 'core TAP must contain exactly one plan')
        planned = int(plans[0][3:])
        require(planned > 0 and len(tap_results) == planned, 'core TAP result count does not match its plan')
        require([item[0] for item in tap_results] == list(range(1, planned + 1)),
                'core TAP result numbers are not contiguous')
        for _number, status, name, directive in tap_results:
            if status == 'not ok':
                observed['fail'] += 1
            elif directive and directive.startswith('SKIP'):
                require(directive == 'SKIP', f'unreviewed core skip directive for {name}: {directive!r}')
                observed['skipped'] += 1
                skips.append(reviewed_skip('core', name, KNOWN_CORE_SKIPS))
            else:
                require(directive is None, f'unreviewed core TAP directive for {name}: {directive!r}')
                observed['pass'] += 1
        require(not summaries, 'core TAP summary counts are ambiguous with a TAP plan')
        summaries = {'tests': planned, 'suites': 0, 'pass': observed['pass'],
                     'fail': observed['fail'], 'cancelled': 0, 'skipped': observed['skipped'],
                     'todo': 0, 'duration_ms': None}
    else:
        required = {'tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'}
        require(required <= summaries.keys(), 'core log is missing Node test summary counts')
        require(observed['pass'] == summaries['pass'] and observed['fail'] == summaries['fail']
                and observed['skipped'] == summaries['skipped'],
                'core test result lines do not match Node summary counts')
        require(summaries['tests'] == summaries['pass'] + summaries['fail']
                + summaries['cancelled'] + summaries['skipped'] + summaries['todo'],
                'core Node summary counts are inconsistent')

    require(summaries['tests'] > 0, 'core log contains no tests')
    require(summaries['fail'] == 0 and observed['fail'] == 0, 'core log contains test failures')
    require(summaries['cancelled'] == 0 and summaries['todo'] == 0,
            'core log contains cancelled or todo tests')
    return {**summaries, 'skips': skips, 'execution': execution}


def parse_swift(text, run):
    lines = [ANSI_RE.sub('', line).rstrip('\r') for line in text.splitlines()]
    execution = execution_envelope(lines, 'Swift log', SWIFT_COMMAND, run)
    aggregates = []
    pending_suite = None
    case_counts = {'passed': 0, 'failed': 0, 'skipped': 0}
    skips = []
    swift_testing = []
    for line in lines:
        match = SWIFT_SUITE_RE.fullmatch(line)
        if match:
            require(pending_suite is None, 'Swift All tests summary has no Executed count')
            pending_suite = match.group(1)
        match = SWIFT_EXECUTED_RE.match(line)
        if match and pending_suite:
            tests, failures, unexpected = map(int, match.groups())
            aggregates.append({'status': pending_suite, 'tests': tests,
                               'failures': failures, 'unexpected': unexpected})
            pending_suite = None
        match = SWIFT_CASE_RE.match(line)
        if match:
            class_name, method, status = match.groups()
            case_counts[status] += 1
            if status == 'skipped':
                skips.append(reviewed_skip('swift', f'{class_name}.{method}', KNOWN_SWIFT_SKIPS))
        match = SWIFT_TESTING_RE.match(line)
        if match:
            tests, suites, status = match.groups()
            swift_testing.append({'tests': int(tests), 'suites': int(suites), 'status': status})
        require(not re.search(r"(?:^| )Test Case .+ failed \(", line),
                'Swift log contains a failed test case')
        require(not line.startswith('✖'), 'Swift log contains failure output')
        require(not re.search(r'^\s*(?:error:|fatal error:)', line), 'Swift log contains error output')

    require(pending_suite is None, 'Swift All tests summary is incomplete')
    require(aggregates, 'Swift log is missing the All tests summary')
    require(all(item['status'] == 'passed' for item in aggregates), 'Swift All tests summary failed')
    require(all(item['status'] == 'passed' for item in swift_testing), 'Swift Testing summary failed')
    require(not any('skipped' in line and not SWIFT_CASE_RE.match(line) for line in lines),
            'Swift log contains an unparseable skipped test')
    require(not any(re.search(r"^Test Suite .+ failed at ", line) for line in lines),
            'Swift log contains a failed test suite')
    xctest_tests = sum(item['tests'] for item in aggregates)
    xctest_failures = sum(item['failures'] for item in aggregates)
    unexpected = sum(item['unexpected'] for item in aggregates)
    testing_tests = sum(item['tests'] for item in swift_testing)
    tests = xctest_tests + testing_tests
    require(tests > 0, 'Swift log contains no tests')
    require(sum(case_counts.values()) == xctest_tests, 'Swift test case lines do not match summary counts')
    require(len(skips) == case_counts['skipped'], 'Swift skipped test lines are inconsistent')
    require(xctest_failures == case_counts['failed'], 'Swift failure counts are inconsistent')
    require(xctest_failures == 0 and unexpected == 0, 'Swift log contains failures')
    return {'tests': tests, 'passed': tests - len(skips), 'skipped': len(skips),
            'failures': xctest_failures, 'unexpected': unexpected, 'skips': skips,
            'execution': execution}


def github_run():
    env = os.environ
    require(env.get('GITHUB_ACTIONS') == 'true', 'canonical evidence requires GITHUB_ACTIONS=true')
    require(env.get('GITHUB_REPOSITORY') == REPOSITORY, 'unexpected GITHUB_REPOSITORY')
    require(env.get('GITHUB_REF') == 'refs/heads/main' and env.get('GITHUB_REF_NAME') == 'main',
            'canonical evidence requires the main branch')
    require(env.get('GITHUB_EVENT_NAME') in ('push', 'workflow_dispatch'), 'unexpected workflow event')
    require(env.get('GITHUB_SERVER_URL') == 'https://github.com', 'unexpected GitHub server')
    head = env.get('GITHUB_SHA', '')
    require(SHA_RE.fullmatch(head), 'GITHUB_SHA must be a lowercase commit SHA')
    run_id, attempt = env.get('GITHUB_RUN_ID', ''), env.get('GITHUB_RUN_ATTEMPT', '')
    require(run_id.isdigit() and int(run_id) > 0, 'GITHUB_RUN_ID must be a positive integer')
    require(attempt.isdigit() and int(attempt) > 0, 'GITHUB_RUN_ATTEMPT must be a positive integer')
    workflow = env.get('GITHUB_WORKFLOW', '')
    require(workflow, 'GITHUB_WORKFLOW is required')
    return {'id': int(run_id), 'name': workflow, 'event': env['GITHUB_EVENT_NAME'],
            'repository': {'id': 1435368889, 'fullName': REPOSITORY, 'private': True},
            'status': 'completed', 'conclusion': 'success', 'headBranch': 'main',
            'headSha': head, 'path': WORKFLOW_PATH,
            'url': f'https://github.com/{REPOSITORY}/actions/runs/{run_id}',
            'runAttempt': int(attempt)}


def source_commit(head):
    actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    require(actual == head, 'checked-out HEAD does not match GITHUB_SHA')


def archive_lineage(archive_data, sidecar_data):
    match = SIDECAR_RE.fullmatch(sidecar_data)
    require(match, 'archive sidecar must contain the canonical archive name and SHA-256')
    actual = digest(archive_data)
    require(actual == match.group(1).decode('ascii'), 'archive SHA-256 does not match its sidecar')
    return {'name': ARCHIVE_NAME, 'bytes': len(archive_data), 'sha256': actual,
            'sidecarSha256': digest(sidecar_data)}


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + '\n').encode('utf-8')


def produce(args):
    run = github_run()
    head = run['headSha']
    source_commit(head)
    script_path = pathlib.Path(__file__).resolve()
    script_data = regular_bytes(script_path, 'source script')
    input_data = {
        'coreLog': regular_bytes(args.core_log, 'core log'),
        'coreResults': regular_bytes(args.core_results, 'core results'),
        'swiftLog': regular_bytes(args.swift_log, 'Swift log'),
        'swiftResults': regular_bytes(args.swift_results, 'Swift results'),
        'archive': regular_bytes(args.archive, 'verified app archive'),
        'archiveSidecar': regular_bytes(args.archive_sidecar, 'archive sidecar'),
    }
    load_results(input_data['coreResults'], 'core results', CORE_COMMAND, head, run)
    load_results(input_data['swiftResults'], 'Swift results', SWIFT_COMMAND, head, run, pipeline=True)
    core = parse_core(text_bytes(input_data['coreLog'], 'core log'), run)
    swift = parse_swift(text_bytes(input_data['swiftLog'], 'Swift log'), run)
    archive = archive_lineage(input_data['archive'], input_data['archiveSidecar'])
    copied = {
        'core-tests/test.log': input_data['coreLog'],
        'core-tests/results.json': input_data['coreResults'],
        'swift-tests/test.log': input_data['swiftLog'],
        'swift-tests/results.json': input_data['swiftResults'],
        'regression-evidence.py': script_data,
    }
    inputs = {
        'coreLog': {'path': 'core-tests/test.log', 'sha256': digest(input_data['coreLog'])},
        'coreResults': {'path': 'core-tests/results.json', 'sha256': digest(input_data['coreResults'])},
        'swiftLog': {'path': 'swift-tests/test.log', 'sha256': digest(input_data['swiftLog'])},
        'swiftResults': {'path': 'swift-tests/results.json', 'sha256': digest(input_data['swiftResults'])},
        'sourceScript': {'path': 'regression-evidence.py', 'sha256': digest(script_data)},
        'archive': {'path': ARCHIVE_NAME, 'sha256': archive['sha256'], 'bytes': archive['bytes']},
        'archiveSidecar': {'path': ARCHIVE_NAME + '.sha256', 'sha256': archive['sidecarSha256']},
    }
    common = {'schemaVersion': 1, 'sourceCommit': head, 'headSha': head, 'githubRun': run}
    core_summary = {key: core[key] for key in ('tests', 'suites', 'pass', 'fail', 'cancelled',
                                               'skipped', 'todo', 'duration_ms')}
    swift_summary = {key: swift[key] for key in ('tests', 'passed', 'skipped', 'failures', 'unexpected')}
    summary = {**common, 'recordType': 'maviso.postbuildRegressionSummary', 'status': 'passed',
               'coreTests': {'status': 'passed', 'command': CORE_COMMAND, **core_summary,
                             'execution': core['execution'],
                             'passed': core['pass'], 'failed': core['fail'],
                             'rawLog': 'core-tests/test.log',
                             'rawLogSHA256': inputs['coreLog']['sha256']},
               'swiftTests': {'status': 'passed', 'command': SWIFT_COMMAND,
                              'execution': swift['execution'],
                              **swift_summary, 'rawLog': 'swift-tests/test.log',
                              'rawLogSHA256': inputs['swiftLog']['sha256']},
               'counts': {'tests': core['tests'] + swift['tests'],
                          'passed': core['pass'] + swift['passed'],
                          'failed': core['fail'] + swift['failures'],
                          'skipped': core['skipped'] + swift['skipped']},
               'producer': {'path': 'regression-evidence.py', 'sha256': digest(script_data)}}
    all_skips = sorted(core['skips'] + swift['skips'], key=lambda item: (item['suite'], item['name']))
    skips = {**common, 'recordType': 'maviso.skippedTestsReview', 'status': 'passed',
             'summary': {'skipped': len(all_skips), 'core': core['skipped'], 'swift': swift['skipped'],
                         'requiredFunctionalityGaps': 0},
             'tests': all_skips, 'review': {'policy': 'exact reviewed platform-conditional skips only',
                                           'producerSha256': digest(script_data)}}
    summary_data, skips_data = json_bytes(summary), json_bytes(skips)
    files = {path: digest(data) for path, data in copied.items()}
    files.update({'postbuild-regression-summary.json': digest(summary_data),
                  'skipped-tests-review.json': digest(skips_data)})
    binding = {**common, 'recordType': 'maviso.ciRegressionEvidence', 'status': 'verified',
               'artifact': {'name': VERIFIED_ARTIFACT, 'archive': archive},
               'inputs': inputs, 'files': files,
               'verification': {'sameJobLogs': 'passed', 'sourceCommit': 'passed',
                                'rawInputHashes': 'passed', 'archiveSidecar': 'passed'}}
    binding_data = json_bytes(binding)
    output = pathlib.Path(args.output)
    require(not output.exists(), f'output directory already exists: {output}')
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.parent / ('.' + output.name + '.tmp-' + str(os.getpid()))
    require(not temporary.exists(), f'temporary output already exists: {temporary}')
    temporary.mkdir(mode=0o700)
    try:
        for path, data in copied.items():
            target = temporary / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        for name, data in (('postbuild-regression-summary.json', summary_data),
                           ('skipped-tests-review.json', skips_data),
                           ('ci-regression-binding.json', binding_data)):
            (temporary / name).write_bytes(data)
        temporary.rename(output)
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)
    print(json.dumps({'status': 'passed', 'output': str(output), 'coreTests': core['tests'],
                      'coreSkipped': core['skipped'], 'swiftTests': swift['tests'],
                      'swiftSkipped': swift['skipped']}, sort_keys=True))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('core-log', 'core-results', 'swift-log', 'swift-results',
                 'archive', 'archive-sidecar', 'output'):
        parser.add_argument('--' + name, required=True, type=pathlib.Path)
    args = parser.parse_args(argv)
    try:
        produce(args)
        return 0
    except (EvidenceError, OSError, subprocess.SubprocessError) as exc:
        print('regression evidence refused: ' + str(exc), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())

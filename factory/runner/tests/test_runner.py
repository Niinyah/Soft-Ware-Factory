"""Tests for factory/runner/runner.py.

Run from the repo root:  python3 -m unittest discover factory/runner/tests

GitHub is replaced by a local bare repo (RUNNER_REMOTE_URL) and the coding
agent by tests/fake_agent.py (RUNNER_AGENT_CMD).
"""

import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import runner  # noqa: E402

runner.LOG_REQUESTS = False

FAKE = os.path.join(HERE, "fake_agent.py")
SECRET = "test-secret"
HAS_NODE = shutil.which("node") is not None

PASSING_TEST = (
    "import { test } from 'node:test';\n"
    "import assert from 'node:assert/strict';\n"
    "test('ok', () => assert.equal(1, 1));\n")


def sh(cwd, *args):
    return subprocess.run(list(args), cwd=cwd, check=True, text=True,
                          stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE).stdout


def make_origin(root):
    """A bare repo whose main has CLAUDE.md, a passing test and .github/."""
    bare = os.path.join(root, "origin.git")
    seed = os.path.join(root, "seed")
    sh(root, "git", "init", "-q", "--bare", "-b", "main", bare)
    sh(root, "git", "init", "-q", "-b", "main", seed)
    files = {"CLAUDE.md": "# Rules\n",
             "app/tests/sample.test.js": PASSING_TEST,
             ".github/README.md": "ci\n"}
    for path, content in files.items():
        full = os.path.join(seed, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w") as f:
            f.write(content)
    sh(seed, "git", "add", "-A")
    sh(seed, "git", "-c", "user.name=t", "-c", "user.email=t@t", "commit",
       "-q", "-m", "init")
    sh(seed, "git", "push", "-q", bare, "main")
    return bare


def remote_branches(bare):
    out = sh(bare, "git", "for-each-ref", "--format=%(refname:short)",
             "refs/heads")
    return set(out.split())


class RunnerTestCase(unittest.TestCase):
    timeout_min = "1"

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="runner-test-")
        self.home = os.path.join(self.tmp, "home")
        os.makedirs(self.home)
        self.bare = make_origin(self.tmp)
        # A runner secret in the runner's own environment: the agent must not
        # inherit it.
        self._old_token = os.environ.get("RUNNER_GITHUB_TOKEN")
        os.environ["RUNNER_GITHUB_TOKEN"] = "must-not-leak"

    def tearDown(self):
        if self._old_token is None:
            os.environ.pop("RUNNER_GITHUB_TOKEN", None)
        else:
            os.environ["RUNNER_GITHUB_TOKEN"] = self._old_token
        shutil.rmtree(self.tmp, ignore_errors=True)

    def make_runner(self, mode, *extra, timeout_min=None):
        cmd = " ".join(shlex.quote(a) for a in
                       [sys.executable, FAKE, mode] + list(extra))
        config = runner.Config({
            "RUNNER_SECRET": SECRET,
            "RUNNER_REPO": "owner/name",
            "RUNNER_REMOTE_URL": self.bare,
            "RUNNER_HOME": self.home,
            "RUNNER_TIMEOUT_MIN": timeout_min or self.timeout_min,
            "RUNNER_AGENT_CMD": cmd,
        })
        return runner.Runner(config)

    def run_task(self, mode, issue=7, *extra, **kw):
        r = self.make_runner(mode, *extra, **kw)
        task = {"issue": issue, "title": "T", "spec": "Build the thing.",
                "discussion": "HUMAN: use blue"}
        self.assertTrue(r.try_start(task, background=False))
        self.assertEqual(r.health(), {"busy": False, "issue": None})
        return r, r.results[str(issue)]

    def seen(self):
        with open(os.path.join(self.home, "work", "agent-seen.json")) as f:
            return json.load(f)


class JobTests(RunnerTestCase):

    @unittest.skipUnless(HAS_NODE, "node is not installed")
    def test_done_runs_tests_and_pushes(self):
        r, res = self.run_task("done")
        self.assertEqual(res["status"], "done", res)
        self.assertEqual(res["summary"], "Built the feature.")
        self.assertIsNone(res["reason"])
        self.assertIsNone(res["question"])
        self.assertEqual(res["branch"], "issue-7")
        self.assertGreaterEqual(res["tests"]["passed"], 1)
        self.assertEqual(res["tests"]["failed"], 0)
        self.assertFalse(res["flagged"])
        self.assertEqual(res["flagged_files"], [])
        self.assertIn("issue-7", remote_branches(self.bare))
        log = sh(self.bare, "git", "log", "--format=%s", "issue-7")
        self.assertIn("Add feature", log)
        self.assertTrue(os.path.exists(os.path.join(self.home, res["log"])))
        self.assertTrue(res["log"].startswith("logs/issue-7-"))
        # main is never touched.
        self.assertNotIn("Add feature",
                         sh(self.bare, "git", "log", "--format=%s", "main"))

    @unittest.skipUnless(HAS_NODE, "node is not installed")
    def test_agent_gets_prompt_permissions_and_no_secrets(self):
        self.run_task("done")
        seen = self.seen()
        prompt = seen["prompt"]
        self.assertLess(prompt.index("Build the thing."),
                        prompt.index("HUMAN: use blue"))
        self.assertIn("Follow CLAUDE.md. Commit your work on this branch with "
                      "git. Do not push.", prompt)
        self.assertIn('{"status":"done|question|stuck","summary":"...",'
                      '"question":"...or null"}', prompt)
        argv = seen["argv"]
        self.assertIn("--output-format", argv)
        self.assertEqual(argv[argv.index("--permission-mode") + 1],
                         "acceptEdits")
        allowed = argv[argv.index("--allowedTools") + 1:
                       argv.index("--disallowedTools")]
        self.assertEqual(allowed, runner.ALLOWED_TOOLS)
        self.assertEqual(argv[argv.index("--disallowedTools") + 1:],
                         runner.DISALLOWED_TOOLS)
        self.assertEqual(seen["env_runner"], [])

    def test_question_is_pushed(self):
        r, res = self.run_task("question")
        self.assertEqual(res["status"], "question")
        self.assertEqual(res["question"], "Which colour?")
        self.assertIsNone(res["tests"])
        self.assertIn("issue-7", remote_branches(self.bare))

    def test_stuck_is_not_pushed(self):
        r, res = self.run_task("stuck")
        self.assertEqual(res["status"], "stuck")
        self.assertEqual(res["reason"], "agent stuck")
        self.assertEqual(res["summary"], "Cannot do it.")
        self.assertNotIn("issue-7", remote_branches(self.bare))

    def test_invalid_output(self):
        r, res = self.run_task("invalid")
        self.assertEqual(res["status"], "stuck")
        self.assertEqual(res["reason"], "no status line")

    def test_result_without_status_line(self):
        r, res = self.run_task("no-status")
        self.assertEqual(res["status"], "stuck")
        self.assertEqual(res["reason"], "no status line")

    def test_timeout_kills_process_group(self):
        pidfile = os.path.join(self.tmp, "child.pid")
        start = time.time()
        r, res = self.run_task("timeout", 7, pidfile, timeout_min="0.05")
        self.assertLess(time.time() - start, 30)
        self.assertEqual(res["status"], "stuck")
        self.assertEqual(res["reason"], "timeout")
        with open(pidfile) as f:
            child = int(f.read())
        time.sleep(0.2)
        with self.assertRaises(ProcessLookupError):
            os.kill(child, 0)  # the agent's own child was killed too
        self.assertNotIn("issue-7", remote_branches(self.bare))

    def test_done_without_commits_is_no_change(self):
        r, res = self.run_task("nochange")
        self.assertEqual(res["status"], "stuck")
        self.assertEqual(res["reason"], "no change")
        self.assertNotIn("issue-7", remote_branches(self.bare))

    @unittest.skipUnless(HAS_NODE, "node is not installed")
    def test_failing_tests(self):
        r, res = self.run_task("failtests")
        self.assertEqual(res["status"], "stuck")
        self.assertEqual(res["reason"], "tests failed")
        self.assertGreaterEqual(res["tests"]["failed"], 1)
        self.assertIn("fail", res["tests"]["tail"])
        self.assertLessEqual(len(res["tests"]["tail"].splitlines()), 40)
        self.assertNotIn("issue-7", remote_branches(self.bare))

    @unittest.skipUnless(HAS_NODE, "node is not installed")
    def test_flags_existing_tests_and_github(self):
        r, res = self.run_task("flagged")
        self.assertEqual(res["status"], "done")
        self.assertTrue(res["flagged"])
        self.assertEqual(res["flagged_files"],
                         [".github/workflows/x.yml", "app/tests/sample.test.js"])

    @unittest.skipUnless(HAS_NODE, "node is not installed")
    def test_retry_continues_existing_branch(self):
        self.run_task("done")
        r, res = self.run_task("done-again")
        self.assertEqual(res["status"], "done", res)
        log = sh(self.bare, "git", "log", "--format=%s", "issue-7")
        self.assertIn("Add feature", log)
        self.assertIn("Add more", log)

    @unittest.skipUnless(HAS_NODE, "node is not installed")
    def test_agent_hooks_do_not_run_on_push(self):
        r, res = self.run_task("hook")
        self.assertEqual(res["status"], "done", res)
        self.assertFalse(os.path.exists(os.path.join(self.home, "work",
                                                     "hook-ran")))

    def test_results_survive_restart(self):
        r, res = self.run_task("stuck")
        again = self.make_runner("stuck")
        self.assertEqual(again.pending_results(), [res])
        self.assertTrue(again.acknowledge(7))
        self.assertEqual(self.make_runner("stuck").pending_results(), [])

    def test_interrupted_job_reported_after_restart(self):
        with open(os.path.join(self.home, "state.json"), "w") as f:
            json.dump({"current": {"issue": 3, "started_at": "x"},
                       "results": {}}, f)
        r = self.make_runner("stuck")
        self.assertEqual(r.health(), {"busy": False, "issue": None})
        [res] = r.pending_results()
        self.assertEqual((res["issue"], res["status"], res["reason"]),
                         (3, "stuck", "runner restarted"))


class HttpTests(RunnerTestCase):

    def start_server(self, mode, *extra, **kw):
        self.runner = self.make_runner(mode, *extra, **kw)
        self.server = runner.make_server(self.runner, host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        if hasattr(self, "server"):
            self.stop_server()
        super().tearDown()

    def stop_server(self):
        self.runner.shutdown()
        deadline = time.time() + 30
        while self.runner.health()["busy"] and time.time() < deadline:
            time.sleep(0.05)
        self.server.shutdown()
        self.server.server_close()

    def call(self, method, path, body=None, secret=SECRET):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            "http://127.0.0.1:%d%s" % (self.port, path), data=data,
            method=method)
        if secret is not None:
            req.add_header("X-Runner-Secret", secret)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def wait_idle(self):
        deadline = time.time() + 60
        while time.time() < deadline:
            if not self.call("GET", "/health")[1]["busy"]:
                return
            time.sleep(0.05)
        self.fail("runner stayed busy")

    TASK = {"issue": 5, "title": "T", "spec": "Do it.", "discussion": ""}

    def test_401_without_or_with_wrong_secret(self):
        self.start_server("stuck")
        for secret in (None, "wrong", ""):
            for method, path, body in (("GET", "/health", None),
                                       ("GET", "/results", None),
                                       ("POST", "/tasks", self.TASK),
                                       ("DELETE", "/results/5", None)):
                code, _ = self.call(method, path, body, secret=secret)
                self.assertEqual(code, 401, (secret, method, path))
        self.assertEqual(self.runner.health()["busy"], False)

    def test_409_when_busy(self):
        self.start_server("timeout", os.path.join(self.tmp, "c.pid"),
                          timeout_min="1")
        self.assertEqual(self.call("POST", "/tasks", self.TASK),
                         (202, {"status": "started"}))
        self.assertEqual(self.call("GET", "/health"),
                         (200, {"busy": True, "issue": 5}))
        code, body = self.call("POST", "/tasks", dict(self.TASK, issue=6))
        self.assertEqual(code, 409)
        self.assertEqual(body["issue"], 5)

    def test_task_result_acknowledge(self):
        self.start_server("stuck")
        self.assertEqual(self.call("GET", "/results"), (200, []))
        self.assertEqual(self.call("POST", "/tasks", self.TASK)[0], 202)
        self.wait_idle()
        code, results = self.call("GET", "/results")
        self.assertEqual(code, 200)
        self.assertEqual([(x["issue"], x["status"]) for x in results],
                         [(5, "stuck")])
        self.assertEqual(self.call("DELETE", "/results/5"),
                         (200, {"acknowledged": 5}))
        self.assertEqual(self.call("GET", "/results"), (200, []))
        self.assertEqual(self.call("DELETE", "/results/5")[0], 404)

    def test_bad_requests(self):
        self.start_server("stuck")
        for body in ({"spec": "x"}, {"issue": "5", "spec": "x"},
                     {"issue": True, "spec": "x"}, {"issue": 0, "spec": "x"},
                     {"issue": 5, "spec": ""}, {"issue": 5, "spec": 3}, []):
            self.assertEqual(self.call("POST", "/tasks", body)[0], 400, body)
        self.assertEqual(self.call("GET", "/nope")[0], 404)
        self.assertFalse(self.runner.health()["busy"])


class ParsingTests(unittest.TestCase):

    def test_status_line_is_last_json_line_with_status(self):
        text = ('{"status":"question","summary":"a","question":"q"}\n'
                "more text\n"
                '```\n{"status":"done","summary":"b","question":null}\n```')
        self.assertEqual(runner.parse_status_line(text)["status"], "done")
        self.assertEqual(runner.parse_status_line(
            'x\n`{"status":"stuck","summary":"s"}`')["status"], "stuck")

    def test_invalid_status_lines(self):
        self.assertIsNone(runner.parse_status_line("no json here"))
        self.assertIsNone(runner.parse_status_line('{"summary":"x"}'))
        self.assertIsNone(runner.parse_status_line('{"status":"maybe"}'))
        self.assertIsNone(runner.parse_status_line(None))
        self.assertIsNone(runner.parse_agent_output("not json"))
        self.assertIsNone(runner.parse_agent_output('["list"]'))
        self.assertIsNone(runner.parse_agent_output('{"result": 3}'))

    def test_test_counts_tap_and_spec(self):
        tap = "TAP version 13\n# tests 4\n# pass 3\n# fail 1\n"
        spec = "ℹ tests 4\nℹ pass 4\nℹ fail 0\n"
        self.assertEqual(runner.parse_test_counts(tap), (3, 1))
        self.assertEqual(runner.parse_test_counts(spec), (4, 0))
        self.assertEqual(runner.parse_test_counts("boom"), (None, None))

    def test_flagged_paths(self):
        diff = ("A\tapp/tests/new.test.js\nM\tapp/tests/old.test.js\n"
                "D\tapp/tests/gone.test.js\nA\t.github/workflows/ci.yml\n"
                "M\tapp/engine/board.js\n")
        self.assertEqual(runner.flagged_paths(diff),
                         [".github/workflows/ci.yml", "app/tests/gone.test.js",
                          "app/tests/old.test.js"])

    def test_env_file(self):
        with tempfile.NamedTemporaryFile("w", suffix=".env",
                                         delete=False) as f:
            f.write("# comment\nRUNNER_X_TEST_A='quoted'\n"
                    "export RUNNER_X_TEST_B=plain\nRUNNER_X_TEST_C=fromfile\n")
        os.environ["RUNNER_X_TEST_C"] = "fromenv"
        try:
            runner.load_env_file(f.name)
            self.assertEqual(os.environ["RUNNER_X_TEST_A"], "quoted")
            self.assertEqual(os.environ["RUNNER_X_TEST_B"], "plain")
            self.assertEqual(os.environ["RUNNER_X_TEST_C"], "fromenv")
        finally:
            os.remove(f.name)
            for k in ("A", "B", "C"):
                os.environ.pop("RUNNER_X_TEST_" + k, None)

    def test_config_defaults_and_problems(self):
        c = runner.Config({})
        self.assertEqual((c.port, c.timeout_min, c.agent_cmd),
                         (8787, 30.0, "claude"))
        self.assertEqual(len(c.problems()), 2)
        c = runner.Config({"RUNNER_REPO": "o/n", "RUNNER_SECRET": "s"})
        self.assertEqual(c.remote_url, "https://github.com/o/n.git")
        self.assertEqual(c.problems(), ["RUNNER_GITHUB_TOKEN is not set"])


if __name__ == "__main__":
    unittest.main()

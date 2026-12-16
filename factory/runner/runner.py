#!/usr/bin/env python3
"""Software-factory runner.

Checks out the repo on branch issue-N, runs the coding agent headless, checks
its work, pushes the branch and keeps the result until n8n acknowledges it.
One task at a time. Standard library only. See README.md next to this file.
"""

import base64
import datetime
import hmac
import ipaddress
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))

STATUSES = ("done", "question", "stuck")

ALLOWED_TOOLS = [
    "Read", "Edit", "Write", "Glob", "Grep",
    "Bash(node --test *)", "Bash(git status*)", "Bash(git diff*)",
    "Bash(git log*)", "Bash(git add *)", "Bash(git commit *)", "Bash(ls *)",
]
DISALLOWED_TOOLS = ["Bash(git push *)", "WebFetch", "WebSearch", "mcp__*"]

TEST_PATTERN = "app/tests/*.test.js"
TEST_TIMEOUT_S = 600
TAIL_LINES = 40
GIT_TIMEOUT_S = 300
LOG_REQUESTS = True


# --------------------------------------------------------------------------
# Configuration
# --------------------------------------------------------------------------

def load_env_file(path):
    """Read KEY=VALUE lines into os.environ. Variables already set win."""
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key.startswith("export "):
                key = key[len("export "):].strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            os.environ.setdefault(key, value)


class Config:
    def __init__(self, env=None):
        env = os.environ if env is None else env
        self.token = env.get("RUNNER_GITHUB_TOKEN", "")
        self.repo = env.get("RUNNER_REPO", "")
        self.secret = env.get("RUNNER_SECRET", "")
        self.host = (env.get("RUNNER_HOST") or "").strip() or "127.0.0.1"
        self.port = int(env.get("RUNNER_PORT") or 8787)
        self.timeout_min = float(env.get("RUNNER_TIMEOUT_MIN") or 30)
        self.agent_cmd = env.get("RUNNER_AGENT_CMD") or "claude"
        # For tests and special setups only: a different remote (e.g. a local
        # bare repo) and a different folder for work/, logs/ and state.json.
        self.remote_url = env.get("RUNNER_REMOTE_URL") or (
            "https://github.com/%s.git" % self.repo if self.repo else "")
        self.home = env.get("RUNNER_HOME") or HERE

    def problems(self):
        out = []
        if not self.secret:
            out.append("RUNNER_SECRET is not set")
        if not self.remote_url:
            out.append("RUNNER_REPO is not set")
        if self.remote_url.startswith("https://") and not self.token:
            out.append("RUNNER_GITHUB_TOKEN is not set")
        try:
            ipaddress.ip_address(self.host)
        except ValueError:
            out.append("RUNNER_HOST %r is not a valid IP address" % self.host)
        return out


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).replace(
        microsecond=0).isoformat().replace("+00:00", "Z")


def clean_env():
    """Environment for the agent and for test runs: no runner secrets."""
    return {k: v for k, v in os.environ.items()
            if not k.startswith("RUNNER_") and not k.startswith("GIT_CONFIG_")}


# --------------------------------------------------------------------------
# Parsing helpers (pure, unit-tested)
# --------------------------------------------------------------------------

def parse_status_line(text):
    """Return the last line of text that is a JSON object with a valid status."""
    if not isinstance(text, str):
        return None
    for line in reversed(text.splitlines()):
        line = line.strip().strip("`").strip()
        if not (line.startswith("{") and line.endswith("}")):
            continue
        try:
            obj = json.loads(line)
        except ValueError:
            continue
        if isinstance(obj, dict) and "status" in obj:
            if obj.get("status") in STATUSES:
                return obj
            return None  # last status line is invalid
    return None


def parse_agent_output(stdout):
    """stdout of `claude -p --output-format json` -> status dict or None."""
    try:
        data = json.loads(stdout)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    return parse_status_line(data.get("result"))


def parse_test_counts(output):
    """Pass/fail counts from node --test output (TAP or spec reporter)."""
    def last(name):
        found = re.findall(r"^\s*(?:#|ℹ)\s*%s\s+(\d+)\s*$" % name,
                           output, re.MULTILINE)
        return int(found[-1]) if found else None
    return last("pass"), last("fail")


def flagged_paths(name_status):
    """Files from `git diff --name-status` that the agent must not touch.

    Existing files under app/tests/ (modified or deleted; new test files are
    fine) and any change under .github/.
    """
    flagged = []
    for line in name_status.splitlines():
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        status, path = parts[0], parts[-1]
        if path.startswith(".github/"):
            flagged.append(path)
        elif path.startswith("app/tests/") and not status.startswith("A"):
            flagged.append(path)
    return sorted(set(flagged))


def build_prompt(spec, discussion):
    parts = ["# Specification", "", spec.strip(), ""]
    if discussion and discussion.strip():
        parts += ["# Discussion since the specification", "",
                  discussion.strip(), ""]
    parts.append(
        "Follow CLAUDE.md. Commit your work on this branch with git. "
        "Do not push. End with exactly one JSON line:\n"
        '{"status":"done|question|stuck","summary":"...",'
        '"question":"...or null"}')
    return "\n".join(parts)


def agent_command(agent_cmd, prompt):
    return (shlex.split(agent_cmd)
            + ["-p", prompt, "--output-format", "json",
               "--permission-mode", "acceptEdits",
               "--allowedTools"] + ALLOWED_TOOLS
            + ["--disallowedTools"] + DISALLOWED_TOOLS)


# --------------------------------------------------------------------------
# Runner: state and jobs
# --------------------------------------------------------------------------

class GitError(Exception):
    pass


class Runner:
    def __init__(self, config):
        self.config = config
        self.lock = threading.Lock()
        self.work_root = os.path.join(config.home, "work")
        self.logs_dir = os.path.join(config.home, "logs")
        self.state_path = os.path.join(config.home, "state.json")
        self.current = None      # {"issue": N, "started_at": ...}
        self.results = {}        # str(issue) -> result
        self.proc = None
        self._load_state()

    # ---- state -----------------------------------------------------------

    def _load_state(self):
        if not os.path.exists(self.state_path):
            return
        with open(self.state_path, encoding="utf-8") as f:
            state = json.load(f)
        self.results = state.get("results", {})
        interrupted = state.get("current")
        if interrupted:
            # The runner died during a job: report it instead of losing it.
            n = interrupted["issue"]
            self.results[str(n)] = self._result(
                n, "stuck", reason="runner restarted",
                summary="The runner stopped while this task was running.")
            self._save_state()

    def _save_state(self):
        os.makedirs(os.path.dirname(self.state_path), exist_ok=True)
        tmp = self.state_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"current": self.current, "results": self.results},
                      f, indent=2)
        os.replace(tmp, self.state_path)

    def health(self):
        with self.lock:
            return {"busy": self.current is not None,
                    "issue": self.current["issue"] if self.current else None}

    def pending_results(self):
        with self.lock:
            return sorted(self.results.values(), key=lambda r: r["finished_at"])

    def acknowledge(self, issue):
        with self.lock:
            if self.results.pop(str(issue), None) is None:
                return False
            self._save_state()
            return True

    def try_start(self, task, background=True):
        """Claim the runner for task. False if a task is already running."""
        with self.lock:
            if self.current is not None:
                return False
            self.current = {"issue": task["issue"], "started_at": now_iso()}
            self._save_state()
        if background:
            threading.Thread(target=self.run_job, args=(task,),
                             daemon=True).start()
        else:
            self.run_job(task)
        return True

    # ---- git -------------------------------------------------------------

    def _git_env(self):
        env = clean_env()
        env["GIT_TERMINAL_PROMPT"] = "0"
        # Never run hooks the agent may have written into .git/hooks.
        keys = [("core.hooksPath", os.devnull)]
        if self.config.token:
            # The token travels in an env var for git only; it is never written
            # to .git/config (which the agent can read) nor put on a command line.
            basic = base64.b64encode(
                ("x-access-token:%s" % self.config.token).encode()).decode()
            keys.append(("http.https://github.com/.extraheader",
                         "Authorization: Basic %s" % basic))
        env["GIT_CONFIG_COUNT"] = str(len(keys))
        for i, (k, v) in enumerate(keys):
            env["GIT_CONFIG_KEY_%d" % i] = k
            env["GIT_CONFIG_VALUE_%d" % i] = v
        return env

    def git(self, cwd, *args, check=True):
        p = subprocess.run(["git"] + list(args), cwd=cwd, env=self._git_env(),
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           text=True, timeout=GIT_TIMEOUT_S)
        if check and p.returncode != 0:
            raise GitError("git %s failed: %s" % (args[0], p.stderr.strip()))
        return p.stdout

    def _pristine_config(self, n):
        return os.path.join(self.work_root, "issue-%d.gitconfig" % n)

    def _restore_git_config(self, n, workdir):
        """Undo anything the agent changed in .git/config or .git/hooks."""
        shutil.copyfile(self._pristine_config(n),
                        os.path.join(workdir, ".git", "config"))
        hooks = os.path.join(workdir, ".git", "hooks")
        if os.path.isdir(hooks):
            for name in os.listdir(hooks):
                if not name.endswith(".sample"):
                    path = os.path.join(hooks, name)
                    if os.path.isdir(path):
                        shutil.rmtree(path)
                    else:
                        os.remove(path)

    def prepare_checkout(self, n):
        branch = "issue-%d" % n
        workdir = os.path.join(self.work_root, branch)
        os.makedirs(self.work_root, exist_ok=True)
        fresh = not (os.path.isdir(os.path.join(workdir, ".git"))
                     and os.path.exists(self._pristine_config(n)))
        if fresh:
            if os.path.exists(workdir):
                shutil.rmtree(workdir)
            self.git(self.work_root, "clone", "--quiet",
                     self.config.remote_url, workdir)
            shutil.copyfile(os.path.join(workdir, ".git", "config"),
                            self._pristine_config(n))
        else:
            self._restore_git_config(n, workdir)
            self.git(workdir, "fetch", "--quiet", "--prune", "origin")
        has_remote_branch = subprocess.run(
            ["git", "rev-parse", "--verify", "--quiet",
             "refs/remotes/origin/%s" % branch], cwd=workdir,
            env=self._git_env(), stdout=subprocess.DEVNULL).returncode == 0
        start = "origin/%s" % branch if has_remote_branch else "origin/main"
        self.git(workdir, "checkout", "--quiet", "--force", "-B", branch, start)
        self.git(workdir, "reset", "--quiet", "--hard", start)
        self.git(workdir, "clean", "--quiet", "-fd")
        return workdir, branch

    # ---- agent -----------------------------------------------------------

    def run_agent(self, workdir, prompt):
        """Run the agent. Returns (stdout, stderr, timed_out)."""
        cmd = agent_command(self.config.agent_cmd, prompt)
        proc = subprocess.Popen(cmd, cwd=workdir, env=clean_env(),
                                stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, start_new_session=True)
        self.proc = proc
        timed_out = False
        try:
            out, err = proc.communicate(timeout=self.config.timeout_min * 60)
        except subprocess.TimeoutExpired:
            timed_out = True
            kill_group(proc)
            out, err = proc.communicate()
        finally:
            self.proc = None
        return out or "", err or "", timed_out

    def run_tests(self, workdir):
        try:
            p = subprocess.run(["node", "--test", TEST_PATTERN], cwd=workdir,
                               env=clean_env(), stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True,
                               timeout=TEST_TIMEOUT_S, start_new_session=True)
            output, ok = p.stdout, p.returncode == 0
        except FileNotFoundError:
            output, ok = "node not found", False
        except subprocess.TimeoutExpired as e:
            partial = e.output or ""
            if isinstance(partial, bytes):
                partial = partial.decode(errors="replace")
            output, ok = partial + "\n[runner] test run timed out", False
        passed, failed = parse_test_counts(output)
        tail = "\n".join(output.rstrip().splitlines()[-TAIL_LINES:])
        if not ok and not failed:
            failed = 1  # failed run without a parsable count (crash, timeout)
        return {"passed": passed or 0, "failed": failed or 0, "tail": tail}, ok, output

    # ---- job -------------------------------------------------------------

    def _result(self, n, status, summary="", question=None, reason=None,
                tests=None, flagged_files=(), duration_s=0, log=None):
        return {
            "issue": n, "status": status, "summary": summary,
            "question": question if status == "question" else None,
            "reason": reason if status == "stuck" else None,
            "branch": "issue-%d" % n, "tests": tests,
            "flagged": bool(flagged_files), "flagged_files": list(flagged_files),
            "duration_s": int(round(duration_s)), "finished_at": now_iso(),
            "log": log,
        }

    def run_job(self, task):
        n = task["issue"]
        started = time.time()
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y%m%dT%H%M%SZ")
        log_rel = "logs/issue-%d-%s.log" % (n, stamp)
        os.makedirs(self.logs_dir, exist_ok=True)
        log_path = os.path.join(self.config.home, log_rel)
        notes = []

        def note(msg):
            notes.append("[runner %s] %s" % (now_iso(), msg))

        try:
            result = self._job(task, note, log_path)
        except Exception as e:  # never leave the runner busy
            note("error: %s" % e)
            result = {"status": "stuck", "reason": "runner error: %s" % e,
                      "summary": ""}
        note("result: %s%s" % (result["status"],
             " (%s)" % result["reason"] if result.get("reason") else ""))
        with open(log_path, "a", encoding="utf-8") as f:
            f.write("\n".join(notes) + "\n")

        final = self._result(
            n, result["status"], summary=result.get("summary") or "",
            question=result.get("question"), reason=result.get("reason"),
            tests=result.get("tests"),
            flagged_files=result.get("flagged_files", ()),
            duration_s=time.time() - started, log=log_rel)
        with self.lock:
            self.results[str(n)] = final
            self.current = None
            self._save_state()
        return final

    def _job(self, task, note, log_path):
        n = task["issue"]
        note("issue %d: preparing checkout" % n)
        workdir, branch = self.prepare_checkout(n)
        assert branch == "issue-%d" % n and branch != "main"

        prompt = build_prompt(task["spec"], task.get("discussion", ""))
        note("starting agent: %s (timeout %s min)"
             % (self.config.agent_cmd, self.config.timeout_min))
        out, err, timed_out = self.run_agent(workdir, prompt)
        with open(log_path, "w", encoding="utf-8") as f:
            f.write("=== prompt ===\n%s\n\n=== stdout ===\n%s\n\n"
                    "=== stderr ===\n%s\n\n" % (prompt, out, err))
        self._restore_git_config(n, workdir)

        if timed_out:
            return {"status": "stuck", "reason": "timeout", "summary": ""}

        parsed = parse_agent_output(out)
        if parsed is None:
            return {"status": "stuck", "reason": "no status line", "summary": ""}

        status = parsed["status"]
        summary = str(parsed.get("summary") or "")
        question = parsed.get("question")
        result = {"status": status, "summary": summary,
                  "question": question if isinstance(question, str) else None,
                  "reason": None}
        if status == "stuck":
            result["reason"] = "agent stuck"

        # The runner's own checks: do not trust the agent.
        diff = self.git(workdir, "diff", "--name-status", "--no-renames",
                        "origin/main...HEAD")
        result["flagged_files"] = flagged_paths(diff)
        if result["flagged_files"]:
            note("flagged: %s" % ", ".join(result["flagged_files"]))

        if status == "done":
            ahead = int(self.git(workdir, "rev-list", "--count",
                                 "origin/main..HEAD").strip() or 0)
            if ahead == 0:
                result.update(status="stuck", reason="no change")
                return result
            if os.path.isdir(os.path.join(workdir, "app", "tests")):
                note("running node --test '%s'" % TEST_PATTERN)
                tests, ok, output = self.run_tests(workdir)
                result["tests"] = tests
                with open(log_path, "a", encoding="utf-8") as f:
                    f.write("=== node --test ===\n%s\n\n" % output)
                if not ok:
                    result.update(status="stuck", reason="tests failed")
                    return result

        if result["status"] in ("done", "question"):
            note("pushing %s" % branch)
            try:
                self.git(workdir, "push", "--quiet", "--no-verify", "origin",
                         "refs/heads/%s:refs/heads/%s" % (branch, branch))
            except GitError as e:
                note(str(e))
                result.update(status="stuck", reason="push failed")
        return result

    def shutdown(self):
        proc = self.proc
        if proc is not None and proc.poll() is None:
            kill_group(proc)


def kill_group(proc):
    """Kill the agent and everything it started."""
    for sig, wait in ((signal.SIGTERM, 5), (signal.SIGKILL, 5)):
        try:
            os.killpg(proc.pid, sig)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=wait)
            # The leader is gone; make sure no child survived it.
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            return
        except subprocess.TimeoutExpired:
            continue


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

def validate_task(body):
    if not isinstance(body, dict):
        return "body must be a JSON object"
    n = body.get("issue")
    if not isinstance(n, int) or isinstance(n, bool) or n <= 0:
        return "issue must be a positive integer"
    if not isinstance(body.get("spec"), str) or not body["spec"].strip():
        return "spec must be a non-empty string"
    for key in ("title", "discussion"):
        if body.get(key) is not None and not isinstance(body[key], str):
            return "%s must be a string" % key
    return None


def make_handler(runner):
    class Handler(BaseHTTPRequestHandler):
        server_version = "FactoryRunner/1"

        def _send(self, code, payload):
            data = json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _authorized(self):
            given = self.headers.get("X-Runner-Secret", "")
            ok = bool(runner.config.secret) and hmac.compare_digest(
                given.encode(), runner.config.secret.encode())
            if not ok:
                self._send(401, {"error": "unauthorized"})
            return ok

        def do_GET(self):
            if not self._authorized():
                return
            if self.path == "/health":
                self._send(200, runner.health())
            elif self.path == "/results":
                self._send(200, runner.pending_results())
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self):
            if not self._authorized():
                return
            if self.path != "/tasks":
                return self._send(404, {"error": "not found"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"null")
            except ValueError:
                return self._send(400, {"error": "invalid JSON"})
            problem = validate_task(body)
            if problem:
                return self._send(400, {"error": problem})
            task = {"issue": body["issue"], "title": body.get("title") or "",
                    "spec": body["spec"],
                    "discussion": body.get("discussion") or ""}
            if not runner.try_start(task):
                return self._send(409, {"error": "busy", **runner.health()})
            self._send(202, {"status": "started"})

        def do_DELETE(self):
            if not self._authorized():
                return
            m = re.fullmatch(r"/results/(\d+)", self.path)
            if not m:
                return self._send(404, {"error": "not found"})
            if runner.acknowledge(int(m.group(1))):
                self._send(200, {"acknowledged": int(m.group(1))})
            else:
                self._send(404, {"error": "no such result"})

        def do_PUT(self):
            if self._authorized():
                self._send(405, {"error": "method not allowed"})

        do_PATCH = do_PUT

        def log_message(self, fmt, *args):
            if LOG_REQUESTS:
                    sys.stderr.write("[http] %s %s\n"
                                 % (self.address_string(), fmt % args))

    return Handler


def make_server(runner, host=None, port=None):
    host = runner.config.host if host is None else host
    port = runner.config.port if port is None else port
    return ThreadingHTTPServer((host, port), make_handler(runner))


def main():
    load_env_file(os.path.join(HERE, ".env"))
    config = Config()
    problems = config.problems()
    if problems:
        sys.exit("runner: " + "; ".join(problems) + " (see factory/runner/.env.example)")
    runner = Runner(config)
    server = make_server(runner)
    print("runner listening on %s:%d (repo %s, agent %r, timeout %s min)"
          % (config.host, config.port, config.repo or config.remote_url, config.agent_cmd,
             config.timeout_min), flush=True)
    def on_sigterm(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, on_sigterm)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("runner stopping", flush=True)
    finally:
        runner.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()

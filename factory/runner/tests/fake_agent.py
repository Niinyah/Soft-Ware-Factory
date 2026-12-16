#!/usr/bin/env python3
"""Stand-in for `claude -p ... --output-format json` in the runner tests.

Usage (via RUNNER_AGENT_CMD): python3 fake_agent.py <mode> [<pidfile>]
It runs in the job folder, like the real agent, and receives the same argv.
"""

import json
import os
import subprocess
import sys
import time

mode = sys.argv[1]
prompt = sys.argv[sys.argv.index("-p") + 1]


def git(*args):
    subprocess.run(["git", "-c", "user.name=Fake Agent",
                    "-c", "user.email=fake@example.invalid"] + list(args),
                   check=True, stdout=subprocess.DEVNULL)


def commit(path, content, message):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w") as f:
        f.write(content)
    git("add", path)
    git("commit", "-q", "-m", message)


def finish(status, summary, question=None, extra=""):
    line = json.dumps({"status": status, "summary": summary,
                       "question": question})
    print(json.dumps({"type": "result", "is_error": False,
                      "result": "Some reasoning.\n" + extra + line}))


# Record what the agent saw (outside the checkout), so tests can check the
# prompt, the arguments and the environment.
with open(os.path.join("..", "agent-seen.json"), "w") as f:
    json.dump({"prompt": prompt, "argv": sys.argv[1:],
               "env_runner": sorted(k for k in os.environ
                                    if k.startswith("RUNNER_"))}, f)

if mode == "done":
    commit("app/feature.txt", "built\n", "Add feature")
    finish("done", "Built the feature.")
elif mode == "done-again":
    # A second run on an existing branch: the earlier commit must be there.
    assert os.path.exists("app/feature.txt"), "branch was not continued"
    commit("app/feature2.txt", "more\n", "Add more")
    finish("done", "Continued.")
elif mode == "question":
    commit("app/partial.txt", "half\n", "Partial work")
    finish("question", "Need input.", "Which colour?")
elif mode == "stuck":
    finish("stuck", "Cannot do it.")
elif mode == "invalid":
    print("this is not json at all")
elif mode == "no-status":
    print(json.dumps({"type": "result", "result": "I am finished."}))
elif mode == "nochange":
    finish("done", "Nothing to do.")
elif mode == "failtests":
    commit("app/tests/broken.test.js",
           "import { test } from 'node:test';\n"
           "import assert from 'node:assert/strict';\n"
           "test('broken', () => assert.equal(1, 2));\n",
           "Add failing test")
    finish("done", "Done, honest.")
elif mode == "flagged":
    commit("app/tests/sample.test.js",
           "import { test } from 'node:test';\n"
           "test('weakened', () => {});\n", "Weaken test")
    commit(".github/workflows/x.yml", "on: push\n", "Add workflow")
    finish("done", "Done.")
elif mode == "hook":
    # Try to get code run by the runner's push via a hook.
    os.makedirs(".git/hooks", exist_ok=True)
    with open(".git/hooks/pre-push", "w") as f:
        f.write("#!/bin/sh\ntouch ../hook-ran\n")
    os.chmod(".git/hooks/pre-push", 0o755)
    commit("app/feature.txt", "built\n", "Add feature")
    finish("done", "Done.")
elif mode == "timeout":
    child = subprocess.Popen([sys.executable, "-c",
                              "import time; time.sleep(120)"])
    with open(sys.argv[2], "w") as f:
        f.write(str(child.pid))
    time.sleep(120)
else:
    sys.exit("unknown mode " + mode)

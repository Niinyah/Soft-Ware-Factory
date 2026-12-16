"""Tests for the runner's listen address (RUNNER_HOST, issue #18).

Run from the repo root:  python3 -m unittest discover factory/runner/tests
"""

import io
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from types import SimpleNamespace
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import runner  # noqa: E402

VALID = {"RUNNER_SECRET": "s", "RUNNER_REMOTE_URL": "/tmp/origin.git"}


def stub_runner(env):
    config = runner.Config(env)
    config.port = 0  # any free port
    return SimpleNamespace(config=config)


def bound_host(env):
    server = runner.make_server(stub_runner(env))
    try:
        return server.server_address[0]
    finally:
        server.server_close()


class HostTests(unittest.TestCase):

    # 1. No RUNNER_HOST -> binds to 127.0.0.1
    def test_default_binds_to_localhost(self):
        self.assertEqual(runner.Config(dict(VALID)).host, "127.0.0.1")
        self.assertEqual(runner.Config({"RUNNER_HOST": ""}).host, "127.0.0.1")
        self.assertEqual(bound_host(dict(VALID)), "127.0.0.1")

    # 2. RUNNER_HOST=192.168.1.5 -> configured host is 192.168.1.5
    def test_configured_host(self):
        config = runner.Config(dict(VALID, RUNNER_HOST="192.168.1.5"))
        self.assertEqual(config.host, "192.168.1.5")
        self.assertEqual(config.problems(), [])
        with mock.patch.object(runner, "ThreadingHTTPServer") as server_cls:
            runner.make_server(SimpleNamespace(config=config))
        self.assertEqual(server_cls.call_args[0][0], ("192.168.1.5", 8787))

    # 3. Invalid RUNNER_HOST -> logs an error and exits
    def test_invalid_host_is_a_problem(self):
        for bad in ("not-an-ip", "999.1.1.1", "192.168.1"):
            problems = runner.Config(dict(VALID, RUNNER_HOST=bad)).problems()
            self.assertTrue(any("RUNNER_HOST" in p for p in problems), bad)

    def test_invalid_host_main_exits_with_error(self):
        env = dict(VALID, RUNNER_HOST="not-an-ip")
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(runner, "load_env_file"), \
                mock.patch.object(runner, "make_server") as make_server, \
                redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as cm:
                runner.main()
        self.assertIn("RUNNER_HOST", str(cm.exception.code))
        self.assertIn("not-an-ip", str(cm.exception.code))
        make_server.assert_not_called()

    # 4. RUNNER_HOST=127.0.0.1 -> binds to 127.0.0.1
    def test_explicit_localhost(self):
        env = dict(VALID, RUNNER_HOST="127.0.0.1")
        self.assertEqual(runner.Config(env).problems(), [])
        self.assertEqual(bound_host(env), "127.0.0.1")

    def test_start_line_shows_host(self):
        env = dict(VALID, RUNNER_HOST="127.0.0.1", RUNNER_PORT="8787")
        fake_server = mock.Mock()
        fake_server.serve_forever.side_effect = KeyboardInterrupt
        out = io.StringIO()
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(runner, "load_env_file"), \
                mock.patch.object(runner, "Runner"), \
                mock.patch.object(runner, "make_server",
                                  return_value=fake_server), \
                mock.patch.object(runner.signal, "signal"), \
                redirect_stdout(out):
            runner.main()
        self.assertIn("runner listening on 127.0.0.1:8787", out.getvalue())


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Is the production gateway answering? One question, one job, one colour.

The nightly suite is red for several reasons at once (waves A and B are
cannot_check every night, apps/web/e2e/README.md section 9), so a gateway that
is down adds no new signal there. This probe is the whole of the workflow's
`gateway-live` job: that job is red when the gateway is down, and only then.

Reads API_GATEWAY_URL. One GET to /api/v1/health/live per attempt: no sign-in,
no write, no install. Retries so a restart is not reported as an outage.

Exit codes (the repo's guard convention):
  0  answered 200 with {"status": "ok"}
  1  did not, on every attempt: the gateway is down
  2  could not ask (API_GATEWAY_URL unset or not http/https)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

PATH = "/api/v1/health/live"


def probe(url: str, timeout: float) -> tuple[bool, str]:
    """One attempt: (is it live, what it answered)."""
    request = urllib.request.Request(url, headers={"User-Agent": "nightly-e2e"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            code, raw = response.status, response.read(4096)
    except urllib.error.HTTPError as exc:
        return False, f"HTTP {exc.code}"
    except (OSError, ValueError) as exc:
        return False, f"no answer ({type(exc).__name__})"
    if code != 200:
        return False, f"HTTP {code}"
    try:
        body = json.loads(raw)
    except ValueError:
        return False, "HTTP 200, but the body is not JSON"
    if not isinstance(body, dict) or body.get("status") != "ok":
        return False, 'HTTP 200, but the body does not say "status": "ok"'
    return True, f"commit {body.get('commit')}, up since {body.get('bootedAt')}"


def check(base: str, attempts: int, wait: float, timeout: float) -> int:
    if not base.startswith(("https://", "http://")):
        print("::error title=Gateway not checked::API_GATEWAY_URL is unset or not a URL")
        return 2
    url = base.rstrip("/") + PATH
    detail = ""
    for attempt in range(1, attempts + 1):
        live, detail = probe(url, timeout)
        print(f"attempt {attempt}/{attempts}: {'live' if live else 'NOT live'} -- {detail}")
        if live:
            summary("✅ Gateway is answering", detail)
            return 0
        if attempt < attempts:
            time.sleep(wait)
    last = f"{attempts} attempts failed; the last was: {detail}"
    print(f"::error title=PRODUCTION GATEWAY IS DOWN::{last}")
    summary("❌ PRODUCTION GATEWAY IS DOWN", f"{last}. Start with the Railway project.")
    return 1


def summary(title: str, detail: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(f"## {title}\n\n{detail}\n")


def self_test() -> int:
    """Run check() against a real local server, one scripted answer per request."""
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    ok = (200, b'{"status":"ok","commit":"abc","bootedAt":"now"}')
    cases = [
        ("a healthy gateway passes", [ok], 0, 1),
        ("a gateway that comes back during the retries passes", [(502, b""), ok], 0, 2),
        ("a 404 on every attempt is down", [(404, b"Application not found")], 1, 3),
        ("a 502 on every attempt is down", [(502, b"")], 1, 3),
        ("a 200 HTML page is down", [(200, b"<html></html>")], 1, 3),
        ("a 200 that does not say ok is down", [(200, b'{"status":"error"}')], 1, 3),
        ("a 202 with a healthy body is down", [(202, ok[1])], 1, 3),
    ]
    os.environ.pop("GITHUB_STEP_SUMMARY", None)
    bad = 0

    def expect(name: str, got: object, want: object) -> None:
        nonlocal bad
        bad += got != want
        print(f"{'ok  ' if got == want else 'FAIL'} {name}: got {got}, want {want}")

    for name, answers, want, want_requests in cases:
        seen: list[str] = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802 (http.server's name)
                code, body = answers[min(len(seen), len(answers) - 1)]
                seen.append(self.path)
                self.send_response(code)
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args: object) -> None:
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}/"
        got = check(base, attempts=3, wait=0, timeout=5)
        server.shutdown()
        server.server_close()
        expect(name, (got, seen), (want, ["/api/v1/health/live"] * want_requests))

    # The port just closed: nothing is listening on it.
    expect("no answer is down", check(base, attempts=2, wait=0, timeout=2), 1)
    expect("an unset URL is not a pass", check("", attempts=1, wait=0, timeout=2), 2)
    print(f"{'FAILED' if bad else 'PASSED'}: {len(cases) + 2} cases, {bad} bad")
    return 1 if bad else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--attempts", type=int, default=6)
    parser.add_argument("--wait", type=float, default=20)
    parser.add_argument("--timeout", type=float, default=15)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    base = os.environ.get("API_GATEWAY_URL", "")
    return check(base, args.attempts, args.wait, args.timeout)


if __name__ == "__main__":
    sys.exit(main())

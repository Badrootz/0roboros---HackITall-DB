"""Receives the app's demo-games JSON over USB and saves it to mobile/demo-logs/ (git-ignored).

    adb reverse tcp:8799 tcp:8799
    python mobile/scripts/receive_log.py
then in the app: Demo: play our games -> play -> "Export JSON to laptop".
"""
import datetime
import http.server
import pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "demo-logs"


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        OUT.mkdir(exist_ok=True)
        path = OUT / f"demo-{datetime.datetime.now():%Y%m%d-%H%M%S}.json"
        path.write_bytes(body)
        print(f"saved {path} ({len(body) // 1024} KB)")
        self.send_response(200)
        self.end_headers()
        self.wfile.write(f"saved {path.name}".encode())


if __name__ == "__main__":
    print(f"listening on 127.0.0.1:8799, saving to {OUT}")
    http.server.HTTPServer(("127.0.0.1", 8799), Handler).serve_forever()

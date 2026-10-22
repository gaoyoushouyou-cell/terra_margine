"""Local server for 余白の国. ES modules need http://, and no-store keeps edits visible on reload.

    python serve.py          -> http://127.0.0.1:5173
    python serve.py 8000
"""

import http.server
import os
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), NoCacheHandler) as httpd:
        print(f"余白の国: http://127.0.0.1:{port}")
        httpd.serve_forever()


if __name__ == "__main__":
    main()

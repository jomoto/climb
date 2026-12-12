"""Serve the site locally with the extensionless paths used by GitHub Pages."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class PageHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        filename = super().translate_path(path)
        # /ltpo serves ltpo.html even though ltpo/ also contains the manager.
        if not urlsplit(path).path.endswith("/") and Path(filename + ".html").is_file():
            return filename + ".html"
        return filename

    def list_directory(self, path):
        self.send_error(404)


if __name__ == "__main__":
    handler = partial(PageHandler, directory=str(Path(__file__).resolve().parents[1]))
    with ThreadingHTTPServer(("127.0.0.1", 8000), handler) as server:
        print("Preview at http://127.0.0.1:8000/", flush=True)
        server.serve_forever()

import functools
import http.server
import os
import posixpath
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
# 全图鉴用的是隔壁 Kapian 那个卡牌网页，原样挂到 /kapian/ 下，不复制一份 269M 的资源。
KAPIAN = os.path.join(os.path.dirname(HERE), 'Kapian')


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    # 不加这个头，浏览器会按 Last-Modified 启发式把旧的 main.js 留在缓存里，
    # 源码改了、文件删了它都不知道，页面就永远停在"正在装载扭蛋机…"。
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, max-age=0')
        super().end_headers()

    def translate_path(self, path):
        path = urllib.parse.urlsplit(path).path
        root = HERE
        if path.startswith('/kapian/'):
            root = KAPIAN
            path = path[len('/kapian'):]
        words = [w for w in posixpath.normpath(urllib.parse.unquote(path)).split('/') if w and w not in ('.', '..')]
        return os.path.join(root, *words)


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    handler = functools.partial(NoCacheHandler, directory=HERE)
    with http.server.ThreadingHTTPServer(('', port), handler) as httpd:
        print(f'[扭蛋机] 本地服务：http://localhost:{port}（已关闭缓存）')
        httpd.serve_forever()

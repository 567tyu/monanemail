#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
monanemail · 一键部署脚本（内网 / 局域网）

用法（任选其一）：
    python app.py
    python3 app.py
    双击 start.bat (Windows) / start.command (Mac/Linux)

它会：
  1. 自动检查并安装依赖（fastapi / uvicorn / httpx）
  2. 监听 0.0.0.0，让同一 WiFi/局域网下的手机、电脑都能访问
  3. 打印本机访问地址 + 局域网访问地址（含二维码链接）
  4. 自动打开浏览器

无需配置、无需域名、无需服务器。
"""

import os
import sys
import socket
import subprocess
import threading
import webbrowser
import time

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)

PORT = int(os.environ.get("PORT", "3000"))


def _pip_install(pkg):
    print(f"  正在安装 {pkg} ...")
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", pkg,
                           "-i", "https://pypi.tuna.tsinghua.edu.cn/simple"])


def ensure_deps():
    """确保核心依赖存在（轻量，不装浏览器）"""
    print("[1/3] 检查依赖 ...")
    mapping = {
        "fastapi": "fastapi",
        "uvicorn": "uvicorn",
        "httpx": "httpx",
    }
    for mod, pkg in mapping.items():
        try:
            __import__(mod)
        except ImportError:
            try:
                _pip_install(pkg)
            except Exception:
                # 清华源失败则用默认源
                subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", pkg])


def lan_ip():
    """获取局域网 IP（不改 hosts、不依赖外网）"""
    s = None
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        # 不会真的发包，只是让系统选一个出网网卡
        s.connect(("223.5.5.5", 80))
        return s.getsockname()[0]
    except Exception:
        return None
    finally:
        if s:
            s.close()


def all_lan_ips():
    """列出所有可能的局域网 IPv4 地址"""
    ips = set()
    ip = lan_ip()
    if ip:
        ips.add(ip)
    try:
        import socket as sk
        hostname = sk.gethostname()
        for info in sk.getaddrinfo(hostname, None, sk.AF_INET):
            addr = info[4][0]
            if not addr.startswith("127."):
                ips.add(addr)
    except Exception:
        pass
    return sorted(ips)


def open_browser_later(url, delay=1.5):
    def _open():
        time.sleep(delay)
        try:
            webbrowser.open(url)
        except Exception:
            pass
    threading.Thread(target=_open, daemon=True).start()


def main():
    print("=" * 56)
    print("  monanemail · 一键部署（内网/局域网）")
    print("=" * 56)

    ensure_deps()

    # 轻量模式：不强制浏览器，Temphotmail 自动降级到 HioMail 真实通道
    os.environ.setdefault("FORCE_LIGHT", "1")

    print("[2/3] 计算访问地址 ...")
    ips = all_lan_ips()
    local_url = f"http://127.0.0.1:{PORT}"
    lan_urls = [f"http://{ip}:{PORT}" for ip in ips]

    print("\n" + "=" * 56)
    print("  启动成功！访问方式：")
    print(f"  本机打开：   {local_url}")
    for u in lan_urls:
        print(f"  局域网访问： {u}")
    print("  （同一 WiFi 下的手机/电脑用上面的局域网地址即可）")
    print("=" * 56 + "\n")

    open_browser_later(local_url)

    print("[3/3] 服务运行中，按 Ctrl+C 停止 ...\n")
    try:
        import uvicorn
        uvicorn.run("server:app", host="0.0.0.0", port=PORT, log_level="warning")
    except KeyboardInterrupt:
        print("\n已停止。")
    except Exception as e:
        print(f"\n启动失败：{e}")
        print("提示：确认 server.py 与本文件在同一目录。")
        sys.exit(1)


if __name__ == "__main__":
    main()

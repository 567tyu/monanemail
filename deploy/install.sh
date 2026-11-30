#!/usr/bin/env bash
# 一键部署 monanemail 到一台全新的 Ubuntu/Debian 服务器
# 用法：把整个 temp-mail 目录传到服务器，然后 sudo bash deploy/install.sh 你的域名(可选)
set -euo pipefail

DOMAIN="${1:-}"            # 可选：绑定的域名，如 mail.example.com
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"   # temp-mail 根目录
SERVICE="monanemail"
PORT=8000
PY=/usr/bin/python3

echo "==> 应用目录: $APP_DIR"

# 1. 系统依赖
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3 python3-pip python3-venv nginx curl

# 2. Python 虚拟环境 + 依赖（playwright 仅上游抓取用，可选；失败不影响核心）
cd "$APP_DIR"
$PY -m venv .venv
.venv/bin/pip install --upgrade pip -q
.venv/bin/pip install -q fastapi uvicorn httpx
echo "==> 尝试安装 playwright（可选，失败可忽略）"
.venv/bin/pip install -q playwright || echo "playwright 安装失败，核心功能不受影响"

# 3. systemd 服务
cat > /etc/systemd/system/${SERVICE}.service <<EOF
[Unit]
Description=monanemail FastAPI service
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
ExecStart=${APP_DIR}/.venv/bin/python -m uvicorn server:app --host 0.0.0.0 --port ${PORT}
Restart=always
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable ${SERVICE}
systemctl restart ${SERVICE}
sleep 2
systemctl is-active ${SERVICE} && echo "==> 服务已启动，端口 ${PORT}"

# 4. nginx 反代
NGX=/etc/nginx/sites-available/${SERVICE}
if [ -n "$DOMAIN" ]; then
cat > "$NGX" <<EOF
server {
    listen 80;
    server_name ${DOMAIN};
    client_max_body_size 20m;
    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_http_version 1.1;
    }
}
EOF
else
cat > "$NGX" <<EOF
server {
    listen 80 default_server;
    server_name _;
    client_max_body_size 20m;
    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_http_version 1.1;
    }
}
EOF
fi
ln -sf "$NGX" /etc/nginx/sites-enabled/${SERVICE}
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
echo "==> nginx 已配置"

# 5. 可选 HTTPS（有域名时）
if [ -n "$DOMAIN" ]; then
  echo "==> 申请免费 HTTPS 证书（需要域名已解析到本机）"
  apt-get install -y certbot python3-certbot-nginx -q
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --email "admin@${DOMAIN}" || \
    echo "证书申请失败：请确认域名已解析到本机 IP 且 80 端口可访问"
fi

echo "==> 完成！访问: http://${DOMAIN:-$(curl -s ifconfig.me)}"
echo "==> 常用命令: systemctl status ${SERVICE} | tail -f /var/log/nginx/access.log"

#!/data/data/com.termux/files/usr/bin/bash
# Запуск сервера игры. Телефон не уснёт, пока сервер работает.
termux-wake-lock 2>/dev/null || true
echo "Открой в браузере телефона: http://localhost:3000"
IP=$(ifconfig 2>/dev/null | grep -oE 'inet (192\.168|10\.)[0-9.]+' | head -1 | cut -d' ' -f2)
[ -n "$IP" ] && echo "Друзьям в той же Wi-Fi сети: http://$IP:3000"
node server.js

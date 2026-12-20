#!/data/data/com.termux/files/usr/bin/bash
# Установка всего нужного в Termux одной командой: bash setup.sh
set -e
echo "== Обновляю пакеты Termux =="
pkg update -y && pkg upgrade -y
echo "== Ставлю Node.js, git, ssh и cloudflared =="
pkg install -y nodejs-lts git openssh cloudflared
echo "== Ставлю зависимости игры =="
npm install --omit=dev   # только то, что нужно серверу; клиент уже собран в dist/
echo
echo "Готово! Запуск игры:      bash start.sh"
echo "Доступ из интернета:      bash tunnel.sh   (во второй вкладке Termux)"

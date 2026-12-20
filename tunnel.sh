#!/data/data/com.termux/files/usr/bin/bash
# Временный публичный адрес для игры (https://....trycloudflare.com).
# Запускать во ВТОРОЙ вкладке Termux, пока в первой работает start.sh.
echo "Ищи в выводе строку с адресом https://....trycloudflare.com и отправь её друзьям."
echo "Адрес меняется при каждом запуске."
cloudflared tunnel --url http://localhost:3000

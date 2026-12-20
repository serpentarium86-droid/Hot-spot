// Сервер игры «Горячая точка»: раздаёт клиент и запускает игровое ядро (shared/game-core.js) по сети.
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const C = require('./shared/config.js');
const maps = require('./shared/maps.js');
const mapgen = require('./shared/mapgen.js');
const { createGame } = require('./shared/game-core.js');

const PORT = process.env.PORT || 3000;
if (process.env.MATCH_SECONDS) C.MATCH_SECONDS = Number(process.env.MATCH_SECONDS); // для тестов
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'profiles.json');

// ===== Профили игроков (деньги и статистика), хранятся в data/profiles.json =====
let profiles = {};
try { profiles = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { profiles = {}; }
let saveTimer = null;
function saveProfiles() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(profiles, null, 1));
  }, 1000);
}

// ===== Сервер =====
const app = express();
// свои картинки (иконки оружия и снаряжения) — папка custom/, сборка её не трогает
app.use(express.static(path.join(__dirname, 'custom')));
// фото-текстуры (CC0) лежат в исходниках клиента; в dist/ их копия не коммитится, чтобы не раздувать репозиторий
app.use('/textures', express.static(path.join(__dirname, 'client', 'public', 'textures'), { maxAge: '1d' }));
app.use(express.static(path.join(__dirname, 'dist')));                 // 3D-клиент (собранный Vite)
app.use('/shared', express.static(path.join(__dirname, 'shared')));    // общие карты, настройки и ядро игры
app.use('/classic', express.static(path.join(__dirname, 'classic')));  // старая 2D-версия для слабых устройств
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } }); // '*' — чтобы работал клиент из приложения (APK)

const game = createGame({ io, config: C, maps, mapgen, profiles, saveProfiles, env: process.env, log: (...a) => console.log(...a) });
app.get('/health', (_req, res) => res.json({ ok: true, players: Object.keys(game.players).length }));

server.listen(PORT, () => console.log(`Игра запущена: http://localhost:${PORT}`));

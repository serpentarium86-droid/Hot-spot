// Готовит папку www для приложения: собранный клиент (dist) + общие настройки и карты (shared).
// Запускается в GitHub Actions перед `npx cap add android`.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const www = path.join(root, 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(path.join(root, 'dist'), www, { recursive: true });
fs.cpSync(path.join(root, 'shared'), path.join(www, 'shared'), { recursive: true });
console.log('www готова:', fs.readdirSync(www).join(', '));

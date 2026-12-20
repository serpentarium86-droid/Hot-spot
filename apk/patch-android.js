// Донастраивает проект android/ после `npx cap add android`:
// иконка игры и постоянная подпись (чтобы новые версии ставились поверх старой без удаления).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const res = path.join(root, 'android/app/src/main/res');

// 1) иконка: свои PNG вместо стандартной, адаптивную иконку Capacitor убираем
for (const d of fs.readdirSync(path.join(__dirname, 'icon'))) {
  const src = path.join(__dirname, 'icon', d);
  if (!fs.statSync(src).isDirectory()) continue;
  fs.mkdirSync(path.join(res, d), { recursive: true });
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(res, d, f));
  for (const f of ['ic_launcher_foreground.png', 'ic_launcher_background.png']) fs.rmSync(path.join(res, d, f), { force: true });
}
fs.rmSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true, force: true });

// 2) подпись одним и тем же ключом при каждой сборке
const gradle = path.join(root, 'android/app/build.gradle');
let g = fs.readFileSync(gradle, 'utf8');
if (!g.includes('hot-spot-signing')) {
  g = g.replace(/android\s*\{/, `android {
    // hot-spot-signing
    signingConfigs {
        debug {
            storeFile file('../../apk/debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }`);
  fs.writeFileSync(gradle, g);
}

// 3) экран не гаснет во время игры
const act = path.join(root, 'android/app/src/main/java/com/hotspot/game/MainActivity.java');
if (fs.existsSync(act)) {
  let a = fs.readFileSync(act, 'utf8');
  if (!a.includes('FLAG_KEEP_SCREEN_ON')) {
    const flag = '\n        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);';
    if (a.includes('super.onCreate(savedInstanceState);')) a = a.replace('super.onCreate(savedInstanceState);', 'super.onCreate(savedInstanceState);' + flag);
    else a = a.replace(/public class MainActivity extends BridgeActivity \{\s*\}/, `public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);${flag}
    }
}`);
    fs.writeFileSync(act, a);
  }
}
// 4) игра вертикальная: экран не поворачивается
const manifest = path.join(root, 'android/app/src/main/AndroidManifest.xml');
let mf = fs.readFileSync(manifest, 'utf8');
if (!mf.includes('screenOrientation')) {
  mf = mf.replace(/<activity\b/, '<activity android:screenOrientation="portrait"');
  fs.writeFileSync(manifest, mf);
}
console.log('android/ донастроен');

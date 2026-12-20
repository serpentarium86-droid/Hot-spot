// Настройки игры — общие для сервера и браузера.
// Меняйте числа здесь: урон, цены, скорость и т.д.
(function (root) {
  const CONFIG = {
    MATCH_SECONDS: 300,       // длина матча (5 минут)
    RESULTS_SECONDS: 10,      // сколько показываем итоги перед новым матчем
    RESPAWN_SECONDS: 3,       // через сколько секунд возрождение
    SPAWN_SHIELD: 1.5,        // неуязвимость после появления
    START_MONEY: 800,         // деньги нового игрока
    BASE_HP: 100,
    BASE_SPEED: 200,          // пикселей в секунду

    // Награды ($)
    REWARD: { coin: 10, kill: 100, matchPlayed: 100, win: 300 },

    // Режим «Бомба»: раунды без возрождения. Т закладывают бомбу на A или B, КТ мешают или разминируют.
    BOMB: { roundSeconds: 105, freeze: 3, timer: 35, plant: 3, defuse: 6, winRounds: 5, post: 4, radius: 320, roundWin: 50, plantReward: 50 },

    // Оружие. dmg — урон одной пули, delay — пауза между выстрелами (с),
    // spread — разброс (радианы), pellets — дробинок за выстрел, life — время полёта пули (с),
    // speedMul — насколько оружие замедляет бег. mag — патронов в магазине, reserve — запас, reload — перезарядка (с).
    WEAPONS: {
      pistol:  { name: 'Пистолет',  price: 0,   dmg: 22, delay: 0.35, spread: 0.05, pellets: 1, speed: 950,  life: 0.7,  speedMul: 1.0,  mag: 12, reserve: 48, reload: 1.3, color: '#222' },
      smg:     { name: 'ПП',        price: 300, dmg: 13, delay: 0.09, spread: 0.13, pellets: 1, speed: 950,  life: 0.6,  speedMul: 0.97, mag: 30, reserve: 90, reload: 1.8, color: '#333' },
      shotgun: { name: 'Дробовик',  price: 400, dmg: 14, delay: 0.85, spread: 0.22, pellets: 7, speed: 850,  life: 0.32, speedMul: 0.95, mag: 6, reserve: 30, reload: 2.4, color: '#5a3a1a' },
      rifle:   { name: 'Винтовка',  price: 650, dmg: 30, delay: 0.16, spread: 0.06, pellets: 1, speed: 1100, life: 0.8,  speedMul: 0.92, mag: 30, reserve: 90, reload: 2.0, color: '#2e3b2e' },
      sniper:  { name: 'Снайперка', price: 950, dmg: 95, delay: 1.3,  spread: 0.01, pellets: 1, speed: 1700, life: 1.0,  speedMul: 0.85, mag: 5, reserve: 20, reload: 2.6, color: '#1f2a3a' },
    },

    // Снаряжение: покупается в меню перед боем, действует до конца матча.
    GEAR: {
      helmet:     { name: 'Каска',          price: 250, desc: 'Урон по вам −25%' },
      boots:      { name: 'Лёгкие ботинки', price: 200, desc: 'Скорость бега +20%' },
      stabilizer: { name: 'Стабилизатор',   price: 300, desc: 'Разброс пуль −50%' },
      medkit:     { name: 'Аптечка',        price: 250, desc: 'Здоровье 130 вместо 100' },
    },

    // Ящики с оружием на карте
    LOOT: { boxes: 4, respawn: 20, weapons: ['smg', 'shotgun', 'rifle', 'sniper'] },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = CONFIG;
  else root.CONFIG = CONFIG;
})(this);

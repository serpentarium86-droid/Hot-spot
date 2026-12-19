// Карты — общие для сервера и браузера. Каждая карта: размер, пол (картинка) и препятствия.
// Препятствие: { x, y, w, h, type }, type: wall | crate | house | container | machine | fountain
// У container можно указать цвет: color: '#a33'.
(function (root) {
  const border = (w, h) => [
    { x: 0, y: 0, w, h: 40, type: 'wall' }, { x: 0, y: h - 40, w, h: 40, type: 'wall' },
    { x: 0, y: 0, w: 40, h, type: 'wall' }, { x: w - 40, y: 0, w: 40, h, type: 'wall' },
  ];

  const MAPS = {
    // ---------- 1. Склад ----------
    sklad: {
      name: 'Склад', desc: 'Песок, склад с тремя входами и ящики', w: 2000, h: 1400, wallColor: '#857058',
      floors: [
        { x: 0, y: 0, w: 2000, h: 1400, type: 'sand' },
        { x: 40, y: 960, w: 1260, h: 90, type: 'asphalt', stripes: true },
        { x: 1330, y: 40, w: 630, h: 1320, type: 'tiles' },
        { x: 530, y: 430, w: 540, h: 440, type: 'concrete' },
      ],
      walls: [
        ...border(2000, 1400),
        { x: 500, y: 400, w: 250, h: 30, type: 'wall' }, { x: 850, y: 400, w: 250, h: 30, type: 'wall' },
        { x: 500, y: 870, w: 150, h: 30, type: 'wall' }, { x: 750, y: 870, w: 350, h: 30, type: 'wall' },
        { x: 500, y: 400, w: 30, h: 180, type: 'wall' }, { x: 500, y: 680, w: 30, h: 220, type: 'wall' },
        { x: 1070, y: 400, w: 30, h: 500, type: 'wall' },
        { x: 600, y: 500, w: 60, h: 60, type: 'crate' }, { x: 900, y: 700, w: 60, h: 60, type: 'crate' },
        { x: 960, y: 700, w: 60, h: 60, type: 'crate' }, { x: 930, y: 640, w: 60, h: 60, type: 'crate' },
        { x: 1100, y: 150, w: 30, h: 250, type: 'wall' },
        { x: 1300, y: 200, w: 30, h: 600, type: 'wall' }, { x: 1300, y: 950, w: 30, h: 410, type: 'wall' },
        { x: 1500, y: 300, w: 80, h: 80, type: 'crate' }, { x: 1580, y: 300, w: 80, h: 80, type: 'crate' },
        { x: 1500, y: 380, w: 80, h: 80, type: 'crate' }, { x: 1650, y: 900, w: 100, h: 60, type: 'crate' },
        { x: 1450, y: 1100, w: 60, h: 60, type: 'crate' }, { x: 1750, y: 600, w: 60, h: 60, type: 'crate' },
        { x: 200, y: 200, w: 120, h: 60, type: 'crate' }, { x: 150, y: 700, w: 60, h: 60, type: 'crate' },
        { x: 210, y: 700, w: 60, h: 60, type: 'crate' },
        { x: 200, y: 1080, w: 400, h: 30, type: 'wall' }, { x: 700, y: 1130, w: 70, h: 70, type: 'crate' },
        { x: 1000, y: 1200, w: 60, h: 60, type: 'crate' },
      ],
    },

    // ---------- 2. Оазис: пустынный городок ----------
    oasis: {
      name: 'Оазис', desc: 'Пустынный городок: дома, узкие улочки, площадь с фонтаном', w: 2000, h: 1400, wallColor: '#b89868',
      floors: [
        { x: 0, y: 0, w: 2000, h: 1400, type: 'sand' },
        { x: 40, y: 400, w: 1920, h: 110, type: 'darksand' },
        { x: 40, y: 880, w: 1920, h: 110, type: 'darksand' },
        { x: 550, y: 40, w: 110, h: 1320, type: 'darksand' },
        { x: 1380, y: 40, w: 110, h: 1320, type: 'darksand' },
        { x: 700, y: 540, w: 600, h: 320, type: 'stone' },
      ],
      walls: [
        ...border(2000, 1400),
        // дома (плоские крыши)
        { x: 120, y: 120, w: 330, h: 220, type: 'house' }, { x: 720, y: 100, w: 260, h: 200, type: 'house' },
        { x: 1050, y: 120, w: 260, h: 230, type: 'house' }, { x: 1560, y: 120, w: 300, h: 220, type: 'house' },
        { x: 120, y: 580, w: 300, h: 230, type: 'house' }, { x: 1620, y: 570, w: 240, h: 250, type: 'house' },
        { x: 120, y: 1060, w: 330, h: 220, type: 'house' }, { x: 720, y: 1080, w: 280, h: 210, type: 'house' },
        { x: 1080, y: 1060, w: 220, h: 230, type: 'house' }, { x: 1560, y: 1060, w: 300, h: 220, type: 'house' },
        // арки и стены, делающие улочки узкими
        { x: 470, y: 520, w: 30, h: 120, type: 'wall' }, { x: 470, y: 760, w: 30, h: 110, type: 'wall' },
        { x: 1520, y: 520, w: 30, h: 110, type: 'wall' }, { x: 1520, y: 750, w: 30, h: 120, type: 'wall' },
        { x: 700, y: 360, w: 180, h: 30, type: 'wall' }, { x: 1120, y: 360, w: 180, h: 30, type: 'wall' },
        { x: 700, y: 1010, w: 180, h: 30, type: 'wall' }, { x: 1120, y: 1010, w: 180, h: 30, type: 'wall' },
        // площадь
        { x: 950, y: 650, w: 100, h: 100, type: 'fountain' },
        { x: 760, y: 590, w: 60, h: 50, type: 'crate' }, { x: 1180, y: 760, w: 60, h: 50, type: 'crate' },
        { x: 780, y: 770, w: 50, h: 50, type: 'crate' }, { x: 1170, y: 580, w: 50, h: 50, type: 'crate' },
        // ящики на улицах
        { x: 300, y: 440, w: 50, h: 50, type: 'crate' }, { x: 1700, y: 920, w: 50, h: 50, type: 'crate' },
        { x: 580, y: 250, w: 50, h: 50, type: 'crate' }, { x: 1410, y: 1150, w: 50, h: 50, type: 'crate' },
      ],
    },

    // ---------- 3. Завод: промзона ----------
    zavod: {
      name: 'Завод', desc: 'Промзона: большой ангар со станками и контейнеры во дворе', w: 2200, h: 1500, wallColor: '#6e6e70',
      floors: [
        { x: 0, y: 0, w: 2200, h: 1500, type: 'asphalt' },
        { x: 40, y: 40, w: 600, h: 1420, type: 'concrete' },
        { x: 1560, y: 40, w: 600, h: 1420, type: 'concrete' },
        { x: 730, y: 430, w: 740, h: 640, type: 'metal' },
      ],
      walls: [
        ...border(2200, 1500),
        // ангар с четырьмя входами
        { x: 700, y: 400, w: 350, h: 30, type: 'wall' }, { x: 1150, y: 400, w: 350, h: 30, type: 'wall' },
        { x: 700, y: 1070, w: 500, h: 30, type: 'wall' }, { x: 1300, y: 1070, w: 200, h: 30, type: 'wall' },
        { x: 700, y: 400, w: 30, h: 250, type: 'wall' }, { x: 700, y: 750, w: 30, h: 350, type: 'wall' },
        { x: 1470, y: 400, w: 30, h: 300, type: 'wall' }, { x: 1470, y: 800, w: 30, h: 300, type: 'wall' },
        // станки и ящики внутри
        { x: 820, y: 520, w: 170, h: 80, type: 'machine' }, { x: 1200, y: 880, w: 180, h: 100, type: 'machine' },
        { x: 1230, y: 520, w: 120, h: 70, type: 'machine' },
        { x: 1000, y: 780, w: 60, h: 60, type: 'crate' }, { x: 1060, y: 780, w: 60, h: 60, type: 'crate' },
        { x: 830, y: 900, w: 60, h: 60, type: 'crate' },
        // контейнеры во дворе
        { x: 150, y: 200, w: 260, h: 80, type: 'container', color: '#9c3b30' },
        { x: 150, y: 290, w: 260, h: 80, type: 'container', color: '#2f7d4a' },
        { x: 1000, y: 150, w: 260, h: 80, type: 'container', color: '#2f5c9c' },
        { x: 1750, y: 150, w: 80, h: 260, type: 'container', color: '#2f5c9c' },
        { x: 1840, y: 150, w: 80, h: 260, type: 'container', color: '#b0702a' },
        { x: 450, y: 650, w: 80, h: 220, type: 'container', color: '#2f5c9c' },
        { x: 1700, y: 650, w: 80, h: 220, type: 'container', color: '#9c3b30' },
        { x: 200, y: 1180, w: 300, h: 80, type: 'container', color: '#2f7d4a' },
        { x: 1650, y: 1180, w: 300, h: 80, type: 'container', color: '#9c3b30' },
        { x: 950, y: 1280, w: 260, h: 80, type: 'container', color: '#b0702a' },
        { x: 250, y: 860, w: 60, h: 60, type: 'crate' }, { x: 1900, y: 900, w: 60, h: 60, type: 'crate' },
      ],
    },

    // ---------- 4. Балласт: пустынная железнодорожная развязка ----------
    // Своя планировка: две точки боя (депо на северо-западе, водокачка на юго-востоке),
    // вокзал в центре, два пути с вагонами и переезды между ними.
    ballast: {
      name: 'Балласт', desc: 'Развязка в пустыне: депо, вокзал, водокачка и вагоны на путях', w: 2400, h: 1600, wallColor: '#a88a62',
      floors: [
        { x: 0, y: 0, w: 2400, h: 1600, type: 'sand' },
        { x: 40, y: 300, w: 2320, h: 120, type: 'darksand' },
        { x: 40, y: 1180, w: 2320, h: 120, type: 'darksand' },
        { x: 1140, y: 420, w: 120, h: 760, type: 'asphalt' },
        { x: 960, y: 600, w: 480, h: 340, type: 'stone' },
        { x: 120, y: 500, w: 420, h: 340, type: 'concrete' },
        { x: 1830, y: 760, w: 450, h: 360, type: 'stone' },
      ],
      walls: [
        ...border(2400, 1600),
        // вагоны на верхнем пути (между ними — переезды)
        { x: 180, y: 320, w: 280, h: 80, type: 'container', color: '#8a4a2a' },
        { x: 560, y: 320, w: 280, h: 80, type: 'container', color: '#2f5c9c' },
        { x: 1420, y: 320, w: 280, h: 80, type: 'container', color: '#9c3b30' },
        { x: 1880, y: 320, w: 280, h: 80, type: 'container', color: '#5a6b3a' },
        // вагоны на нижнем пути
        { x: 300, y: 1200, w: 280, h: 80, type: 'container', color: '#b0702a' },
        { x: 780, y: 1200, w: 280, h: 80, type: 'container', color: '#2f7d4a' },
        { x: 1340, y: 1200, w: 280, h: 80, type: 'container', color: '#8a4a2a' },
        { x: 1800, y: 1200, w: 280, h: 80, type: 'container', color: '#2f5c9c' },
        // депо (точка A): ангар без крыши с тремя проходами
        { x: 120, y: 500, w: 180, h: 30, type: 'wall' }, { x: 390, y: 500, w: 150, h: 30, type: 'wall' },
        { x: 120, y: 500, w: 30, h: 340, type: 'wall' },
        { x: 120, y: 810, w: 280, h: 30, type: 'wall' },
        { x: 510, y: 500, w: 30, h: 160, type: 'wall' },
        { x: 200, y: 590, w: 70, h: 70, type: 'crate' }, { x: 270, y: 590, w: 70, h: 70, type: 'crate' },
        { x: 380, y: 700, w: 60, h: 60, type: 'crate' },
        // вокзал в центре и платформы
        { x: 1000, y: 650, w: 400, h: 240, type: 'house' },
        { x: 900, y: 520, w: 200, h: 26, type: 'wall' }, { x: 1300, y: 520, w: 200, h: 26, type: 'wall' },
        { x: 900, y: 1020, w: 200, h: 26, type: 'wall' }, { x: 1300, y: 1020, w: 200, h: 26, type: 'wall' },
        // жилые дома и склады по краям
        { x: 640, y: 560, w: 220, h: 200, type: 'house' }, { x: 640, y: 880, w: 220, h: 200, type: 'house' },
        { x: 1560, y: 520, w: 240, h: 180, type: 'house' }, { x: 120, y: 980, w: 300, h: 150, type: 'house' },
        { x: 1960, y: 470, w: 300, h: 180, type: 'house' }, { x: 120, y: 1380, w: 360, h: 140, type: 'house' },
        { x: 900, y: 1380, w: 300, h: 140, type: 'house' }, { x: 1500, y: 1390, w: 260, h: 130, type: 'house' },
        { x: 700, y: 90, w: 300, h: 150, type: 'house' }, { x: 1350, y: 90, w: 260, h: 150, type: 'house' },
        // водокачка (точка B): бак на опорах, ящики и низкие стенки
        { x: 2000, y: 880, w: 120, h: 120, type: 'fountain' },
        { x: 1830, y: 760, w: 30, h: 150, type: 'wall' }, { x: 1830, y: 1000, w: 30, h: 120, type: 'wall' },
        { x: 1830, y: 760, w: 160, h: 30, type: 'wall' },
        { x: 2180, y: 820, w: 60, h: 60, type: 'crate' }, { x: 2180, y: 880, w: 60, h: 60, type: 'crate' },
        { x: 1920, y: 1060, w: 70, h: 50, type: 'crate' },
        // стрелочные посты и укрытия на открытых местах
        { x: 1000, y: 260, w: 90, h: 50, type: 'machine' }, { x: 1700, y: 1110, w: 90, h: 60, type: 'machine' },
        { x: 1160, y: 200, w: 60, h: 60, type: 'crate' }, { x: 1190, y: 1430, w: 60, h: 60, type: 'crate' },
        { x: 1560, y: 860, w: 60, h: 60, type: 'crate' }, { x: 780, y: 450, w: 60, h: 60, type: 'crate' },
        { x: 2200, y: 1400, w: 70, h: 70, type: 'crate' }, { x: 2200, y: 180, w: 70, h: 70, type: 'crate' },
        { x: 300, y: 180, w: 70, h: 70, type: 'crate' },
      ],
    },

    // ---------- 5. Балласт 2: по тактической схеме игрока (схема 1000×800, масштаб ×2.6) ----------
    // Т-спавн на западе, КТ-спавн на востоке, площадки А (северо-восток) и В (юго-восток),
    // центральный двор с фонтаном, северный проход, южная арка, западный тоннель с верхней галереей, карьер.
    ballast2: {
      name: 'Балласт 2', desc: 'Двор с фонтаном, тоннель, карьер и две площадки', w: 2288, h: 1716, wallColor: '#9a8460',
      floors: [
        { x: 0, y: 0, w: 2288, h: 1716, type: 'sand' },
        { x: 884, y: 624, w: 520, h: 416, type: 'stone' },
        { x: 0, y: 676, w: 364, h: 312, type: 'concrete' },
        { x: 1924, y: 676, w: 364, h: 312, type: 'concrete' },
        { x: 1716, y: 0, w: 572, h: 468, type: 'tiles' },
        { x: 1716, y: 1196, w: 572, h: 520, type: 'tiles' },
        { x: 0, y: 988, w: 1144, h: 728, type: 'darksand' },
        { x: 0, y: 0, w: 364, h: 676, type: 'asphalt' },
        { x: 364, y: 0, w: 1352, h: 156, type: 'asphalt' },
      ],
      walls: [
        ...border(2288, 1716),
        { x: -12, y: 664, w: 388, h: 24, type: 'wall' },
        { x: -12, y: 976, w: 388, h: 24, type: 'wall' },
        { x: 352, y: 664, w: 24, h: 102, type: 'wall' },
        { x: 352, y: 898, w: 24, h: 102, type: 'wall' },
        { x: 1912, y: 664, w: 388, h: 24, type: 'wall' },
        { x: 1912, y: 976, w: 388, h: 24, type: 'wall' },
        { x: 1912, y: 664, w: 24, h: 63, type: 'wall' },
        { x: 1912, y: 937, w: 24, h: 63, type: 'wall' },
        { x: 1704, y: -12, w: 24, h: 102, type: 'wall' },
        { x: 1704, y: 222, w: 24, h: 258, type: 'wall' },
        { x: 1704, y: 456, w: 76, h: 24, type: 'wall' },
        { x: 1912, y: 456, w: 388, h: 24, type: 'wall' },
        { x: 1704, y: 1184, w: 24, h: 89, type: 'wall' },
        { x: 1704, y: 1444, w: 24, h: 284, type: 'wall' },
        { x: 1704, y: 1184, w: 128, h: 24, type: 'wall' },
        { x: 1964, y: 1184, w: 336, h: 24, type: 'wall' },
        { x: 872, y: 612, w: 76, h: 24, type: 'wall' },
        { x: 1080, y: 612, w: 128, h: 24, type: 'wall' },
        { x: 1340, y: 612, w: 76, h: 24, type: 'wall' },
        { x: 872, y: 1028, w: 76, h: 24, type: 'wall' },
        { x: 1080, y: 1028, w: 128, h: 24, type: 'wall' },
        { x: 1340, y: 1028, w: 76, h: 24, type: 'wall' },
        { x: 872, y: 612, w: 24, h: 154, type: 'wall' },
        { x: 872, y: 898, w: 24, h: 154, type: 'wall' },
        { x: 1392, y: 612, w: 24, h: 76, type: 'wall' },
        { x: 1392, y: 794, w: 24, h: 76, type: 'wall' },
        { x: 1392, y: 976, w: 24, h: 76, type: 'wall' },
        { x: 1132, y: 300, w: 24, h: 336, type: 'wall' },
        { x: 1132, y: 300, w: 596, h: 24, type: 'wall' },
        { x: 1132, y: 1028, w: 24, h: 336, type: 'wall' },
        { x: 1132, y: 1361, w: 596, h: 24, type: 'wall' },
        { x: 352, y: 144, w: 24, h: 258, type: 'wall' },
        { x: 352, y: 521, w: 24, h: 167, type: 'wall' },
        { x: 352, y: 144, w: 804, h: 24, type: 'wall' },
        { x: 1132, y: 144, w: 24, h: 180, type: 'wall' },
        { x: 352, y: 976, w: 24, h: 167, type: 'wall' },
        { x: 352, y: 1262, w: 24, h: 154, type: 'wall' },
        { x: 352, y: 1392, w: 440, h: 24, type: 'wall' },
        { x: 768, y: 1392, w: 24, h: 180, type: 'wall' },
        { x: 768, y: 1548, w: 388, h: 24, type: 'wall' },
        { x: 1132, y: 1361, w: 24, h: 211, type: 'wall' },
        { x: 1392, y: 820, w: 544, h: 24, type: 'wall' },
        { x: 520, y: 40, w: 73, h: 24, type: 'crate' },
        { x: 645, y: 40, w: 73, h: 24, type: 'crate' },
        { x: 770, y: 40, w: 73, h: 24, type: 'crate' },
        { x: 894, y: 40, w: 73, h: 24, type: 'crate' },
        { x: 1019, y: 40, w: 73, h: 24, type: 'crate' },
        { x: 988, y: 728, w: 78, h: 78, type: 'crate' },
        { x: 1248, y: 884, w: 78, h: 78, type: 'crate' },
        { x: 1066, y: 936, w: 65, h: 65, type: 'crate' },
        { x: 1820, y: 104, w: 91, h: 91, type: 'crate' },
        { x: 2054, y: 260, w: 78, h: 78, type: 'crate' },
        { x: 1976, y: 130, w: 65, h: 65, type: 'crate' },
        { x: 1846, y: 1300, w: 104, h: 78, type: 'crate' },
        { x: 2106, y: 1482, w: 78, h: 91, type: 'crate' },
        { x: 1976, y: 1352, w: 65, h: 65, type: 'crate' },
        { x: 1300, y: 390, w: 65, h: 65, type: 'crate' },
        { x: 1508, y: 442, w: 52, h: 78, type: 'crate' },
        { x: 468, y: 1300, w: 78, h: 52, type: 'crate' },
        { x: 624, y: 1456, w: 91, h: 52, type: 'crate' },
        { x: 884, y: 1508, w: 78, h: 52, type: 'crate' },
        { x: 1066, y: 754, w: 156, h: 156, type: 'fountain' },
      ],
    },
  };
  const MAP_ORDER = ['sklad', 'oasis', 'zavod', 'ballast', 'ballast2'];

  if (typeof module !== 'undefined' && module.exports) module.exports = { MAPS, MAP_ORDER };
  else { root.MAPS = MAPS; root.MAP_ORDER = MAP_ORDER; }
})(this);

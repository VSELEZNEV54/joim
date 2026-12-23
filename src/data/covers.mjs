/* Обложки ссылок (og:image, 1200×630): их видно, когда страницу отправляют в Telegram, WhatsApp, VK или MAX.
   Рисует node scripts/covers.mjs, результат лежит в store/assets/img/og/<адрес через -->.jpg.

   Поля: badge  бейдж над заголовком (товары получают его из наличия)
         title  заголовок, обычным текстом; по умолчанию h1 страницы
         sub    строка под заголовком (необязательно)
         photo  ключ из PHOTOS
   Правила те же, что у сайта: черный фон, белый текст, один зеленый акцент, без цен (они меняются, а соцсети хранят картинку). */
const D = '/assets/img/deck/', H = '/assets/img/hero/', S = '/assets/img/studio/';

/* fit: cover  фото на весь кадр, слева затемнение (pos: точка кадра)
        stage  товар на темной сцене, кадр целиком у правого края
        object широкая сцена с набором, уменьшена и сдвинута вправо, чтобы текст не ложился на товар (h: высота в %, right, top)
        col    предел ширины заголовка в пикселях, если товар начинается левее обычного
        side   вертикальное фото в правой части */
export const PHOTOS = {
  hood: { src: D + 'photo-hood.jpg', fit: 'cover', pos: '78% 45%', shift: 18 },
  salon: { src: S + 'photo-es19-salon-wide.jpg', fit: 'side', pos: '50% 50%', w: 60, col: 520 },
  kit: { src: D + 'gift-es19-kit.jpg', fit: 'object', h: 88, right: -5, col: 500 },
  winter: { src: H + 'es29-hero.jpg', fit: 'cover', pos: '60% 40%', shift: 17, col: 560 },
  engine: { src: H + 'es55-hero.jpg', fit: 'cover', pos: '60% 40%', shift: 22 },
  wheel: { src: H + 'es99-hero.jpg', fit: 'cover', pos: '60% 50%', shift: 10 },
  floor: { src: H + 'pvc1-hero.jpg', fit: 'cover', pos: '60% 50%', shift: 6, col: 600 },
  seats: { src: H + 'pvc7-hero.jpg', fit: 'cover', pos: '60% 50%', shift: 14 },
  trunk: { src: H + 'pvc8-hero.jpg', fit: 'cover', pos: '60% 50%', shift: 14 },
  hands: { src: S + 'photo-es29-hood-2.jpg', fit: 'side', pos: '50% 45%', w: 58 },
  plug: { src: S + 'photo-es29-hood-1.jpg', fit: 'side', pos: '50% 50%', w: 58 },
  mark: { src: D + 'mark-render-1.jpg', fit: 'cover', pos: '100% 50%', from: 10, col: 600 },
  rain: { src: '/assets/img/blog/poezdki-v-dozhd.jpg', fit: 'cover', pos: '60% 45%', shift: 16, col: 560 },
  service: { src: '/assets/img/blog/obsluzhivanie-avtomobilya.jpg', fit: 'cover', pos: '60% 45%', shift: 16, col: 560 },
  filters: { src: D + 'pvc1-detail-1.jpg', fit: 'side', pos: '50% 52%', w: 52 },
  set: { src: D + 'pvc1-detail-2.jpg', fit: 'side', pos: '50% 55%', w: 52 },
  nozzles: { src: D + 'pvc1-detail-3.jpg', fit: 'side', pos: '50% 60%', w: 52 },
  hose: { src: D + 'pvc1-detail-4.jpg', fit: 'side', pos: '50% 50%', w: 52 },
  es19: { src: D + 'es19-stage.jpg', fit: 'stage' },
  es2: { src: D + 'es2-stage.jpg', fit: 'stage' },
  es29: { src: D + 'es29-stage.jpg', fit: 'stage' },
  es55: { src: D + 'es55-stage.jpg', fit: 'stage' },
  es99: { src: D + 'es99-stage.jpg', fit: 'stage' },
  pvc1: { src: D + 'pvc1-stage.jpg', fit: 'stage' },
  pvc7: { src: D + 'pvc7-stage.jpg', fit: 'object', h: 74, right: -9, col: 500 },
  pvc8: { src: D + 'pvc8-stage.jpg', fit: 'object', h: 72, right: -5, col: 480 },
};

export const COVERS = {
  '/': { badge: 'Официальный магазин', photo: 'hood', sub: 'Гарантия 12 месяцев. Доставка по России' },
  '/about/': { badge: 'О бренде', photo: 'mark', sub: 'Электроника для автомобиля с 2019 года' },
  '/contacts/': { badge: 'Покупателям', photo: 'mark', sub: 'Чат, Telegram, WhatsApp, MAX и почта' },
  '/delivery/': { badge: 'Покупателям', photo: 'kit', sub: 'По России за 2–7 дней, гарантия 12 месяцев' },
  '/faq/': { badge: 'Вопросы и ответы', photo: 'plug', title: 'Пусковые устройства и автопылесос JOIM' },
  '/instructions/': { badge: 'Инструкции', photo: 'hands', sub: 'Схемы, кнопки и порядок действий для каждой модели' },
  '/reviews/': { badge: 'Отзывы', photo: 'salon', sub: 'Тексты без правок' },
  '/corporate/': { badge: 'Для бизнеса', photo: 'salon', sub: 'Автопаркам, магазинам и подарки сотрудникам' },
  '/podbor/': { badge: 'Подбор', photo: 'engine', sub: 'Ответьте на 5 вопросов и узнайте свою модель' },
  '/zima/': { badge: 'Чек-лист', photo: 'winter' },
  '/offer/': { badge: 'Документы', photo: 'mark' },
  '/privacy/': { badge: 'Документы', photo: 'mark' },
  '/personal-data/': { badge: 'Документы', photo: 'mark' },
  '/personal-data-consent/': { badge: 'Документы', photo: 'mark' },
  '/marketing-consent/': { badge: 'Документы', photo: 'mark' },
  '/cookies/': { badge: 'Документы', photo: 'mark' },

  '/catalog/': { badge: 'Каталог', photo: 'pvc7', title: 'Пусковые устройства и автопылесосы JOIM' },
  '/catalog/puskovye-ustroystva/': { badge: 'Каталог', photo: 'es19', sub: 'Заводят мотор с севшим аккумулятором' },
  '/catalog/puskovye-ustroystva/s-kompressorom/': { badge: 'Каталог', photo: 'wheel', sub: 'Заводят мотор и подкачивают колеса' },
  '/catalog/puskovye-ustroystva/dlya-dizelya/': { badge: 'Каталог', photo: 'es29' },
  '/catalog/avtopylesosy/': { badge: 'Каталог', photo: 'pvc8', sub: 'Беспроводные, с насадками и кейсом' },

  '/compare/': { badge: 'Сравнение', photo: 'es2', sub: 'До четырех моделей рядом' },
  '/compare/puskovye-ustroystva/': { badge: 'Сравнение', photo: 'es55', sub: 'Пять моделей Easy Start в одной таблице' },
  '/compare/es19-vs-es29/': { badge: 'Сравнение', photo: 'salon', title: 'JOIM ES-19 или ES-29', sub: 'Ток, моторы, запуски на заряде и фонарь' },
  '/compare/avtopylesosy/': { badge: 'Сравнение', photo: 'pvc1', title: 'Автопылесосы JOIM PVC-1, PVC-7 и PVC-8' },

  '/collections/puskovoe-dlya-malolitrazhki/': { badge: 'Подборка', photo: 'hood' },
  '/collections/puskovoe-dlya-bolshogo-dvigatelya/': { badge: 'Подборка', photo: 'winter' },
  '/collections/puskovoe-dlya-dizelya/': { badge: 'Подборка', photo: 'engine' },
  '/collections/puskovoe-dlya-benzina/': { badge: 'Подборка', photo: 'plug' },
  '/collections/puskovoe-dlya-gruzovika/': { badge: 'Подборка', photo: 'winter', sub: 'Для сети 12 и 24 В' },
  '/collections/puskovoe-dlya-spectehniki/': { badge: 'Подборка', photo: 'hands', sub: 'Для сети 12 и 24 В' },
  '/collections/kakoy-avtopylesos-joim/': { badge: 'Подборка', photo: 'floor' },

  '/gifts/': { badge: 'Идеи подарков', photo: 'kit' },
  '/gifts/novyy-god/': { badge: 'Идеи подарков', photo: 'winter' },
  '/gifts/23-fevralya/': { badge: 'Идеи подарков', photo: 'kit' },
  '/gifts/den-avtomobilista/': { badge: 'Идеи подарков', photo: 'wheel' },
  '/gifts/den-rozhdeniya/': { badge: 'Идеи подарков', photo: 'salon' },
  '/gifts/voditelyu-so-stazhem/': { badge: 'Идеи подарков', photo: 'engine' },
  '/gifts/nachinayushchemu-voditelyu/': { badge: 'Идеи подарков', photo: 'hood' },

  '/blog/': { badge: 'Статьи JOIM', photo: 'hands', sub: 'Запуск мотора, уборка салона, дорога' },
  '/blog/akkumulyator/': { badge: 'Статья', photo: 'hands' },
  '/blog/akkumulyator-posle-prostoya/': { badge: 'Статья', photo: 'engine' },
  '/blog/zavesti-mashinu-odnomu/': { badge: 'Статья', photo: 'hood' },
  '/blog/zapusk-v-moroz/': { badge: 'Статья', photo: 'winter' },
  '/blog/vybor/': { badge: 'Как выбрать', title: 'Пусковое устройство: ток, мотор и мороз', photo: 'es29' },
  '/blog/puskovoe-ili-zaryadnoe/': { badge: 'Статья', photo: 'es19' },
  '/blog/kak-zaryadit-puskovoe-ustroystvo/': { badge: 'Инструкция', photo: 'plug' },
  '/blog/kak-podkachat-koleso/': { badge: 'Инструкция', photo: 'wheel' },
  '/blog/chto-vzyat-v-dalnyuyu-poezdku/': { badge: 'Чек-лист', photo: 'trunk' },
  '/blog/chto-kupit-v-pervuyu-mashinu/': { badge: 'Чек-лист', photo: 'kit' },
  '/blog/sovety-na-leto/': { badge: 'Чек-лист', photo: 'es99' },
  '/blog/poezdki-s-sobakoy/': { badge: 'Чек-лист', photo: 'trunk' },
  '/blog/kak-vybrat-avtopylesos/': { badge: 'Статья', photo: 'pvc8' },
  '/blog/salon/': { badge: 'Инструкция', photo: 'seats' },
  '/blog/kak-ubrat-sherst-iz-salona/': { badge: 'Инструкция', photo: 'nozzles' },
  '/blog/kak-ubrat-pesok-iz-salona/': { badge: 'Инструкция', photo: 'floor' },
  '/blog/poezdki-v-dozhd/': { badge: 'Сезон', photo: 'rain' },
  '/blog/obsluzhivanie-avtomobilya/': { badge: 'Чек-лист', photo: 'service' },
  '/blog/uborka-shcheley-salona/': { badge: 'Инструкция', photo: 'hose' },
};

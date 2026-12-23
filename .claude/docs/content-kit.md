# Набор для контентных страниц JOIM

Статьи «Решений и советов», подборки, подарки, хабы разделов, сервисные страницы и юридические документы. Все они собираются из одних блоков (`store/assets/css/pages/content.css`) и пишутся по образцу `src/pages/blog-akkumulyator.html`. Референс по виду: no.co (черный первый экран, крупный заголовок, много воздуха, одна кнопка-акцент).

## 1. Правила текста (обязательно)

- Без капса и разрядки букв. Без буквы «ё» (пишем «е»).
- Длинное тире и двоеточие в предложениях не злоупотреблять: лучше две короткие фразы. Двоеточие допустимо перед списком.
- Неразрывный пробел `&nbsp;` после коротких предлогов и союзов (в, на, с, к, о, у, и, а, но, по, за, до, от, для, не, без, при, из) и между числом и единицей: `3&nbsp;300&nbsp;А`, `до&nbsp;8&nbsp;л`, `12&nbsp;месяцев`.
- Модель не рвется по дефису: `<span class="nowrap">ES-19</span>` в заголовках.
- Обращение на «вы» со строчной.
- Факты о моделях только из `src/data/products.json` (ток, объемы моторов, запуски, фонарь, порты, комплект, гарантия 12 месяцев, цены через `{{price es19}}`). Не придумывать рейтинги, награды, проценты, сроки акций, «лучший», «№1».
- Не писать про заводы и «собственное производство».
- Условия покупки берем с сайта: Москва курьером в день заказа при оформлении до 15:00 (490 ₽), самовывоз бесплатно (Москва, ул. Автозаводская, 23к2, ежедневно 9:00–21:00), СДЭК по России 2–7 дней от 390 ₽, Почта России 5–14 дней, от 15 000 ₽ курьер и СДЭК бесплатно, гарантия 12 месяцев, брак меняем без экспертизы и оплачиваем обратную отправку, возврат товара надлежащего качества 14 дней, рассрочка на 6 месяцев без переплаты от 20 000 ₽ (сервис рассрочки не назван). Оплата картой на сайте, наличными или картой при получении в Москве, по счету для юрлиц.
- В продаже: ES-19, ES-29, PVC-1. «Скоро в продаже»: ES-2, ES-55, ES-99 (обе с компрессором), PVC-7, PVC-8. Для сети 24 В есть отдельная модель JOIM, название и характеристики пока неизвестны: писать «отдельная модель JOIM для сети 24 В», без цифр.
- Неизвестные реквизиты и значения в документах ставим в квадратных скобках внутри `<span class="doc__fill">[ИНН]</span>`.

## 2. Мета страницы

Файл `src/pages/<имя>.html`, имя по адресу: `/blog/vybor/` → `blog-vybor.html`, `/gifts/novyy-god/` → `gifts-novyy-god.html`, `/offer/` → `offer.html`.

```html
<!--page
{
  "path": "/blog/vybor/",
  "title": "…",            до 65 знаков, с ключевым запросом
  "description": "…",      строго 140–160 знаков
  "h1": "…",               тот же текст, что в <h1> страницы
  "crumb": "…",            короткое имя в крошках (необязательно)
  "parents": [{ "name": "Решения и советы", "path": "/blog/" }],
  "nav": "blog",           blog | gifts | catalog | delivery | faq | about | contacts | reviews
  "css": ["pages/content.css"],
  "js": ["pages/content.js"],
  "ogType": "article",     для статей
  "robots": "noindex, follow"   только для согласий и служебных документов, если нужно
}
-->
```

Проверка: `node build.mjs blog-vybor` (имя файла без `.html`). В выводе не должно быть «Ошибки», а «Замечания» допустимы только про ссылки на адреса из списка в разделе 6, которые еще пишутся. Сборка проверяет длину title и description, один `h1`, `alt`, `width`, `height` у картинок, ссылки в никуда, `rel="noopener"` у `target="_blank"`, повторы `id`.

## 3. Блоки

| Блок | Разметка |
|---|---|
| Первый экран | `<header class="c-hero"><div class="container c-hero__in">` + `p.c-hero__kicker` (ссылка на раздел и тема) + `h1.c-hero__title` + `p.c-hero__lead` + `ul.c-hero__meta` (время чтения, дата) + `div.c-hero__actions` (кнопки). Вариант по центру: `c-hero c-hero--center` |
| Обложка | `figure.c-cover > div.c-cover__frame > img` (фото) или `div.c-cover__frame.c-cover__frame--art` с чертежом `{{> bp-battery}}` |
| Раскладка | `div.c-layout` = `nav.c-toc` (содержание, ссылки на `id` у `h2`) + `div.prose` (текст) + `aside.c-aside` (модель сбоку). Без боковой модели: `c-layout c-layout--wide`. Без содержания: `c-layout c-layout--solo` |
| Текст | внутри `.prose`: `h2[id]`, `h3`, `p`, `ul`, `ol`, `strong`, `a`, таблица в `div.c-table-wrap > table` |
| Врезки | `div.c-note` (справка), `div.c-note c-note--warn` (безопасность), `div.c-note c-note--tip` (совет); первая строка `<b>Заголовок</b>`, дальше `<p>` |
| Шаги | `ol.c-steps > li > b + p` (зеленые номера) |
| Цифры | `ul.c-facts > li > b + span` |
| Чек-лист | `ul.c-check` (галочки), `ul.c-check c-cross` (крестики: чего не делать) |
| Модель в тексте | `div.c-pick > p.c-pick__label + {{> product-card es19 view=row}}` |
| Модель сбоку | `aside.c-aside > p.c-aside__label + {{> product-card es29}}` |
| Несколько моделей | `ul.c-models > li > {{> product-card pvc1}}` |
| Секция | `section.c-section` (+ `c-section--line` линия сверху, `c-section--alt` другой фон) `> div.container` |
| Карточки ссылок | `ul.c-cards > li > a.c-card` = `span.c-card__art` (чертеж `{{> bp-device}}` или фото `img`, тогда `c-card__art c-card__art--photo`) + `p.c-card__kicker` + `h3.c-card__title` + `p.c-card__text` + `span.c-card__foot` (подпись + `span.c-card__go{{icon arrow-up-right}}`). Крупная: `c-card c-card--big` |
| Подбор | `{{> c-cta}}` (темная карточка с градиентом, кнопки подбора и чата) |
| Связь | `{{> c-ask}}` (мессенджеры, чат, телефон) |
| Вопросы | `div.container.c-faq` = `div.c-faq__head` (`h2.section-title` + `p`) + `div.accordion` из `div.accordion__item` (первый с `is-open`) как в образце |
| Условия плитками | `ul.c-terms > li.c-term` = `span.c-term__icon{{icon truck}}` + `h3.c-term__title` (можно `b.c-term__big` с цифрой перед ним) + `p.c-term__text` |
| Шаги в ряд | `ol.c-row-steps > li > b + p` |
| Две колонки | `div.c-split` (или `c-split c-split--media`), внутри `div.c-split__media > img` |
| Контакты строками | `ul.c-contacts > li` = `span.c-term__icon{{icon phone}}` + `div > a > b + small` |
| Документ | `div.c-layout.c-layout--wide` = `nav.c-toc` + `div.doc` (`p.doc__date`, `div.doc__card > dl > dt + dd` реквизиты, `h2[id]`, `p`, `ol`) |

Чертежи (линии на темном, как карточки поддержки no.co): `bp-battery`, `bp-box`, `bp-card`, `bp-crate`, `bp-device`, `bp-gear`, `bp-map`, `bp-seal`.

Данные в шаблоне: `{{products.es19.url}}`, `{{products.es19.model}}`, `{{price es19}}`, шаги запуска `{{#each products.es19.steps}}<li>{{number}}. {{{this}}}</li>{{/each}}` (`number` считает с 1, `index` с 0), площадки `{{site.marketplaces.wb}}` и `{{site.marketplaces.ozon}}` (ссылки с `rel="nofollow noopener"`). Фигурные скобки нельзя писать даже в HTML-комментарии: сборка их раскроет.

Чертеж можно ставить на страницу несколько раз: сборка сама переименует его внутренние `id`.

Оптовая заявка на кислотном фоне: разметка `section.home-opt` как на главной и в `corporate.html`, стили `pages/opt.css` (добавить в `css` страницы).

Иконки `{{icon …}}`: mark, grid, search, heart, cart, menu, close, arrow-up-right, arrow-right, arrow-left, chevron-right, chevron-left, chevron-down, check, plus, minus, star, phone, mail, pin, clock, truck, shield, return, chat, info, trash, pause, play, telegram, vk, sort, whatsapp, max, send.

Кнопки: `a.btn.btn--accent.btn--lg` (главная), `a.btn.btn--soft.btn--lg`, `a.btn.btn--outline`, мелкая `btn--sm`. Ссылка на модель в тексте: `<a href="/product/joim-easy-start-es19/">ES-19</a>`. Открыть чат кнопкой: `<button class="btn btn--soft" type="button" data-chat-open>…</button>`.

## 4. Картинки на сайте

Путь `/assets/img/deck/<файл>`, ширина × высота: `photo-hood.jpg` 1672×940 (ES-19 с клеммами под капотом), `photo-yellow.jpg` 1364×2046, `carbon.jpg` 1672×941, `mark-render-2.jpg` 1672×941, `action-1-obzor.jpg` 464×848, `action-2-vnedorozhnik.jpg` 518×1016, `action-3-traktor.jpg` 519×925, `action-4-podkachka.jpg` 506×922 (подкачка колеса), `action-5-motocikl.jpg` 519×915, `action-6-pod-kapotom.jpg` 464×848, `pvc1-detail-1..4.jpg` 656×875, `es19-kit.png` 1280×853 (комплект ES-19), а также кадры моделей `es19-stage.jpg`, `es29-stage.jpg`, `es2-stage.jpg`, `es99-stage.jpg` 1258×941, `es55-stage.jpg` 1448×1082, `pvc1-stage.jpg` 1672×941, `pvc7-stage.jpg` 1672×941, `pvc8-stage.jpg` 1619×971. Фото блогеров (`blogger-*.jpg`) не использовать: нет согласия. Картинку вне первого экрана грузить с `loading="lazy" decoding="async"`.

## 5. Как выглядят типы страниц

- **Статья**: как `/blog/akkumulyator/`. Первый экран `c-hero a-hero` со знаком, датами и минутами, обложка `/assets/img/blog/<адрес>.jpg`, `c-layout a-layout` (содержание, текст 700–1200 слов, `{{> art-aside-…}}`), схема `{{> flow-…}}` после первого абзаца нужного раздела, стили `pages/content.css` и `pages/article.css`, `{{> c-cta}}`, вопросы (3–5), «Еще по теме» (3 карточки).
- **Подборки и подарки** (`/collections/…`, `/gifts/…`): посадочные по одному шаблону. Страница состоит из меты с полем `landing` и строки `{{> landing}}`, тексты, ролики и модели лежат в `src/data/landings.mjs` (в начале файла описаны поля). Порядок блоков в `design-rules.md`, раздел 10. Тексты там обычные: неразрывные пробелы и названия моделей расставляет сборка. Старые блоки `pages/collection.css`, `pages/collection.js`, `partials/col-best.html` и `partials/pick-alt.html` больше нигде не подключены.
- **Раздел `/blog/`**: темы строками `.c-theme` (название и пояснение слева, карточки справа). Новая тема: секция в `blog.html` и строка в `TOPICS` (`src/articles.mjs`).
- **Хаб раздела** (`/gifts/`): первый экран по центру, карточки тем `c-cards` (крупные для главных материалов), подбор.
- **Документ**: первый экран без лида или с одной строкой, `c-layout c-layout--wide` с содержанием и `.doc`.

## 6. Все адреса сайта

Ссылки ставить только на эти адреса (плюс якоря на своей странице):

```
/ /catalog/ /catalog/puskovye-ustroystva/ /catalog/puskovye-ustroystva/dlya-dizelya/ /catalog/puskovye-ustroystva/s-kompressorom/
/catalog/avtopylesosy/ /catalog/aksessuary/
/product/joim-easy-start-es19/ /product/joim-easy-start-es29/ /product/joim-easy-start-es2/ /product/joim-easy-start-es55/
/product/joim-easy-start-es99/ /product/joim-pvc1/ /product/joim-pvc7/ /product/joim-pvc8/
/podbor/ /compare/es19-vs-es29/ /compare/puskovye-ustroystva/ /compare/avtopylesosy/
/blog/ /blog/akkumulyator/ /blog/zavesti-mashinu-odnomu/ /blog/akkumulyator-posle-prostoya/ /blog/vybor/ /blog/puskovoe-ili-zaryadnoe/
/blog/kak-zaryadit-puskovoe-ustroystvo/ /blog/kak-vybrat-avtopylesos/ /blog/salon/ /blog/kak-ubrat-sherst-iz-salona/
/blog/kak-ubrat-pesok-iz-salona/ /blog/uborka-shcheley-salona/ /blog/kak-podkachat-koleso/ /zima/ /blog/zapusk-v-moroz/
/blog/sovety-na-leto/ /blog/poezdki-v-dozhd/ /blog/obsluzhivanie-avtomobilya/ /blog/poezdki-s-sobakoy/ /blog/chto-vzyat-v-dalnyuyu-poezdku/ /blog/chto-kupit-v-pervuyu-mashinu/
/collections/puskovoe-dlya-malolitrazhki/ /collections/puskovoe-dlya-bolshogo-dvigatelya/ /collections/puskovoe-dlya-dizelya/
/collections/puskovoe-dlya-benzina/ /collections/puskovoe-dlya-gruzovika/ /collections/puskovoe-dlya-spectehniki/ /collections/kakoy-avtopylesos-joim/
/gifts/ /gifts/23-fevralya/ /gifts/novyy-god/ /gifts/den-rozhdeniya/ /gifts/voditelyu-so-stazhem/ /gifts/nachinayushchemu-voditelyu/ /gifts/den-avtomobilista/
/delivery/ /faq/ /instructions/ /instructions/es19/ … /instructions/pvc8/ /reviews/ /contacts/ /about/ /corporate/ /cart/ /favorites/
/offer/ /privacy/ /personal-data/ /cookies/ /personal-data-consent/ /marketing-consent/
```

Цели и состав каждой страницы: `pages.json` структуры (поля `goal`, `blocks`, `action`, `links`, `query`).

## 7. Чего не трогать

Общие файлы правит только ведущий: `store/assets/css/main.css`, `content.css`, `connect.css`, `src/partials/*`, `src/layout.html`, `build.mjs`, `src/routes.json`, `src/data/products.json`. Страница пишется только в свой файл `src/pages/<имя>.html`.

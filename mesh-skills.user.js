/**
 * «Помощник МЭШ» — основной скрипт расширения (school.mos.ru).
 *
 * Скрипт загружается расширением (GitHub → кэш → встроенная копия) и внедряется
 * в страницу МЭШ. Всё управление — на самой странице: в правом нижнем углу
 * маленькая кнопка «МЭШ». Она раскрывает панель с действиями и переключателями.
 * В окне расширения осталась только проверка обновления.
 *
 * Запуск:
 *   1. Откройте любую страницу МЭШ.
 *   2. Нажмите «МЭШ» в правом нижнем углу.
 *   3. Нажмите «Оценка учебных умений».
 *   4. В окне отметьте классы, выберите ответ и нажмите «Оценить и сохранить».
 *
 * Действия работают с любой страницы МЭШ: если открыт не журнал, скрипт сам
 * переходит в журнал (последний открытый класс) и продолжает оценку там;
 * «Не задано» на период так же сам открывает страницу расписания.
 *
 * Столбец «Оценок» добавляется в конец таблицы и пересчитывается сам.
 *
 * Расписание: «домики» домашнего задания красятся по состоянию урока —
 *   • зелёный — домашнее задание задано;
 *   • жёлтый  — отмечено «Без домашнего задания» на странице урока;
 *   • красный — ничего не отмечено.
 *
 * «Не задано» на период: в панели «МЭШ» можно выбрать диапазон дат — все уроки
 * в нём получат отметку «Без домашнего задания». Прошедшие дни, уроки с уже
 * заданной домашкой и уже отмеченные дни пропускаются.
 *
 * Повторной оценки не будет:
 *   • ученик, у которого оценка уже стоит, пропускается (overwrite: false);
 *   • если он встретится ещё и в другом журнале этого же запуска — второй раз не трогается.
 *
 * «Оценка учебных умений» в МЭШ одна на ученика и период и идёт по всем предметам сразу,
 * это не оценка в колонке журнала. Скрипт работает с текущим периодом.
 *
 * Продвинутый запуск без окна (для отладки): заранее задать
 *   window.__meshSkillsCfg = { classes: ['Информатика 7-С Р'], dryRun: true };
 *
 * ЭТО ЕДИНСТВЕННЫЙ ФАЙЛ, КОТОРЫЙ НУЖНО ПРАВИТЬ. После правки выполните
 * `node build.js`, чтобы обновить встроенную копию в папке extension/,
 * или залейте файл на GitHub и нажмите «Проверить обновление» в окне расширения.
 *
 * Версия: 1.19. Актуальная ссылка (её и раздаёт расширение по умолчанию):
 * https://raw.githubusercontent.com/kamachkin/mash-assistant/refs/heads/main/mesh-skills.user.js
 */
(() => {
  'use strict';

  const VERSION = '1.19';

  /**
   * Настройки от старого окна расширения: { count: boolean, assess: boolean }.
   * Сейчас берутся только как начальные, пока на странице ничего не переключали.
   */
  const EXT = (() => {
    if (window.__meshSkillsExt && typeof window.__meshSkillsExt === 'object') {
      return window.__meshSkillsExt;
    }
    try {
      const raw = document.documentElement.getAttribute('data-mesh-skills-cfg');
      const cfg = raw ? JSON.parse(raw) : null;
      return cfg && typeof cfg === 'object' ? cfg : null;
    } catch (e) {
      return null;
    }
  })();

  // Настройки теперь живут на странице: расширение только приносит скрипт.
  // Старые настройки из окна расширения (data-mesh-skills-cfg) берём как
  // начальные, пока пользователь ничего не переключил на самой странице.
  const SETTINGS_KEY = 'meshSkillsSettings';

  function readSavedFeatures() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      return saved && typeof saved === 'object' ? saved : null;
    } catch (e) {
      return null;
    }
  }

  const FEATURES = (() => {
    const saved = readSavedFeatures();
    const ext = EXT || {};
    const pick = (key) =>
      saved && typeof saved[key] === 'boolean' ? saved[key] : ext[key] !== false;
    return {
      assess: pick('assess'),
      count: pick('count'),
      schedule: pick('schedule'),
      paste: pick('paste'),
    };
  })();

  /** Сохраняет переключатели в браузере страницы. */
  function saveFeatures() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(FEATURES));
    } catch (e) {}
  }

  /** Заполняется в setupExtension: включает/выключает функции и сохраняет выбор. */
  let applyFeatureSettings = null;
  /** Заполняется в mountLauncher: обновляет галочки в открытой панели. */
  let refreshLauncherPanel = null;

  // Повторное внедрение (обновление из GitHub, смена настроек): гасим прошлый экземпляр,
  // иначе на странице останутся два наблюдателя и два обработчика сообщений.
  if (typeof window.__meshSkillsCleanup === 'function') {
    try {
      window.__meshSkillsCleanup();
    } catch (e) {}
  }

  document.documentElement.setAttribute('data-mesh-skills-version', VERSION);
  console.info(
    '«Помощник МЭШ» v' + VERSION + ' · ' + (location.origin + location.pathname)
  );

  // МЭШ перешёл с data-test-component на data-test-id. Чтобы старые селекторы
  // продолжали работать (журнал, расписание, окно отметки), копируем значение
  // в привычный атрибут. Копия живёт только в DOM этой страницы.
  const TEST_ATTR = 'data-test-component';
  const TEST_ATTR_FROM = 'data-test-id';

  const adoptTestId = (node) => {
    if (!node || node.nodeType !== 1 || node.hasAttribute(TEST_ATTR)) return;
    const value = node.getAttribute(TEST_ATTR_FROM);
    if (value != null) node.setAttribute(TEST_ATTR, value);
  };

  const adoptTestIds = (root) => {
    if (!root) return;
    adoptTestId(root);
    if (root.querySelectorAll) {
      root.querySelectorAll('[' + TEST_ATTR_FROM + ']').forEach(adoptTestId);
    }
  };

  adoptTestIds(document.documentElement);

  const testIdObserver = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') adoptTestId(m.target);
      else for (const n of m.addedNodes) adoptTestIds(n);
    }
  });
  testIdObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [TEST_ATTR_FROM],
  });

  const ANSWERS = ['Почти никогда', 'Редко', 'Часто', 'Почти всегда', 'Затрудняюсь ответить'];
  const DEFAULTS = {
    answer: 'Почти всегда',
    classes: [],
    dryRun: false,
    overwrite: false,
    only: [],
    stepDelay: 300,
    maxStudents: 0,
  };

  // Настройки, которые используют внутренние функции. Меняются после выбора в окне.
  let CFG = Object.assign({}, DEFAULTS, window.__meshSkillsCfg || {});
  const HAS_CFG = !!window.__meshSkillsCfg;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => !!el && el.getClientRects().length > 0;

  async function waitFor(fn, what, timeout = 10000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(100);
    }
    throw new Error('не дождался: ' + what);
  }

  /** Ждём, пока элемент перестанет двигаться (анимация выезда карточки/панели). */
  async function waitStable(getRect, stableMs = 250, timeout = 4000) {
    const t0 = Date.now();
    let last = '';
    let since = 0;
    while (Date.now() - t0 < timeout) {
      const rect = getRect();
      const key = rect ? [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',') : '';
      if (key && key === last) {
        if (Date.now() - since >= stableMs) return true;
      } else {
        last = key;
        since = Date.now();
      }
      await sleep(80);
    }
    return false;
  }

  // ---- элементы журнала ------------------------------------------------------

  const sidePage = () =>
    [...document.querySelectorAll('[data-test-component$="sidePage"]')].find((el) =>
      /Оценк[аи] учебных умений/.test(el.innerText || '')
    );

  const sideBody = () => {
    const page = sidePage();
    return page ? page.querySelector('[data-test-component$="bodySidePage"]') : null;
  };

  // Только видимые кнопки: в DOM остаются скрытые копии из прошлых карточек.
  const btnByText = (text) =>
    [...document.querySelectorAll('button,[role=button]')]
      .filter((b) => norm(b.innerText) === text && visible(b))
      .pop();

  const assessButton = () =>
    btnByText('Оценить учебные умения') || btnByText('Повторно оценить учебные умения');

  const isSavedView = () => !!btnByText('Повторно оценить');

  const studentPopover = () =>
    [...document.querySelectorAll('[role=tooltip]')].find((e) => visible(e) && /Информация об учащемся/.test(e.innerText || ''));

  /** Блоки вопросов: в каждом ровно 5 вариантов-радиокнопок. */
  function questionGroups() {
    const body = sideBody();
    if (!body) return [];
    const groups = [];
    for (const radio of body.querySelectorAll('input[type=radio]')) {
      let el = radio.parentElement;
      let group = null;
      while (el && el !== body) {
        const n = el.querySelectorAll('input[type=radio]').length;
        if (n === 5) { group = el; break; }
        if (n > 5) break;
        el = el.parentElement;
      }
      if (group && groups.indexOf(group) === -1) groups.push(group);
    }
    return groups;
  }

  /** Имена учеников из таблицы журнала. */
  function students() {
    const out = [];
    for (const cell of document.querySelectorAll('[data-test-component^="studentCellInfoComments-"]')) {
      const td = cell.closest('td');
      const span = td && td.querySelector('span[title]');
      if (!span) continue;
      const name = norm(span.getAttribute('title'));
      if (name && out.indexOf(name) === -1) out.push(name);
    }
    return out;
  }

  /** Ссылку на строку ищем заново: таблица перерисовывается, старые узлы отваливаются. */
  function studentSpan(name) {
    for (const cell of document.querySelectorAll('[data-test-component^="studentCellInfoComments-"]')) {
      const td = cell.closest('td');
      const span = td && td.querySelector('span[title]');
      if (span && norm(span.getAttribute('title')) === name) return span;
    }
    return null;
  }

  // ---- переключение классов --------------------------------------------------

  const groupSelector = () => document.querySelector('[data-test-component="leftControlHeadSelectGroup-selectSingleWrapper"]');

  const currentGroup = () => {
    const box = groupSelector();
    const span = box && box.querySelector('span[tabindex]');
    return span ? norm(span.innerText) : '';
  };

  const classDropdown = () => {
    const dd = document.querySelector('[data-test-component="leftControlHeadSelectGroup-selectDropdown"]');
    return dd && visible(dd) ? dd : null;
  };

  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  const classItems = () =>
    [...document.querySelectorAll('li[data-test-component^="leftControlHeadSelectGroup-"]')].map((li) => norm(li.innerText));

  /** Список классов из выпадающего списка в шапке журнала. */
  async function listClasses() {
    const box = groupSelector();
    if (!box) return [];
    const span = box.querySelector('span[tabindex]');
    if (!span) return [];

    span.click();
    const dd = await waitFor(classDropdown, 'список классов', 5000).catch(() => null);
    if (!dd) return [];
    await sleep(300);

    const names = classItems().filter(Boolean);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await sleep(300);
    return names.filter((n, i) => names.indexOf(n) === i);
  }

  /** Переключить журнал на другой класс. Возвращает true, если класс активен. */
  async function switchGroup(name) {
    if (currentGroup() === name) return true;

    for (let attempt = 0; attempt < 3; attempt++) {
      await cleanup();

      const box = groupSelector();
      if (!box) { await sleep(500); continue; }
      box.querySelector('span[tabindex]').click();
      if (!(await waitFor(classDropdown, 'список классов', 5000).catch(() => null))) continue;
      await sleep(400);

      let item = [...document.querySelectorAll('li[data-test-component^="leftControlHeadSelectGroup-"]')].find(
        (li) => norm(li.innerText) === name
      );

      // Если список отфильтрован или нужный пункт не отрисован — ищем через поле поиска.
      if (!item) {
        const search = document.querySelector('[data-test-component$="selectDropdownSearchInput-inputTemplate"]');
        if (search && visible(search)) {
          setInputValue(search, name);
          await sleep(600);
          item = [...document.querySelectorAll('li[data-test-component^="leftControlHeadSelectGroup-"]')].find(
            (li) => norm(li.innerText) === name
          );
        }
      }

      if (!item) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        await sleep(400);
        continue;
      }

      item.click();
      const ready = await waitFor(
        () => currentGroup() === name && students().length > 0,
        'загрузка журнала класса «' + name + '»',
        20000
      ).catch(() => null);
      if (!ready) continue;

      await sleep(800); // таблица успевает дорисоваться
      return true;
    }
    throw new Error('не удалось переключиться на класс «' + name + '»');
  }

  // ---- работа с панелью оценки -----------------------------------------------

  /** Закрыть панель оценки (с подтверждением «Выйти без сохранения»). */
  async function closePanel() {
    for (let i = 0; i < 5; i++) {
      const quit = btnByText('Выйти без сохранения');
      if (quit) { quit.click(); await sleep(CFG.stepDelay); continue; }

      const close = btnByText('Закрыть') || btnByText('Отмена');
      if (close) { close.click(); await sleep(CFG.stepDelay); continue; }

      const page = sidePage();
      if (page && visible(page)) {
        const x = page.querySelector('[data-test-component$="closeButtonInPage"]');
        if (x && visible(x)) { x.click(); await sleep(CFG.stepDelay); continue; }
      }
      break;
    }
  }

  /** Карточка ученика должна быть закрыта перед кликом по следующему: иначе клик «съедается». */
  async function closeStudentPopover() {
    for (let i = 0; i < 6; i++) {
      const pop = studentPopover();
      if (!pop) { await sleep(120); return true; }
      const x = pop.querySelector('[data-test-component$="iconButtonInPopover-iconButtonComponent"]');
      if (x && visible(x)) x.click();
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      await sleep(Math.max(250, CFG.stepDelay));
    }
    return !studentPopover();
  }

  async function cleanup() {
    await closePanel();
    await closeStudentPopover();
  }

  /**
   * Открыть карточку ученика и нажать «Оценить/Повторно оценить учебные умения».
   * Возвращает { skip: true }, если оценка уже стоит, а overwrite выключен.
   */
  async function openAssessment(name) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await cleanup();
      if (studentPopover()) continue;

      const span = studentSpan(name);
      if (!span) throw new Error('ученик не найден в таблице');
      span.scrollIntoView({ block: 'center' });
      await sleep(250);
      span.click();

      if (!(await waitFor(studentPopover, 'карточка ученика', 3000).catch(() => null))) continue;
      await waitStable(() => {
        const pop = studentPopover();
        return pop ? pop.getBoundingClientRect() : null;
      });
      await sleep(150);

      const btn = await waitFor(assessButton, 'кнопка оценки учебных умений', 2000).catch(() => null);
      if (!btn) continue;

      const already = /^Повторно/.test(norm(btn.innerText));
      if (already && !CFG.overwrite) return { skip: true };

      btn.click();
      let page = await waitFor(() => (visible(sidePage()) ? sidePage() : null), 'панель оценки', 3000).catch(() => null);

      if (!page) {
        // Клик мог прийтись на ещё не «устоявшуюся» карточку — пробуем ещё раз.
        const btn2 = await waitFor(assessButton, 'кнопка оценки', 1500).catch(() => null);
        if (btn2) btn2.click();
        page = await waitFor(() => (visible(sidePage()) ? sidePage() : null), 'панель оценки', 6000).catch(() => null);
      }
      if (!page) continue;

      await waitStable(() => {
        const p = sidePage();
        return p ? p.getBoundingClientRect() : null;
      });
      await sleep(700);

      // Страховка: открылся именно тот ученик, которого обрабатываем.
      const header = norm(page.innerText.split('\n').filter(Boolean).slice(0, 3).join(' '));
      const short = name.split(' ').slice(0, 2).join(' ');
      if (header.indexOf(short) === -1) {
        await cleanup();
        continue;
      }
      return { page, already };
    }
    throw new Error('не удалось открыть панель оценки');
  }

  /** Выставить CFG.answer во всех вопросах (повторный клик безвреден). */
  async function fillAnswers() {
    const groups = questionGroups();
    if (!groups.length) throw new Error('вопросы не найдены');

    for (const group of groups) {
      const label = [...group.querySelectorAll('label')].find((l) => norm(l.innerText) === CFG.answer);
      if (!label) throw new Error('не найден вариант «' + CFG.answer + '»');
      label.click();
      await sleep(80);
    }
    await sleep(300);

    const missing = questionGroups().filter((g) => !g.querySelector('input:checked')).length;
    if (missing) throw new Error('не отмечено вопросов: ' + missing);
    return { total: questionGroups().length };
  }

  const enabledSaveButton = () =>
    [...document.querySelectorAll('button')].find((b) => norm(b.innerText) === 'Сохранить' && visible(b) && !b.disabled);

  /**
   * Иногда клик по варианту приходится до того, как React успел подписаться на форму:
   * радиокнопка визуально отмечена, но состояние формы не обновилось и «Сохранить» не активна.
   * Повторный клик по тому же варианту ничего не меняет, поэтому сначала ставим другой, потом нужный.
   */
  async function forceChange() {
    for (const group of questionGroups()) {
      const labels = [...group.querySelectorAll('label')];
      const want = labels.find((l) => norm(l.innerText) === CFG.answer);
      const other = labels.find((l) => norm(l.innerText) !== CFG.answer);
      if (!want || !other) continue;
      other.click();
      await sleep(70);
      want.click();
      await sleep(70);
    }
    await sleep(300);
  }

  async function save() {
    let btn = await waitFor(enabledSaveButton, 'активная кнопка «Сохранить»', 6000).catch(() => null);

    if (!btn) {
      await forceChange();
      btn = await waitFor(enabledSaveButton, 'активная кнопка «Сохранить»', 6000).catch(() => null);
    }
    if (!btn) {
      await fillAnswers();
      btn = await waitFor(enabledSaveButton, 'активная кнопка «Сохранить»', 6000).catch(() => null);
    }
    if (!btn) throw new Error('активная кнопка «Сохранить» не появилась');

    btn.click();
    await waitFor(() => isSavedView() || !visible(sidePage()), 'сохранение оценки', 15000);
  }

  async function processStudentOnce(name) {
    const opened = await openAssessment(name);
    if (opened.skip) {
      await cleanup();
      return 'пропуск: уже оценён';
    }

    const { total } = await fillAnswers();
    if (CFG.dryRun) {
      await cleanup();
      return 'план: вопросов ' + total + ', не сохранено';
    }

    await save();
    await cleanup();
    return 'сохранено: вопросов ' + total;
  }

  /** Одна повторная попытка: панель могла открыться в «грязном» состоянии после прошлого ученика. */
  async function processStudent(name) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await processStudentOnce(name);
      } catch (e) {
        lastError = e;
        try { await cleanup(); } catch (_) {}
        await sleep(500);
      }
    }
    throw lastError;
  }

  // ---- окно и панель результата ----------------------------------------------

  function el(tag, css, text) {
    const node = document.createElement(tag);
    if (css) node.style.cssText = css;
    if (text != null) node.textContent = text;
    return node;
  }

  function uiButton(text, kind, onClick) {
    const normal = 'padding:9px 14px;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;border:1px solid #cbd5e1;background:#fff;color:#0f172a;';
    const primary = 'padding:9px 14px;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;border:1px solid #1f6feb;background:#1f6feb;color:#fff;';
    const b = el('button', kind === 'primary' ? primary : normal, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /** Карточка по центру экрана в shadow DOM: стили МЭШ на неё не влияют. */
  function openPanel(titleText, width) {
    const host = el(
      'div',
      'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,0.45);padding:16px;box-sizing:border-box;'
    );
    host.setAttribute('data-mesh-skills-ui', '1');
    const root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    const card = el(
      'div',
      'width:' + (width || '470px') + ';max-width:100%;max-height:88vh;background:#fff;border-radius:16px;box-shadow:0 24px 60px rgba(15,23,42,0.35);display:flex;flex-direction:column;overflow:hidden;font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;'
    );

    const head = el('div', 'padding:18px 20px 8px;display:flex;align-items:flex-start;gap:10px;');
    const titleBox = el('div', 'flex:1;min-width:0;');
    const title = el('div', 'font-size:18px;font-weight:700;line-height:1.25;', titleText);
    const sub = el('div', 'font-size:13px;color:#64748b;margin-top:4px;line-height:1.45;', '');
    const x = el('button', 'border:0;background:transparent;color:#94a3b8;font-size:24px;line-height:1;cursor:pointer;padding:0 2px;', '×');
    x.type = 'button';
    titleBox.appendChild(title);
    titleBox.appendChild(sub);
    head.appendChild(titleBox);
    head.appendChild(x);

    const body = el('div', 'padding:6px 20px 10px;overflow:auto;');
    const footer = el('div', 'padding:14px 20px 18px;border-top:1px solid #e2e8f0;display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;');

    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(footer);
    root.appendChild(card);
    document.body.appendChild(host);

    let closeHandler = () => {};
    const onKey = (e) => { if (e.key === 'Escape') closeHandler(); };
    document.addEventListener('keydown', onKey, true);
    x.addEventListener('click', () => closeHandler());

    return {
      getBody() { return body; },
      setSub(text) { sub.textContent = text; },
      setBody(nodes) { body.textContent = ''; nodes.forEach((n) => body.appendChild(n)); },
      setFooter(nodes) { footer.textContent = ''; nodes.forEach((n) => footer.appendChild(n)); },
      setCloseVisible(v) { x.style.display = v ? '' : 'none'; },
      scrollToEnd() { body.scrollTop = body.scrollHeight; },
      onClose(fn) { closeHandler = fn; },
      close() {
        document.removeEventListener('keydown', onKey, true);
        host.remove();
      },
    };
  }

  /** Окно выбора классов. Возвращает { classes, answer, dryRun } или null. */
  function askClasses(classes) {
    return new Promise((resolve) => {
      const ui = openPanel('Оценка учебных умений');
      const open = currentGroup();
      ui.setSub(
        'Версия ' +
          VERSION +
          (open ? ' · открыт журнал «' + open + '»' : '') +
          '. Отметьте классы: уже оценённые ученики пропускаются автоматически.'
      );

      let saved = [];
      try { saved = JSON.parse(localStorage.getItem('meshSkills.classes') || '[]'); } catch (e) {}

      const list = el('div', 'display:flex;flex-direction:column;gap:2px;margin-bottom:14px;');
      const boxes = [];
      for (const name of classes) {
        const row = el('label', 'display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:10px;cursor:pointer;background:#f8fafc;');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = name;
        cb.style.cssText = 'width:16px;height:16px;accent-color:#1f6feb;flex:none;cursor:pointer;margin:0;';
        cb.checked = saved.indexOf(name) !== -1;
        row.appendChild(cb);
        row.appendChild(el('span', 'font-size:14px;line-height:1.3;', name));
        list.appendChild(row);
        boxes.push(cb);
      }

      const answerRow = el('div', 'display:flex;align-items:center;gap:10px;margin-bottom:14px;');
      answerRow.appendChild(el('span', 'font-size:13px;color:#475569;flex:none;', 'Ответ на все вопросы'));
      const select = document.createElement('select');
      select.style.cssText = 'flex:1;padding:8px 10px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#fff;color:#0f172a;';
      for (const a of ANSWERS) {
        const o = document.createElement('option');
        o.value = a;
        o.textContent = a;
        select.appendChild(o);
      }
      select.value = CFG.answer;
      answerRow.appendChild(select);

      const hint = el('div', 'font-size:12px;color:#64748b;margin-top:12px;line-height:1.4;', '');
      const updateHint = () => {
        const n = boxes.filter((b) => b.checked).length;
        hint.style.color = '#64748b';
        hint.textContent = n ? 'Выбрано классов: ' + n : 'Отметьте хотя бы один класс.';
      };
      boxes.forEach((b) => b.addEventListener('change', updateHint));
      updateHint();

      const done = (mode) => {
        if (!mode) { ui.close(); resolve(null); return; }
        const chosen = boxes.filter((b) => b.checked).map((b) => b.value);
        if (!chosen.length) {
          hint.style.color = '#b91c1c';
          hint.textContent = 'Отметьте хотя бы один класс.';
          return;
        }
        try { localStorage.setItem('meshSkills.classes', JSON.stringify(chosen)); } catch (e) {}
        ui.close();
        resolve({ classes: chosen, answer: select.value, dryRun: mode.dryRun });
      };

      ui.onClose(() => done(null));
      ui.setBody([answerRow, list, hint]);
      ui.setFooter([
        uiButton('Проверить без сохранения', 'ghost', () => done({ dryRun: true })),
        uiButton('Оценить и сохранить', 'primary', () => done({ dryRun: false })),
      ]);
    });
  }

  /** Панель с прогрессом и итогом. */
  function openResults(dryRun) {
    const ui = openPanel('Оценка учебных умений');
    ui.setCloseVisible(false);
    ui.setSub(dryRun ? 'Проверка без сохранения' : 'Сохранение в журнал');

    const progress = el('div', 'font-size:13px;font-weight:600;color:#334155;margin-bottom:10px;line-height:1.4;', 'Подготовка…');
    const chips = el('div', 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;');
    const log = el('div', 'display:flex;flex-direction:column;gap:4px;');
    ui.setBody([progress, chips, log]);

    const counts = { done: 0, skip: 0, error: 0 };

    const chip = (label, n, bg, fg) =>
      el('span', 'padding:4px 9px;border-radius:999px;font-size:12px;font-weight:600;background:' + bg + ';color:' + fg + ';', label + ': ' + n);

    const refresh = () => {
      chips.textContent = '';
      chips.appendChild(chip(dryRun ? 'Заполнено' : 'Сохранено', counts.done, '#dcfce7', '#166534'));
      chips.appendChild(chip('Пропущено', counts.skip, '#e2e8f0', '#334155'));
      if (counts.error) chips.appendChild(chip('Ошибки', counts.error, '#fee2e2', '#991b1b'));
    };
    refresh();

    return {
      setProgress(text) { progress.textContent = text; },
      addRow(group, name, status, kind) {
        const color = kind === 'error' ? '#b91c1c' : kind === 'done' ? '#15803d' : kind === 'plan' ? '#1d4ed8' : '#64748b';
        const row = el('div', 'padding:7px 9px;border-radius:9px;background:#f8fafc;font-size:13px;line-height:1.35;');
        row.appendChild(el('div', 'font-size:11px;color:#94a3b8;margin-bottom:1px;', group));
        const line = el('div', 'display:flex;gap:10px;justify-content:space-between;align-items:baseline;');
        line.appendChild(el('span', 'min-width:0;', name));
        line.appendChild(el('span', 'flex:none;max-width:55%;text-align:right;font-weight:600;color:' + color + ';', status));
        row.appendChild(line);
        log.appendChild(row);
        ui.scrollToEnd();
      },
      bump(kind) {
        if (kind === 'skip') counts.skip++;
        else if (kind === 'error') counts.error++;
        else counts.done++;
        refresh();
      },
      finish(summary, retryLabel, onRetry) {
        ui.setSub(summary);
        ui.setCloseVisible(true);
        ui.onClose(() => ui.close());
        const footer = [uiButton('Закрыть', 'ghost', () => ui.close())];
        if (onRetry && retryLabel) footer.unshift(uiButton(retryLabel, 'primary', onRetry));
        ui.setFooter(footer);
        progress.textContent = 'Готово.';
      },
      close: ui.close,
    };
  }

  // ---- прогон ----------------------------------------------------------------

  const kindOf = (result) => {
    if (/^ОШИБКА/.test(result)) return 'error';
    if (/^пропуск/.test(result)) return 'skip';
    if (/^план/.test(result)) return 'plan';
    return 'done';
  };

  const shortStatus = (result) => {
    if (/^ОШИБКА/.test(result)) return result.replace(/^ОШИБКА:\s*/, '');
    if (/^пропуск: уже оценён/.test(result)) return 'уже оценён';
    if (/^пропуск/.test(result)) return 'уже был выше';
    if (/^план/.test(result)) return 'проверено';
    return 'сохранено';
  };

  async function runAll(cfg, ui, state) {
    const groups = [];
    for (const g of cfg.classes) if (g && groups.indexOf(g) === -1) groups.push(g);

    const report = [];
    const handled = Object.create(null);

    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi];
      ui.setProgress('Класс ' + (gi + 1) + ' из ' + groups.length + ' · ' + group);

      try {
        await switchGroup(group);
      } catch (e) {
        report.push({ 'класс': group, 'ученик': '—', 'результат': 'ОШИБКА: ' + e.message });
        ui.addRow(group, 'класс не открылся', e.message, 'error');
        ui.bump('error');
        continue;
      }

      const all = students();
      const list = all
        .filter((name) => !cfg.only.length || cfg.only.some((n) => name.toLowerCase().indexOf(n.toLowerCase()) !== -1))
        .slice(0, cfg.maxStudents || undefined);

      for (let i = 0; i < list.length; i++) {
        const name = list[i];
        if (state.stop) {
          ui.setProgress('Остановлено. Класс ' + (gi + 1) + ' из ' + groups.length + ' · ' + group);
          return { report, stopped: true };
        }

        ui.setProgress('Класс ' + (gi + 1) + ' из ' + groups.length + ' · ' + (i + 1) + ' из ' + list.length + ' · ' + name);

        if (handled[name]) {
          report.push({ 'класс': group, 'ученик': name, 'результат': 'пропуск: уже обработан в этом запуске' });
          ui.addRow(group, name, 'уже был выше', 'skip');
          ui.bump('skip');
          continue;
        }

        try {
          const result = await processStudent(name);
          handled[name] = true;
          report.push({ 'класс': group, 'ученик': name, 'результат': result });
          ui.addRow(group, name, shortStatus(result), kindOf(result));
          ui.bump(kindOf(result));
        } catch (e) {
          report.push({ 'класс': group, 'ученик': name, 'результат': 'ОШИБКА: ' + e.message });
          ui.addRow(group, name, e.message, 'error');
          ui.bump('error');
          try { await cleanup(); } catch (_) {}
        }
        await sleep(cfg.stepDelay);
      }
    }

    return { report, stopped: false };
  }

  async function runWithUi(startCfg) {
    CFG = Object.assign({}, DEFAULTS, startCfg);
    const ui = openResults(CFG.dryRun);
    const state = { stop: false };

    let { report } = await runAll(CFG, ui, state);
    window.__meshSkillsReport = report;
    console.table(report);

    const groups = CFG.classes.length ? CFG.classes : [currentGroup()];
    const failed = report.filter((r) => kindOf(r['результат']) === 'error');
    const skipped = report.filter((r) => kindOf(r['результат']) === 'skip').length;
    // В dryRun успешный ученик идёт как «план», в обычном режиме — как «сохранено».
    const saved = report.filter((r) => /^(done|plan)$/.test(kindOf(r['результат']))).length;

    const summary = CFG.dryRun
      ? 'Проверка: заполнено ' + saved + ', пропущено ' + skipped + ', ошибок ' + failed.length + '. Ничего не сохранено.'
      : 'Готово: сохранено ' + saved + ', пропущено ' + skipped + ', ошибок ' + failed.length + '.';

    const retry = () => {
      const names = [];
      const classes = [];
      for (const r of failed) {
        if (r['ученик'] !== '—' && names.indexOf(r['ученик']) === -1) names.push(r['ученик']);
        if (r['класс'] !== '—' && classes.indexOf(r['класс']) === -1) classes.push(r['класс']);
      }
      ui.close();
      runWithUi(
        Object.assign({}, CFG, {
          only: names,
          classes: classes.length ? classes : groups,
          maxStudents: 0,
        })
      ).catch((e) => alert('Не получилось: ' + e.message));
    };

    ui.finish(
      summary,
      failed.length ? 'Повторить ошибки (' + failed.length + ')' : null,
      failed.length ? retry : null
    );
  }

  // ---- столбец «Оценок» ------------------------------------------------------

  const COUNT_ATTR = 'data-mesh-count';

  // Сколько оценок в каждой ячейке журнала: «ученик|урок|работа» → число.
  // Нужно для «стопок»: МЭШ показывает в ячейке только последнюю оценку и
  // значок стопки, а сколько их всего — знает только API.
  const countMarks = new Map();
  let countMarksAt = 0;
  let countMarksLoading = false;
  let countMarksWanted = false;
  let countMarksTimer = null;
  let countGroupKey = '';

  /** id класса из адреса журнала: /journal/my/13278208 → 13278208. */
  function countGroupId() {
    const m = /\/journal\/[^/]+\/(\d+)/.exec(location.pathname);
    return m ? m[1] : '';
  }

  /** Сбрасывает карту, если открыли другой журнал. */
  function ensureCountGroup() {
    const g = countGroupId();
    if (g !== countGroupKey) {
      countGroupKey = g;
      countMarks.clear();
      countMarksAt = 0;
    }
    return g;
  }

  /**
   * Подтягивает все оценки класса. В отличие от DOM, здесь видно каждую
   * оценку в стопке, поэтому столбец «Оценок» считает их все.
   * Ошибки не критичны: ниже есть подсчёт по видимым ячейкам.
   */
  async function loadCountMarks() {
    const group = ensureCountGroup();
    if (!group) return;

    if (countMarksLoading) {
      countMarksWanted = true;
      return;
    }

    const token = cookieValue('aupd_token');
    if (!token) return;

    countMarksLoading = true;
    try {
      const acc = new Map();
      for (let page = 1; page <= 20; page++) {
        const url =
          location.origin +
          '/api/ej/core/teacher/v1/marks?group_ids=' + encodeURIComponent(group) +
          '&with_non_numeric_entries=true&per_page=300&page=' + page;
        const res = await fetch(url, { credentials: 'include', headers: apiHeaders(false) });
        if (!res.ok) throw new Error('marks: HTTP ' + res.status);
        const list = await res.json();
        if (!Array.isArray(list)) throw new Error('marks: неожиданный ответ');

        for (const m of list) {
          if (!m || m.deleted_by) continue;
          const name = String(m.name == null ? '' : m.name);
          if (!/^[1-5]$/.test(name)) continue; // «н», «нб», «б» — не оценки
          const key =
            m.student_profile_id + '|' + m.schedule_lesson_id + '|' + m.control_form_id;
          acc.set(key, (acc.get(key) || 0) + 1);
        }
        if (list.length < 300) break;
      }

      // Пока ходили в API, могли перейти в другой журнал.
      if (countGroupId() !== group) return;

      countMarks.clear();
      for (const [key, value] of acc) countMarks.set(key, value);
      countMarksAt = Date.now();
      applyCountColumn();
    } catch (e) {
      // нет сети/сессии — считаем по DOM, как раньше
    } finally {
      countMarksLoading = false;
      if (countMarksWanted) {
        countMarksWanted = false;
        scheduleCountMarks(600);
      }
    }
  }

  /** Обновляет карту оценок после правок таблицы, но не чаще раза в ~0,9 с. */
  function scheduleCountMarks(delay) {
    if (countMarksTimer) clearTimeout(countMarksTimer);
    countMarksTimer = setTimeout(() => {
      countMarksTimer = null;
      loadCountMarks();
    }, delay || 900);
  }

  /** Ученик из строки журнала. */
  function countStudentId(row) {
    const info = row.querySelector('[data-test-component^="studentCellInfoComments-"]');
    const dm = info && /-(\d+)$/.exec(info.getAttribute('data-test-component') || '');
    if (dm) return dm[1];
    const mc = row.querySelector('[data-test-component^="markCell-"]');
    const mm = mc && /^markCell-(\d+)_/.exec(mc.getAttribute('data-test-component') || '');
    return mm ? mm[1] : '';
  }

  /** В ячейке несколько оценок: МЭШ рисует рядом значок стопки. */
  function isStackedMark(el) {
    return !!el.querySelector('svg');
  }

  /**
   * Сколько оценок у ученика в открытой таблице.
   * Если для ячейки есть данные API — берём точное число (включая стопки).
   * Иначе считаем по видимому тексту: «н» и «нб» — отсутствие/болезнь,
   * это не оценка; средние (_average) и итог (_finalResult) не считаем.
   */
  function markCount(row) {
    const student = countStudentId(row);
    let n = 0;

    for (const el of row.querySelectorAll('[data-test-component^="markCell-"]')) {
      const dc = el.getAttribute('data-test-component') || '';
      if (/_average$/.test(dc) || /_finalResult$/.test(dc)) continue;

      // markCell-<ученик>_<урок>_<работа>; у пустых колонок работа = 0.
      const pm = /^markCell-(\d+)_(\d+)_(\d+)$/.exec(dc);
      if (pm && pm[3] !== '0') {
        const key = student + '|' + pm[2] + '|' + pm[3];
        if (countMarks.has(key)) {
          n += countMarks.get(key);
          continue;
        }
      }

      const txt = (el.textContent || '').replace(/\s+/g, '');
      if (!txt || /^н/i.test(txt)) continue;
      const digits = txt.match(/[1-5]/g);
      n += digits ? digits.length : 0;

      // Без API стопку видно только по значку: минимум две оценки.
      if (isStackedMark(el) && !(digits && digits.length > 1)) n += 1;
    }

    return n;
  }

  /** Таблица журнала — та, где есть ячейки с именами учеников. */
  const journalTable = () =>
    [...document.querySelectorAll('table')].find((t) =>
      t.querySelector('[data-test-component^="studentCellInfoComments-"]')
    );

  /** Дорисовывает в открытую таблицу столбец «Оценок» и обновляет числа. */
  function applyCountColumn() {
    ensureCountGroup();
    const table = journalTable();
    if (!table || !table.tHead || !table.tBodies.length) return;

    const rows = [...table.tBodies[0].rows].filter((r) =>
      r.querySelector('[data-test-component^="studentCellInfoComments-"]')
    );
    if (!rows.length) return;

    const headRow = table.tHead.rows[0];
    if (headRow && !headRow.querySelector('[' + COUNT_ATTR + ']')) {
      const th = document.createElement('th');
      th.setAttribute(COUNT_ATTR, 'head');
      th.rowSpan = table.tHead.rows.length;
      th.textContent = 'Оценок';
      th.title = 'Сколько оценок у ученика в этом журнале; несколько оценок в одной ячейке считаются все';
      th.style.cssText =
        'padding:4px 8px;font-size:12px;font-weight:600;color:#475569;text-align:center;' +
        'white-space:nowrap;background:#f8fafc;border-left:2px solid #64748b;border-bottom:1px solid #eaebf0;';
      headRow.appendChild(th);
    }

    for (const row of rows) {
      let cell = row.querySelector('[' + COUNT_ATTR + ']');
      if (!cell) {
        cell = document.createElement('td');
        cell.setAttribute(COUNT_ATTR, 'marks');
        cell.title = 'Сколько оценок у ученика в этом журнале; несколько оценок в одной ячейке считаются все';
        cell.style.cssText =
          'padding:4px 8px;text-align:center;font-weight:700;font-size:13px;color:#1f6feb;' +
          'background:#f8fafc;border-left:2px solid #64748b;border-bottom:1px solid #eaebf0;';
        row.appendChild(cell);
      }
      const text = String(markCount(row));
      if (cell.textContent !== text) cell.textContent = text;
    }
  }

  let countTimer = null;
  let countObserver = null;

  function scheduleCountColumn() {
    if (countTimer) return;
    countTimer = setTimeout(() => {
      countTimer = null;
      try {
        applyCountColumn();
      } catch (e) {
        // таблица перерисовалась прямо во время обхода — дожнёмся следующей мутации
      }
      // В таблице могли появиться/измениться оценки — обновим карту из API.
      scheduleCountMarks();
    }, 350);
  }

  /** Наши собственные ячейки столбца «Оценок» — их правки наблюдатель игнорирует. */
  function isCountNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.matches && node.matches('[' + COUNT_ATTR + ']')) return true;
    return !!(node.closest && node.closest('[' + COUNT_ATTR + ']'));
  }

  /** Убирает столбец «Оценок» из таблицы (функция выключена в расширении). */
  function removeCountColumn() {
    document.querySelectorAll('[' + COUNT_ATTR + ']').forEach((n) => n.remove());
  }

  /** Включает столбец «Оценок»: рисует и следит за перерисовками таблицы. */
  function enableColumn() {
    applyCountColumn();
    loadCountMarks();
    if (countObserver) return;
    countObserver = new MutationObserver((list) => {
      const relevant = list.some((m) => {
        const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (el && el.closest && el.closest('[' + COUNT_ATTR + ']')) return false; // наши же правки
        // Вставка/удаление только наших ячеек — тоже не повод пересчитывать.
        const touched = [...(m.addedNodes || []), ...(m.removedNodes || [])];
        if (touched.length && touched.every(isCountNode)) return false;
        if (el && el.closest && el.closest('table')) return true;
        for (const n of m.addedNodes || []) {
          if (n.nodeType === 1 && (n.tagName === 'TABLE' || (n.querySelector && n.querySelector('table')))) return true;
        }
        return false;
      });
      if (relevant) scheduleCountColumn();
    });
    countObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  /** Выключает столбец «Оценок»: снимает наблюдатель и удаляет ячейки. */
  function disableColumn() {
    if (countObserver) {
      countObserver.disconnect();
      countObserver = null;
    }
    if (countTimer) {
      clearTimeout(countTimer);
      countTimer = null;
    }
    if (countMarksTimer) {
      clearTimeout(countMarksTimer);
      countMarksTimer = null;
    }
    countMarks.clear();
    countMarksAt = 0;
    countGroupKey = '';
    removeCountColumn();
  }

  // ---- расписание: цвет «домиков» домашнего задания ---------------------------

  const HW_GREEN = '#005e15'; // домашнее задание задано
  const HW_YELLOW = '#e6a700'; // отмечено «Без домашнего задания»
  const HW_RED = '#a60000'; // ничего не отмечено

  // Фон «домика» — как у МЭШ, но жёлтый для «Без домашнего задания».
  const HW_BG = {
    green: 'rgba(22, 207, 3, 0.21)',
    yellow: 'rgba(230, 167, 0, 0.24)',
    red: 'rgba(255, 19, 19, 0.11)',
  };

  const schedulePage = () => /\/teacher\/[^?#]*schedule/i.test(location.pathname);

  const hwCards = () =>
    [...document.querySelectorAll('[data-test-component^="scheduleDay-"][data-test-component*="Card"]')];

  const hwCardId = (card) => {
    const m = /Card-(\d+)/.exec(card.getAttribute('data-test-component') || '');
    return m ? m[1] : null;
  };

  function cookieValue(name) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    if (!m) return '';
    try {
      return decodeURIComponent(m[1]);
    } catch (e) {
      return m[1];
    }
  }

  /**
   * Состояние домашки по id урока: green / yellow / red.
   * «unknown» — данных нет (доп. образование): штатные цвета не трогаем.
   */
  const hwState = new Map();

  /** Последняя причина, по которой не удалось прочитать состояние домашки. */
  let hwLastError = '';
  let hwErrorShown = false;

  /** Разовое сообщение внизу страницы: раскраска не работает и почему. */
  function hwNotify(text) {
    if (hwErrorShown) return;
    hwErrorShown = true;
    const box = el(
      'div',
      'position:fixed;left:16px;bottom:16px;z-index:2147483645;max-width:340px;padding:10px 12px;' +
        'border-radius:10px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;' +
        'font:12px/1.45 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:0 8px 24px rgba(15,23,42,.18);'
    );
    box.setAttribute('data-mesh-skills-toast', '1');
    box.textContent = 'Помощник МЭШ: ' + text;
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 12000);
  }

  /** Ответ API: is_homework_exist — задана, is_homework_absences — «Без домашнего задания». */
  async function fetchHomeworkStates(ids) {
    if (!ids.length) return false;
    const token = cookieValue('aupd_token');
    if (!token) {
      hwLastError = 'не вижу сессию МЭШ (cookie aupd_token). Войдите заново и обновите страницу.';
      return false;
    }

    const url =
      location.origin + '/api/ej/core/teacher/v1/homework_presence?lesson_schedule_item_ids=' + ids.join(',');
    const res = await fetch(url, {
      credentials: 'include',
      headers: { authorization: token, 'x-mes-subsystem': 'teacherweb' },
    });
    if (!res.ok) {
      hwLastError = 'API домашки ответил HTTP ' + res.status + '. Перезайдите в МЭШ и обновите страницу.';
      return false;
    }

    const list = await res.json();
    if (!Array.isArray(list)) {
      hwLastError = 'API домашки вернул неожиданный ответ.';
      return false;
    }
    hwLastError = '';

    const got = Object.create(null);
    for (const item of list) {
      const id = String(item.lesson_schedule_item_id || '');
      if (!id) continue;
      got[id] = true;
      hwState.set(id, item.is_homework_exist ? 'green' : item.is_homework_absences ? 'yellow' : 'red');
    }
    for (const id of ids) if (!got[id] && !hwState.has(id)) hwState.set(id, 'unknown');
    return true;
  }

  /**
   * Красим «домики» домашнего задания в карточке урока.
   *
   * В карточке лежит два варианта значка — для узкого и широкого окна; МЭШ
   * показывает один из них. Красим все, иначе в полноэкранном режиме цвет
   * достаётся скрытому значку, а видимый остаётся штатным.
   */
  function paintHwBadge(card, state) {
    const badges = card.querySelectorAll('[data-test-component*="Home-badgeStatus"]');
    if (!badges.length) return;
    const color = state === 'green' ? HW_GREEN : state === 'yellow' ? HW_YELLOW : HW_RED;
    for (const badge of badges) {
      badge.style.setProperty('color', color, 'important');
      badge.style.setProperty('background-color', HW_BG[state], 'important');
      const svg = badge.querySelector('svg');
      if (svg) svg.style.setProperty('color', color, 'important');
      badge.setAttribute('data-mesh-hw', state);
    }
  }

  let hwTimer = null;
  let hwObserver = null;
  let hwLastFetch = 0;
  let hwFetching = false;

  async function applyScheduleColors() {
    if (!schedulePage() || hwFetching) return;

    const cards = hwCards();
    if (!cards.length) return;

    const missing = [];
    for (const card of cards) {
      const id = hwCardId(card);
      if (!id) continue;
      const state = hwState.get(id);
      if (!state) missing.push(id);
      else if (state !== 'unknown') paintHwBadge(card, state);
    }

    // Состояние домашки могли поменять на странице урока — раз в минуту
    // перечитываем всех видимых уроков заново.
    const stale = Date.now() - hwLastFetch > 60000;
    let ids = missing;
    if (!ids.length && stale) ids = cards.map(hwCardId).filter(Boolean);
    if (!ids.length) return;

    hwFetching = true;
    let ok = false;
    try {
      ok = await fetchHomeworkStates(ids);
    } catch (e) {
      ok = false;
    } finally {
      hwFetching = false;
      hwLastFetch = Date.now();
    }
    // Нет доступа к API — не долбим его на каждой перерисовке.
    if (!ok) {
      for (const id of ids) if (!hwState.has(id)) hwState.set(id, 'unknown');
      hwNotify(hwLastError || 'не удалось прочитать состояние домашнего задания.');
    }

    scheduleScheduleColors();
  }

  function scheduleScheduleColors() {
    if (hwTimer) return;
    hwTimer = setTimeout(() => {
      hwTimer = null;
      try {
        applyScheduleColors();
      } catch (e) {
        // расписание перерисовалось во время обхода — дожнёмся следующей мутации
      }
    }, 400);
  }

  function onScheduleVisible() {
    if (document.visibilityState !== 'visible') return;
    hwLastFetch = 0;
    scheduleScheduleColors();
  }

  /**
   * При изменении размера окна МЭШ переключает узкий и широкий вариант
   * карточки. Перекрашиваем: React мог пересобрать значок.
   */
  function onScheduleResize() {
    if (document.visibilityState !== 'visible') return;
    scheduleScheduleColors();
  }

  /** Включает раскраску «домиков» на странице расписания. */
  function enableSchedule() {
    document.addEventListener('visibilitychange', onScheduleVisible);
    window.addEventListener('resize', onScheduleResize);
    if (!hwObserver) {
      hwObserver = new MutationObserver(() => scheduleScheduleColors());
      hwObserver.observe(document.body, { childList: true, subtree: true });
    }
    scheduleScheduleColors();
  }

  /** Выключает раскраску и возвращает штатные цвета. */
  function disableSchedule() {
    if (hwObserver) {
      hwObserver.disconnect();
      hwObserver = null;
    }
    document.removeEventListener('visibilitychange', onScheduleVisible);
    window.removeEventListener('resize', onScheduleResize);
    if (hwTimer) {
      clearTimeout(hwTimer);
      hwTimer = null;
    }
    document.querySelectorAll('[data-mesh-hw]').forEach((badge) => {
      badge.removeAttribute('data-mesh-hw');
      badge.style.removeProperty('color');
      badge.style.removeProperty('background-color');
      const svg = badge.querySelector('svg');
      if (svg) svg.style.removeProperty('color');
    });
    document.querySelectorAll('[data-mesh-skills-toast]').forEach((n) => n.remove());
    hwErrorShown = false;
  }

  // ---- «Не задано» на период --------------------------------------------------

  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  const ruDate = (d) => pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear();
  const isoDate = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const parseIsoDate = (s) => {
    const p = String(s || '').split('-').map(Number);
    return p.length === 3 && p[0] && p[1] && p[2] ? new Date(p[0], p[1] - 1, p[2]) : null;
  };

  function apiHeaders(json) {
    const h = { 'x-mes-subsystem': 'teacherweb' };
    const token = cookieValue('aupd_token');
    if (token) h.authorization = token;
    if (json) {
      h['content-type'] = 'application/json';
      h.accept = 'application/json';
    }
    return h;
  }

  const profileId = () => cookieValue('profile_id') || localStorage.getItem('MES_API_PROFILE_ID') || '';
  const academicYearId = () => cookieValue('aid') || localStorage.getItem('MES_API_YEAR_ID') || '';

  /** Уроки учителя за диапазон дат (только обычные уроки, без доп. образования). */
  async function fetchScheduleRange(fromIso, toIso) {
    const teacher = profileId();
    const year = academicYearId();
    if (!teacher || !year) throw new Error('не удалось определить учителя или учебный год');

    const lessons = [];
    for (let page = 1; page <= 20; page++) {
      const url =
        location.origin +
        '/api/ej/plan/teacher/v1/schedule_items?academic_year_id=' + encodeURIComponent(year) +
        '&teacher_id=' + encodeURIComponent(teacher) +
        '&from=' + fromIso + '&to=' + toIso +
        '&with_course_calendar_info=true&with_group_class_subject_info=true&with_lesson_info=true&with_rooms_info=true' +
        '&page=' + page + '&per_page=400&original=true';
      const res = await fetch(url, { credentials: 'include', headers: apiHeaders(false) });
      if (!res.ok) throw new Error('расписание: HTTP ' + res.status);
      const list = await res.json();
      if (!Array.isArray(list)) throw new Error('расписание: неожиданный ответ');
      lessons.push(...list);
      if (list.length < 400) break;
    }
    return lessons;
  }

  async function fetchPresence(ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const part = ids.slice(i, i + 50);
      const res = await fetch(
        location.origin + '/api/ej/core/teacher/v1/homework_presence?lesson_schedule_item_ids=' + part.join(','),
        { credentials: 'include', headers: apiHeaders(false) }
      );
      if (!res.ok) continue;
      const list = await res.json();
      if (!Array.isArray(list)) continue;
      for (const item of list) out.set(String(item.lesson_schedule_item_id), item);
    }
    return out;
  }

  async function fetchAbsenceDates(groupId, fromRu, toRu) {
    const dates = new Set();
    for (let page = 1; page <= 20; page++) {
      const url =
        location.origin +
        '/api/ej/core/teacher/v1/homework_absences?begin_date=' + encodeURIComponent(fromRu) +
        '&end_date=' + encodeURIComponent(toRu) +
        '&group_id=' + encodeURIComponent(groupId) + '&page=' + page + '&per_page=100';
      const res = await fetch(url, { credentials: 'include', headers: apiHeaders(false) });
      if (!res.ok) throw new Error('отметки: HTTP ' + res.status);
      const list = await res.json();
      if (!Array.isArray(list)) break;
      for (const item of list) if (item && item.date) dates.add(item.date);
      if (list.length < 100) break;
    }
    return dates;
  }

  async function postHomeworkAbsence(groupId, dateRu) {
    const res = await fetch(location.origin + '/api/ej/core/teacher/v1/homework_absences', {
      method: 'POST',
      credentials: 'include',
      headers: apiHeaders(true),
      body: JSON.stringify({
        group_id: groupId,
        date: dateRu,
        created_by: Number(profileId()),
        date_assigned_on: ruDate(new Date()),
      }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  const isCancelledLesson = (l) => !!(l && (l.cancelled || l.deleted || l.is_deleted));

  /** Что будет отмечено: пары «класс + дата» без домашки и без существующей отметки. */
  async function buildNoHomeworkPlan(fromIso, toIso) {
    const lessons = await fetchScheduleRange(fromIso, toIso);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const byKey = new Map();
    let past = 0;
    for (const l of lessons) {
      if (!l || isCancelledLesson(l) || !l.group_id || !Array.isArray(l.date)) continue;
      const d = new Date(l.date[0], l.date[1] - 1, l.date[2]);
      if (d < today) { past++; continue; }
      const key = l.group_id + '|' + isoDate(d);
      if (byKey.has(key)) continue;
      byKey.set(key, {
        lessonId: String(l.id),
        groupId: Number(l.group_id),
        groupName: String(l.group_name || '').trim() || 'класс ' + l.group_id,
        dateRu: ruDate(d),
        dateIso: isoDate(d),
      });
    }
    const all = [...byKey.values()];

    const presence = await fetchPresence(all.map((p) => p.lessonId));
    const withHomework = [];
    const rest = [];
    for (const p of all) {
      const st = presence.get(p.lessonId);
      if (st && st.is_homework_exist) withHomework.push(p);
      else rest.push(p);
    }

    const groups = [...new Set(rest.map((p) => p.groupId))];
    const fromRu = ruDate(parseIsoDate(fromIso));
    const toRu = ruDate(parseIsoDate(toIso));
    const already = [];
    const pending = [];
    for (const g of groups) {
      const existing = await fetchAbsenceDates(g, fromRu, toRu).catch(() => new Set());
      for (const p of rest) {
        if (p.groupId !== g) continue;
        if (existing.has(p.dateRu)) already.push(p);
        else pending.push(p);
      }
    }

    return {
      total: all.length,
      past,
      withHomework,
      already,
      pending,
      groups: groups.length,
    };
  }

  let noHomeworkOpen = false;

  /** Окно «Не задано» на период: выбор дат → предпросмотр → запись. */
  function openNoHomeworkDialog() {
    if (noHomeworkOpen) return;
    noHomeworkOpen = true;

    const ui = openPanel('«Не задано» на период');
    ui.setSub('Все уроки выбранных дней получат отметку «Без домашнего задания». Прошедшие дни, уроки с заданной домашкой и уже отмеченные дни пропускаются.');

    const today = new Date();
    const from = document.createElement('input');
    from.type = 'date';
    from.value = isoDate(today);
    from.style.cssText = 'flex:1;padding:8px 10px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#fff;color:#0f172a;';

    const to = document.createElement('input');
    to.type = 'date';
    to.value = isoDate(new Date(today.getTime() + 6 * 864e5));
    to.style.cssText = from.style.cssText;

    const rows = el('div', 'display:flex;flex-direction:column;gap:10px;');
    const fromRow = el('div', 'display:flex;align-items:center;gap:10px;');
    fromRow.appendChild(el('span', 'font-size:13px;color:#475569;width:78px;flex:none;', 'Даты с'));
    fromRow.appendChild(from);
    const toRow = el('div', 'display:flex;align-items:center;gap:10px;');
    toRow.appendChild(el('span', 'font-size:13px;color:#475569;width:78px;flex:none;', 'по'));
    toRow.appendChild(to);
    rows.appendChild(fromRow);
    rows.appendChild(toRow);

    const info = el('div', 'margin-top:14px;font-size:12.5px;line-height:1.45;color:#475569;white-space:pre-line;', 'Считаю уроки…');
    const hint = el('div', 'margin-top:10px;font-size:11.5px;color:#94a3b8;line-height:1.4;', 'Записывается только отметка «Без домашнего задания». Задания не удаляются.');
    ui.setBody([rows, info, hint]);

    let plan = null;
    let busy = false;
    let stop = false;
    let timer = null;

    const closeDialog = () => {
      noHomeworkOpen = false;
      if (timer) clearTimeout(timer);
      ui.close();
    };

    const cancel = uiButton('Закрыть', 'ghost', () => {
      if (busy) { stop = true; cancel.textContent = 'Останавливаю…'; return; }
      closeDialog();
    });
    const apply = uiButton('Отметить', 'primary', () => runPlan());
    apply.disabled = true;
    ui.setFooter([apply, cancel]);

    const setInfo = (text, color) => {
      info.textContent = text;
      info.style.color = color || '#475569';
    };

    // Каждый пересчёт получает номер: если даты поменяли, пока шёл запрос,
    // устаревший ответ не должен перетирать свежий предпросмотр.
    let seq = 0;

    const refresh = async () => {
      if (busy) return;
      const my = ++seq;
      plan = null;
      apply.disabled = true;
      apply.textContent = 'Отметить';

      const a = parseIsoDate(from.value);
      const b = parseIsoDate(to.value);
      if (!a || !b) return setInfo('Выберите обе даты.', '#b91c1c');
      if (b < a) return setInfo('Дата «по» раньше даты «с».', '#b91c1c');
      const days = Math.round((b - a) / 864e5) + 1;
      if (days > 92) return setInfo('Слишком большой период: максимум 92 дня.', '#b91c1c');

      setInfo('Считаю уроки за ' + days + ' дн. …');
      let next;
      try {
        next = await buildNoHomeworkPlan(from.value, to.value);
      } catch (e) {
        if (my !== seq) return;
        return setInfo('Не получилось: ' + e.message, '#b91c1c');
      }
      if (my !== seq) return; // пока считали, даты успели поменяться
      plan = next;

      const parts = [];
      parts.push('Уроков в периоде: ' + plan.total + ' · классов: ' + plan.groups);
      const skip = [];
      if (plan.past) skip.push('прошедших дней: ' + plan.past);
      if (plan.withHomework.length) skip.push('с заданной домашкой: ' + plan.withHomework.length);
      if (plan.already.length) skip.push('уже отмечено: ' + plan.already.length);
      if (skip.length) parts.push('Пропущено — ' + skip.join(', ') + '.');

      if (!plan.pending.length) {
        setInfo(parts.join('\n') + '\nОтмечать нечего.');
        apply.textContent = 'Нечего отмечать';
        return;
      }

      parts.push('Будет отмечено: ' + plan.pending.length + '.');
      setInfo(parts.join('\n'));
      apply.disabled = false;
      apply.textContent = 'Отметить: ' + plan.pending.length;
    };

    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 400);
    };

    const runPlan = async () => {
      if (!plan || !plan.pending.length || busy) return;
      busy = true;
      seq++; // отменяем незавершённые пересчёты, чтобы не перебили отчёт
      apply.disabled = true;
      from.disabled = true;
      to.disabled = true;
      cancel.disabled = true;

      const total = plan.pending.length;
      let done = 0;
      const failures = [];
      stop = false;
      cancel.textContent = 'Остановить';

      for (let i = 0; i < total; i++) {
        if (stop) break;
        const p = plan.pending[i];
        setInfo('Отмечаю ' + (i + 1) + ' из ' + total + ' · ' + p.groupName + ' · ' + p.dateRu);
        try {
          await postHomeworkAbsence(p.groupId, p.dateRu);
          done++;
        } catch (e) {
          failures.push(p.groupName + ' · ' + p.dateRu + ': ' + e.message);
        }
        await sleep(120);
      }

      hwState.clear();
      hwLastFetch = 0;
      scheduleScheduleColors();

      busy = false;
      from.disabled = false;
      to.disabled = false;
      cancel.disabled = false;
      cancel.textContent = 'Закрыть';
      plan = null;
      apply.disabled = true;
      apply.textContent = 'Готово';
      ui.setSub('Готово');

      const lines = [];
      lines.push((stop ? 'Остановлено. ' : '') + 'Отмечено: ' + done + ' из ' + total + '.');
      if (failures.length) {
        lines.push('Ошибок: ' + failures.length + ':');
        lines.push(failures.slice(0, 8).join('\n'));
        if (failures.length > 8) lines.push('…');
      }
      setInfo(lines.join('\n'), failures.length ? '#b91c1c' : '#15803d');
    };

    from.addEventListener('change', scheduleRefresh);
    to.addEventListener('change', scheduleRefresh);

    ui.onClose(closeDialog);

    refresh();
  }

  // ---- переходы между страницами МЭШ -----------------------------------------

  const PENDING_KEY = 'meshSkillsPending';
  const LAST_JOURNAL_KEY = 'meshSkillsLastJournal';
  const SCHEDULE_URL = 'https://school.mos.ru/teacher/account/schedule';
  const JOURNAL_LINK = 'a[href*="/journal/my/"]';

  const onSchedule = () => /\/schedule/i.test(location.pathname);
  const onJournal = () => !!groupSelector();

  const journalIdInUrl = () => {
    const m = /\/journal\/my\/(\d+)/.exec(location.pathname);
    return m ? m[1] : null;
  };

  const sameUrl = (a, b) => {
    try {
      const x = new URL(a, location.href);
      const y = new URL(b, location.href);
      return x.origin === y.origin && x.pathname === y.pathname;
    } catch (e) {
      return false;
    }
  };

  const isoDay = (d) =>
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0');

  /** Запоминаем последний открытый журнал: из него удобно начинать оценку. */
  function rememberJournal() {
    const id = journalIdInUrl();
    if (!id) return;
    try {
      localStorage.setItem(LAST_JOURNAL_KEY, location.origin + '/teacher/study-process/journal/my/' + id);
    } catch (e) {}
  }

  /** Куда идти за журналом: из памяти, из списка классов на странице или из расписания. */
  async function journalUrl() {
    try {
      const saved = localStorage.getItem(LAST_JOURNAL_KEY);
      if (saved && /\/journal\/my\/\d+$/.test(saved)) return saved;
    } catch (e) {}

    let link = document.querySelector(JOURNAL_LINK);
    if (!link) {
      // Список «Мои классы» свёрнут в разделы — раскрываем первый.
      const head = document.querySelector('[data-test-component^="journalListSection-"] > div');
      if (head) {
        head.click();
        link = await waitFor(() => document.querySelector(JOURNAL_LINK), 'список журналов', 4000).catch(
          () => null
        );
      }
    }
    if (link && link.href) return link.href;

    // Запасной путь: любой свой класс из расписания.
    const from = isoDay(new Date());
    const to = isoDay(new Date(Date.now() + 30 * 864e5));
    const lessons = await fetchScheduleRange(from, to).catch(() => []);
    const lesson = (lessons || []).find((l) => l && l.group_id && !isCancelledLesson(l));
    if (lesson) return location.origin + '/teacher/study-process/journal/my/' + lesson.group_id;

    return null;
  }

  function goTo(url, action) {
    try {
      sessionStorage.setItem(PENDING_KEY, action);
    } catch (e) {}
    location.assign(url);
  }

  /** Уходим в журнал; возвращаем true, если переход начался. */
  async function openJournalForRun() {
    const url = await journalUrl();
    if (!url || sameUrl(url, location.href)) return false;
    goTo(url, 'run');
    return true;
  }

  const assessAllowed = () => FEATURES.assess !== false;

  /** Оценка: если открыт не журнал — сначала переходим в журнал. */
  async function ensureJournalThenRun() {
    if (!assessAllowed()) {
      alert('Оценка учебных умений выключена в расширении «Помощник МЭШ».');
      return;
    }

    if (journalIdInUrl() && !onJournal()) {
      await waitFor(() => groupSelector() && students().length > 0, 'журнал', 20000).catch(() => {});
    }

    if (!onJournal()) {
      if (!(await openJournalForRun())) {
        alert('Не нашёл журнал МЭШ. Откройте любой журнал с таблицей учеников и нажмите снова.');
      }
      return;
    }

    if (!students().length) {
      await waitFor(() => students().length > 0, 'таблицу учеников', 20000).catch(() => {});
    }
    if (!students().length) {
      alert('Не дождался таблицы учеников. Обновите страницу журнала и попробуйте снова.');
      return;
    }
    await start();
  }

  /** «Не задано» на период: если открыто не расписание — переходим в расписание. */
  function ensureScheduleThenNoHomework() {
    if (onSchedule()) {
      openNoHomeworkDialog();
      return;
    }
    goTo(SCHEDULE_URL, 'noHomework');
  }

  const pendingAction = () => {
    try {
      return sessionStorage.getItem(PENDING_KEY);
    } catch (e) {
      return null;
    }
  };

  const clearPending = () => {
    try {
      sessionStorage.removeItem(PENDING_KEY);
    } catch (e) {}
  };

  /** Продолжаем действие, ради которого ушли на другую страницу МЭШ. */
  async function resumePending() {
    const action = pendingAction();
    if (!action) return;

    if (action === 'noHomework') {
      if (!onSchedule()) {
        clearPending();
        return;
      }
      clearPending();
      await waitFor(
        () => document.querySelector('[data-test-component^="scheduleDay-"][data-test-component*="Card"]'),
        'расписание',
        25000
      ).catch(() => {});
      openNoHomeworkDialog();
      return;
    }

    if (action === 'run') {
      if (!onJournal()) {
        // Попали на список классов — уходим дальше, отметка в sessionStorage остаётся.
        if (!(await openJournalForRun())) clearPending();
        return;
      }
      clearPending();
      await waitFor(() => students().length > 0, 'таблицу учеников', 20000).catch(() => {});
      if (students().length && assessAllowed()) await start();
    }
  }

  /**
   * МЭШ — одностраничное приложение: переходы идут без перезагрузки.
   * Следим за адресом и подхватываем отложенное действие.
   */
  function watchNavigation() {
    rememberJournal();
    if (window.__meshSkillsNavTimer) clearInterval(window.__meshSkillsNavTimer);

    let path = location.pathname;
    window.__meshSkillsNavTimer = setInterval(() => {
      if (location.pathname === path) return;
      path = location.pathname;
      rememberJournal();
      resumePending();
    }, 800);

    resumePending();
  }

  // ---- запуск ----------------------------------------------------------------

  /** Один прогон: окно выбора классов → панель результата. */
  async function start() {
    if (window.__meshSkillsRunning) {
      alert('Оценка учебных умений уже выполняется. Дождитесь завершения.');
      return;
    }
    window.__meshSkillsRunning = true;
    try {
      if (HAS_CFG) {
        if (!CFG.classes || !CFG.classes.length) CFG.classes = [currentGroup()];
        await runWithUi(CFG);
        return;
      }

      if (!groupSelector()) {
        alert('Не вижу журнал МЭШ. Откройте журнал с таблицей учеников и нажмите кнопку снова.');
        return;
      }

      const classes = await listClasses();
      if (!classes.length) {
        alert('Не удалось прочитать список классов. Обновите страницу журнала и попробуйте снова.');
        return;
      }

      const choice = await askClasses(classes);
      if (!choice) return; // отменили

      await runWithUi(Object.assign({}, CFG, choice));
    } catch (e) {
      console.error(e);
      alert('Не получилось: ' + e.message);
    } finally {
      window.__meshSkillsRunning = false;
    }
  }

  // ---- вставка оценок из Excel -----------------------------------------------

  const PASTE_FORM_KEY = 'meshSkillsPasteForm';
  const PASTE_FORMS = [
    'Устный ответ',
    'Домашнее задание',
    'Тест',
    'Практическая работа',
    'Контрольная работа',
    'Решение задач',
    'Опрос',
    'Кратковременный письменный опрос',
    'Терминологический диктант',
    'Доклад',
    'Реферат',
    'Проект',
    'Творческая работа',
    'Исследовательская работа',
    'Конспект',
    'Зачет',
    'Олимпиада',
    'Конкурс',
    'Диалог/Полилог',
    'Комбинированная работа',
    'Виртуальный практикум',
    'Цифровое домашнее задание',
    'Независимая диагностика',
    'Конференция',
  ];

  /** Короткие подписи работ в шапке журнала → полное название формы контроля. */
  const WORK_ABBREV = {
    пр: 'Практическая работа',
    рз: 'Решение задач',
    кр: 'Контрольная работа',
    дз: 'Домашнее задание',
    ср: 'Самостоятельная работа',
    тест: 'Тест',
    тст: 'Тест',
    опр: 'Опрос',
    уст: 'Устный ответ',
    док: 'Доклад',
    реф: 'Реферат',
    прj: 'Проект',
    дикт: 'Терминологический диктант',
    зач: 'Зачет',
  };

  const MONTHS_GENITIVE = {
    январь: 'января',
    февраль: 'февраля',
    март: 'марта',
    апрель: 'апреля',
    май: 'мая',
    июнь: 'июня',
    июль: 'июля',
    август: 'августа',
    сентябрь: 'сентября',
    октябрь: 'октября',
    ноябрь: 'ноября',
    декабрь: 'декабря',
  };

  /**
   * Дата в шапке журнала, по которой можно открыть окно вставки.
   * Клик по подписи работы («пр», «рз») тоже подходит — тогда окно сразу
   * нацелено на эту работу.
   */
  function dateHeaderOf(target) {
    const node = target && target.nodeType === 1 ? target : target && target.parentElement;
    if (!node || !node.closest) return null;

    const workHead = node.closest('[data-test-component^="controlFormContentHeadCell-"]');
    if (workHead) {
      const m = /^controlFormContentHeadCell-(\d+)_(\d+)/.exec(
        workHead.getAttribute('data-test-component') || ''
      );
      const table = workHead.closest('table');
      if (m && table) {
        const marker = table.querySelector(
          '[data-test-component^="scheduleLessonCell-' + m[1] + '-"]'
        );
        const th = marker ? marker.closest('th') : null;
        if (th) return { th, workId: m[2] };
      }
      return null;
    }

    const th = node.closest('th');
    if (!th) return null;
    const marker = th.querySelector('[data-test-component^="scheduleLessonCell-"]');
    if (!marker) return null;
    return { th, workId: null };
  }

  /** Класс, дата, работы и номер урока для выбранного столбца журнала. */
  function lessonColumn(th, clientX, preferredWorkId) {
    const table = th.closest('table');
    if (!table) return null;
    const marker = th.querySelector('[data-test-component^="scheduleLessonCell-"]');
    const m = /^scheduleLessonCell-(\d+)/.exec(
      (marker && marker.getAttribute('data-test-component')) || ''
    );
    if (!m) return null;

    const rect = th.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    let month = '';
    const monthRow = table.tHead && table.tHead.rows[0];
    if (monthRow) {
      for (const cell of monthRow.children) {
        if (cell.tagName !== 'TH') continue;
        const name = norm(cell.textContent).toLowerCase();
        const gen = MONTHS_GENITIVE[name];
        if (!gen) continue;
        const r = cell.getBoundingClientRect();
        if (cx >= r.left && cx <= r.right) {
          month = gen;
          break;
        }
      }
    }

    const dayText = norm(th.textContent);
    const day = /^\d{1,2}$/.test(dayText) ? dayText : '';

    // У одной даты МЭШ может создать несколько работ — каждая свой столбец.
    const works = [];
    table
      .querySelectorAll('[data-test-component^="controlFormContentHeadCell-' + m[1] + '_"]')
      .forEach((head) => {
        const wm = /^controlFormContentHeadCell-\d+_(\d+)/.exec(
          head.getAttribute('data-test-component') || ''
        );
        if (!wm) return;
        if (works.some((work) => work.id === wm[1])) return;
        const short = norm(head.textContent);
        works.push({
          id: wm[1],
          el: head,
          short,
          name: WORK_ABBREV[short.toLowerCase()] || short || 'Работа',
        });
      });

    let index = 0;
    if (preferredWorkId) {
      const found = works.findIndex((work) => work.id === preferredWorkId);
      if (found >= 0) index = found;
    } else if (works.length > 1 && typeof clientX === 'number') {
      let last = -1;
      let hit = -1;
      works.forEach((work, i) => {
        const r = work.el.getBoundingClientRect();
        if (clientX >= r.left && clientX < r.right) hit = i;
        else if (clientX >= r.left && clientX <= r.right) last = i;
      });
      if (hit >= 0) index = hit;
      else if (last >= 0) index = last;
    }

    // Работы ещё нет: МЭШ создаст её при первой отметке.
    if (!works.length) works.push({ id: '0', el: null, short: '', name: '' });

    return {
      table,
      th,
      lessonId: m[1],
      day,
      month,
      works,
      workIndex: index,
      work: works[index],
      label: [day, month].filter(Boolean).join(' '),
    };
  }

  /** Ячейка отметки ученика в выбранном столбце (по уроку и работе). */
  function columnCell(row, info) {
    const work = info.work || {};
    const anchor =
      work.el && work.el.isConnected ? work.el.getBoundingClientRect() : info.th.getBoundingClientRect();
    let fallback = null;
    for (const td of row.children) {
      const cell = td.querySelector('[data-test-component^="markCell-"]');
      if (!cell) continue;
      const dc = cell.getAttribute('data-test-component') || '';
      if (/_average$/.test(dc) || /_finalResult$/.test(dc)) continue;
      const parts = dc.slice('markCell-'.length).split('_');
      if (parts.length < 2 || parts[1] !== info.lessonId) continue;
      if (work.id && parts[2] === work.id) return cell;
      const r = cell.getBoundingClientRect();
      if (Math.min(r.right, anchor.right) - Math.max(r.left, anchor.left) > 0) {
        if (!fallback) fallback = cell;
      }
    }
    return fallback;
  }

  /** Ученики журнала и их отметки в выбранном столбце. */
  function columnStudents(info) {
    const out = [];
    const body = info.table.tBodies[0];
    if (!body) return out;

    [...body.rows].forEach((tr) => {
      const infoCell = tr.querySelector('[data-test-component^="studentCellInfoComments-"]');
      if (!infoCell) return;
      const m = /studentCellInfoComments-(\d+)/.exec(
        infoCell.getAttribute('data-test-component') || ''
      );
      if (!m) return;

      const nameSpan = tr.querySelector('span[title]');
      const name = norm(nameSpan ? nameSpan.textContent : '');
      const numSpan = infoCell.parentElement && infoCell.parentElement.querySelector('span');
      const number = norm(numSpan ? numSpan.textContent : '');
      const cell = columnCell(tr, info);

      out.push({
        id: m[1],
        name: name || 'Ученик ' + m[1],
        number,
        cell,
        before: cell ? norm(cell.textContent) : '',
      });
    });
    return out;
  }

  /**
   * Строки из Excel: по одному значению в строке, лишние столбцы отбрасываются.
   * Пустые строки сохраняют позицию, «н»/«нб» и прочее отмечаются как не оценки.
   */
  function parsePasteText(text) {
    let lines = String(text || '')
      .replace(/\r/g, '')
      .split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

    const values = [];
    const ignored = [];
    lines.forEach((line) => {
      const first = line.split('\t')[0];
      const value = norm(first).replace(/^["'«»]|["'«»]$/g, '');
      if (/^[1-5]$/.test(value)) {
        values.push(value);
      } else {
        values.push('');
        if (value) ignored.push(value);
      }
    });
    return { values, ignored };
  }

  /** Нажимает на элемент через React-обработчик — так журнал сам открывает своё окно. */
  function reactClick(node) {
    if (!node) return false;
    const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
    const props = key && node[key];
    if (!props || typeof props.onClick !== 'function') return false;
    props.onClick({
      detail: 1,
      preventDefault() {},
      stopPropagation() {},
      currentTarget: node,
      target: node,
    });
    return true;
  }

  /**
   * Нажимает пункт штатного меню как настоящая мышь: наведение, нажатие и
   * отпускание. Журналу этого мало — он ещё ждёт hover, чтобы выбрать пункт.
   */
  async function menuItemClick(node) {
    if (!node) return false;
    const rect = node.getBoundingClientRect();
    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      view: window,
    };
    const pointer = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    const steps = [
      ['pointerover', pointer],
      ['pointerenter', pointer],
      ['mouseover', null],
      ['mouseenter', null],
      ['pointermove', pointer],
      ['mousemove', null],
      ['pointerdown', pointer],
      ['mousedown', null],
      ['pointerup', pointer],
      ['mouseup', null],
      ['click', null],
    ];
    for (const [type, extra] of steps) {
      const Ctor = extra && window.PointerEvent ? window.PointerEvent : MouseEvent;
      node.dispatchEvent(new Ctor(type, extra ? Object.assign({}, base, extra) : base));
      await sleep(40);
    }
    return true;
  }

  /** Голова столбца этой даты: выбранная работа, иначе любая существующая. */
  function workHeadFor(info) {
    if (info.work && info.work.el && info.work.el.isConnected) return info.work.el;
    const found = info.works.find((work) => work.el && work.el.isConnected);
    return found ? found.el : null;
  }

  const nativeOverlay = () => document.querySelector('.base-Popper-root');

  /**
   * Закрывает штатные всплывающие окна журнала кликом мимо.
   * Escape не используем: он заодно закрыл бы окно Помощника.
   */
  async function closeNativeOverlay() {
    const had = !!nativeOverlay();
    for (let i = 0; i < 4 && nativeOverlay(); i++) {
      const opts = {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: 0,
        clientX: 1,
        clientY: 1,
      };
      document.body.dispatchEvent(new MouseEvent('mousedown', opts));
      document.body.dispatchEvent(new MouseEvent('mouseup', opts));
      document.body.dispatchEvent(new MouseEvent('click', opts));
      await sleep(160);
    }
    // МЭШ дорисовывает закрытие: если открыть меню сразу, пункты не срабатывают.
    if (had) await sleep(300);
  }

  /** Открывает штатное меню столбца и возвращает пункт «Добавить столбец». */
  async function openColumnMenu(head) {
    await closeNativeOverlay();
    if (!head || !head.isConnected) return null;
    if (!reactClick(head)) return null;
    // Нажимать нужно именно внутренний пункт списка: у <li> обработчика нет.
    return waitFor(
      () =>
        document.querySelector(
          '[data-test-component^="controlFormContentAddColumn-"][data-test-component$="-listItemBox"]'
        ),
      'меню столбца',
      3500
    ).catch(() => null);
  }

  /** Формы контроля, которые журнал предлагает для этого урока. */
  async function readColumnForms(info) {
    const head = workHeadFor(info);
    if (!head) return [];
    const m = /^controlFormContentHeadCell-(\d+)_(\d+)/.exec(
      head.getAttribute('data-test-component') || ''
    );
    if (!m) return [];

    const prefix = 'controlFormContentSelectControlForm-' + m[1] + '_' + m[2] + '-';
    const forms = [];
    try {
      if (!(await openColumnMenu(head))) return [];
      // Меню дорисовывается: без паузы обработчики пунктов ещё не готовы.
      await sleep(450);
      const wrapper = document.querySelector(
        '[data-test-component="' + prefix + 'selectSingleWrapper"]'
      );
      if (!wrapper) return [];
      const key = Object.keys(wrapper).find((k) => k.startsWith('__reactProps$'));
      const props = key && wrapper[key];
      if (!props) return [];

      const ev = {
        detail: 1,
        button: 0,
        preventDefault() {},
        stopPropagation() {},
        currentTarget: wrapper,
        target: wrapper,
      };
      if (props.onMouseDown) props.onMouseDown.call(wrapper, ev);
      await sleep(150);
      if (props.onClick) props.onClick.call(wrapper, ev);

      const box = await waitFor(
        () =>
          document.querySelector(
            '[data-test-component^="' + prefix + '"][data-test-component$="-listItemBox"]'
          ),
        'список форм',
        2500
      ).catch(() => null);
      if (!box) return [];

      document.querySelectorAll('[data-test-component$="-listItemBox"]').forEach((node) => {
        const dc = node.getAttribute('data-test-component') || '';
        if (!dc.startsWith(prefix)) return;
        const id = dc.slice(prefix.length, -'-listItemBox'.length);
        if (!/^\d+$/.test(id)) return;
        if (forms.some((form) => form.id === id)) return;
        const caption = node.querySelector('span');
        const name = norm(caption ? caption.textContent : node.textContent);
        if (name) forms.push({ id, name });
      });

      // Закрываем выпадающий список его же тумблером: если закрыть меню
      // вместе с открытым списком, следующие клики по меню теряются.
      if (props.onMouseDown) props.onMouseDown.call(wrapper, ev);
      await sleep(120);
      if (props.onClick) props.onClick.call(wrapper, ev);
      await sleep(300);
      return forms;
    } finally {
      await closeNativeOverlay();
    }
  }

  /** Добавляет в дату столбец через штатное меню и задаёт ему форму контроля. */
  async function addColumnWithForm(info, formName) {
    const head = workHeadFor(info);
    if (!head) {
      return { ok: false, error: 'у даты ещё нет столбца — поставьте оценку, он появится сам' };
    }
    const hm = /^controlFormContentHeadCell-(\d+)_/.exec(
      head.getAttribute('data-test-component') || ''
    );
    if (!hm) return { ok: false, error: 'не удалось определить урок' };
    const lessonId = hm[1];
    const headsOf = () =>
      Array.from(
        document.querySelectorAll('[data-test-component^="controlFormContentHeadCell-' + lessonId + '_"]')
      );
    const headId = (node) => node.getAttribute('data-test-component') || '';
    const known = new Set(headsOf().map(headId));
    const isBlank = (node) => /_\d+_0$/.test(headId(node));

    try {
      // Меню иногда не успевает ожить после чтения форм — повторяем попытку.
      let fresh = null;
      for (let attempt = 1; attempt <= 2 && !fresh; attempt++) {
        if (attempt > 1) {
          await closeNativeOverlay();
          await sleep(600);
        }
        const addItem = await openColumnMenu(head);
        if (!addItem) continue;
        await sleep(450);
        await menuItemClick(addItem);
        fresh = await waitFor(
          () => headsOf().find((node) => !known.has(headId(node))) || null,
          'новый столбец',
          3000
        ).catch(() => null);
      }
      if (!fresh) return { ok: false, error: 'МЭШ не добавил столбец' };

      const fm = /^controlFormContentHeadCell-(\d+)_(\d+)/.exec(
        fresh.getAttribute('data-test-component') || ''
      );
      if (!fm) return { ok: false, error: 'не удалось прочитать новый столбец' };
      const prefix = 'controlFormContentSelectControlForm-' + fm[1] + '_' + fm[2] + '-';

      if (!(await openColumnMenu(fresh))) {
        return { ok: false, error: 'новый столбец не открылся' };
      }
      await sleep(450);
      const wrapper = document.querySelector(
        '[data-test-component="' + prefix + 'selectSingleWrapper"]'
      );
      if (!wrapper) return { ok: false, error: 'нет выбора формы контроля' };
      const key = Object.keys(wrapper).find((k) => k.startsWith('__reactProps$'));
      const props = key && wrapper[key];
      if (!props) return { ok: false, error: 'нет выбора формы контроля' };

      const ev = {
        detail: 1,
        button: 0,
        preventDefault() {},
        stopPropagation() {},
        currentTarget: wrapper,
        target: wrapper,
      };
      if (props.onMouseDown) props.onMouseDown.call(wrapper, ev);
      await sleep(150);
      if (props.onClick) props.onClick.call(wrapper, ev);

      const option = await waitFor(
        () =>
          [...document.querySelectorAll(
            '[data-test-component^="' + prefix + '"][data-test-component$="-listItemBox"]'
          )].find(
            (node) => norm((node.querySelector('span') || node).textContent) === formName
          ) || null,
        'форма «' + formName + '»',
        3000
      ).catch(() => null);
      if (!option) return { ok: false, error: 'в журнале нет формы «' + formName + '»' };
      await sleep(300);
      await menuItemClick(option);

      const committedNow = () => {
        if (fresh.isConnected && !isBlank(fresh)) return fresh;
        return (
          headsOf().find((node) => {
            if (known.has(headId(node)) || node === fresh) return false;
            return !isBlank(node);
          }) || null
        );
      };
      const committed = await waitFor(committedNow, 'столбец с формой', 6000).catch(() => null);
      if (!committed) return { ok: false, error: 'столбец создан, но форма не применилась' };
      const cm = new RegExp('^controlFormContentHeadCell-' + lessonId + '_(\\d+)$').exec(
        headId(committed)
      );
      if (!cm || cm[1] === '0') {
        return { ok: false, error: 'столбец создан без формы контроля' };
      }
      return { ok: true, workId: cm[1] };
    } finally {
      await closeNativeOverlay();
    }
  }

  const markPopup = () =>
    document.querySelector(
      '[data-test-component^="markCellAlteration-"][data-test-component$="-FastPopup"]'
    );

  const toastText = () => {
    const texts = [...document.querySelectorAll('.base-Popper-root')]
      .map((n) => norm(n.textContent))
      .filter(Boolean);
    return texts.length ? texts[texts.length - 1] : '';
  };

  async function closeMarkPopup() {
    const pop = markPopup();
    if (!pop) return;
    const x = pop.querySelector('[data-test-component$="iconButtonInPopover-iconButtonComponent"]');
    if (x) x.click();
    await sleep(150);
    if (markPopup() && markPopup() === pop) {
      const another = pop.querySelector('button');
      if (another) another.click();
      await sleep(150);
    }
  }

  /** Значение отметки без пометки комментария: «4к» → «4». */
  const markValue = (text) => {
    const m = /^([1-5])/.exec(norm(text));
    return m ? m[1] : norm(text);
  };

  /** Записывает комментарий в поле окна отметки так, чтобы его увидел React. */
  function setPopupComment(pop, comment) {
    const area = pop.querySelector(
      'textarea[data-test-component^="markFastCardCommentAreaInput-"]'
    );
    if (!area) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(area, comment);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  /**
   * Ставит отметку и/или комментарий через штатное окно МЭШ:
   * форма контроля → оценка → комментарий → «Сохранить».
   * Если value = null, меняется только комментарий у уже стоящей отметки.
   */
  async function saveMarkThroughPopup(cell, formName, value, comment) {
    await closeMarkPopup();
    if (!reactClick(cell)) return { ok: false, error: 'не удалось открыть ячейку' };

    const pop = await waitFor(markPopup, 'окно отметки', 4000).catch(() => null);
    if (!pop) {
      // В расширенном режиме журнал открывает боковую карточку — её не поддерживаем.
      if (document.querySelector('[data-test-component="AdvancedMarkCard-footerSidePage-actionBarPrimaryButton"]')) {
        const cancel = document.querySelector(
          '[data-test-component="AdvancedMarkCard-footerSidePage-actionBarSecondaryButton"]'
        );
        if (cancel) cancel.click();
        return {
          ok: false,
          error: 'журнал в «Расширенном режиме» — переключите на «Быстрый режим»',
        };
      }
      const toast = toastText();
      const locked = /зафиксирован|Невозможно/i.test(toast);
      return {
        ok: false,
        locked,
        error: locked
          ? 'столбец зафиксирован — отметки в нём менять нельзя'
          : toast || 'окно отметки не открылось',
      };
    }

    try {
      // Даём окну дорисоваться: иначе клик по оценке иногда теряется.
      await sleep(350);

      // «Не был» в быстром окне обычно нельзя снять, но выбор формы и оценки
      // включает «Сохранить» — так отметка заменяет отсутствие.
      const absence = pop.querySelector('[data-test-component="FastAbsence"]');
      if (value && absence && absence.checked && !absence.disabled) {
        absence.click();
        await sleep(150);
      }

      if (value) {
        if (formName) {
          const select = pop.querySelector(
            '[data-test-component="FastSelectControlForm-selectSingleWrapper"]'
          );
          if (select && norm(select.textContent) !== formName) {
            const clickable = select.querySelector('span[tabindex]') || select;
            clickable.click();
            const option = await waitFor(
              () =>
                [...document.querySelectorAll('li[data-test-component^="FastSelectControlForm-"]')].find(
                  (li) => norm(li.textContent) === formName
                ),
              'форма контроля',
              3000
            ).catch(() => null);
            if (!option) return { ok: false, error: 'не нашёл форму «' + formName + '»' };
            option.click();
            await sleep(200);
          }
        }

        const grade = pop.querySelector(
          '[data-test-component="FastMarkCard-SimpleMark-' + value + '"]'
        );
        if (!grade) return { ok: false, error: 'нет кнопки оценки ' + value };
        grade.click();
      }

      if (comment && !setPopupComment(pop, comment)) {
        return { ok: false, error: 'нет поля комментария' };
      }

      const save = await waitFor(
        () => {
          const b = pop.querySelector('[data-test-component="FastSave"]');
          return b && !b.disabled ? b : null;
        },
        'кнопка «Сохранить»',
        3000
      ).catch(() => null);
      if (!save) return { ok: false, error: 'кнопка «Сохранить» недоступна' };
      save.click();

      await waitFor(() => !document.body.contains(pop), 'закрытие окна отметки', 5000).catch(
        () => null
      );
      return { ok: true };
    } finally {
      if (markPopup()) await closeMarkPopup();
    }
  }

  /** Окно вставки: таблица учеников, форма контроля и сохранение через МЭШ. */
  function openPasteDialog(info) {
    // Пока открыто любое окно Помощника, второе не открываем.
    if (document.querySelector('[data-mesh-skills-ui]')) return;
    const students = columnStudents(info);
    if (!students.length) {
      window.alert('В этом столбце не нашлись ученики. Откройте журнал и попробуйте ещё раз.');
      return;
    }

    const ui = openPanel('Оценки в журнал', '620px');
    const group = currentGroup();
    const subBase = [group, info.label || 'выбранный урок'].filter(Boolean).join(' · ');
    const subFor = () =>
      subBase +
      (info.works.length > 1 ? ' · ' + (info.work.name || 'работа') : '') +
      '. Вставьте столбец из Excel или заполните вручную — сохраним через окно МЭШ.';
    ui.setSub(subFor());

    let busy = false;
    let savedForm = '';
    try {
      savedForm = localStorage.getItem(PASTE_FORM_KEY) || '';
    } catch (e) {}

    const body = [];
    const hint = el(
      'div',
      'font-size:12px;line-height:1.4;color:#475569;margin:0 0 6px;',
      'Окно открывается по Alt+клику на дату или на подпись работы («пр», «рз»). ' +
        'Вставьте столбец из Excel (Ctrl+V) — значения разложатся по ученикам сверху вниз; ' +
        'пустая строка оставляет ячейку пустой. Комментарий сохранится вместе с оценкой.'
    );
    body.push(hint);

    const textarea = el(
      'textarea',
      'width:100%;height:48px;box-sizing:border-box;padding:8px 10px;border:1px solid #cbd5e1;border-radius:10px;' +
        'font:12.5px/1.4 Consolas,monospace;color:#0f172a;background:#fff;resize:vertical;outline:none;',
      ''
    );
    textarea.placeholder = '5\n4\n—\n3\n5';
    textarea.setAttribute('spellcheck', 'false');
    body.push(textarea);

    const tools = el('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0 8px;');
    const smallButton = (text, onClick) => {
      const b = el(
        'button',
        'padding:5px 9px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;color:#334155;' +
          'font-size:11.5px;font-weight:600;cursor:pointer;',
        text
      );
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    };

    const pasteFromClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (!text) {
          setStatus('Буфер обмена пуст', 'warn');
          return;
        }
        fillFromText(text, 0);
      } catch (e) {
        setStatus('Не удалось прочитать буфер — вставьте в поле выше через Ctrl+V', 'warn');
      }
    };

    tools.appendChild(smallButton('Вставить из буфера', pasteFromClipboard));
    tools.appendChild(smallButton('Очистить', () => fillFromText('', 0)));
    const formHint = el(
      'div',
      'font-size:11.5px;color:#64748b;margin-left:auto;',
      'Форма контроля — одна на столбец'
    );
    tools.appendChild(formHint);
    body.push(tools);

    // У одной даты бывает несколько работ — выбираем, в какую сохранять.
    const workRow = el('div', 'display:flex;align-items:center;gap:8px;margin:0 0 8px;');
    const workLabel = el('div', 'font-size:12.5px;font-weight:600;color:#334155;', 'Работа:');
    const workSelect = document.createElement('select');
    workSelect.style.cssText =
      'flex:1;min-width:0;padding:8px 10px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;' +
      'font:13px -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;';
    const addColumnBtn = smallButton('Добавить столбец', () => onAddColumn());
    addColumnBtn.title = 'Создать в этой дате ещё один столбец с формой контроля';
    workRow.appendChild(workLabel);
    workRow.appendChild(workSelect);
    workRow.appendChild(addColumnBtn);
    body.push(workRow);

    const formRow = el('div', 'display:flex;align-items:center;gap:10px;margin:0 0 8px;');
    const formLabel = el('div', 'font-size:12.5px;font-weight:600;color:#334155;', 'Форма контроля:');
    const formSelect = document.createElement('select');
    formSelect.style.cssText =
      'flex:1;min-width:0;padding:8px 10px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;' +
      'font:13px -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;';
    PASTE_FORMS.forEach((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      formSelect.appendChild(option);
    });
    formSelect.value = PASTE_FORMS.includes(savedForm) ? savedForm : PASTE_FORMS[0];
    formSelect.addEventListener('change', () => {
      try {
        localStorage.setItem(PASTE_FORM_KEY, formSelect.value);
      } catch (e) {}
    });
    formRow.appendChild(formLabel);
    formRow.appendChild(formSelect);
    body.push(formRow);

    // Выбор формы для нового столбца — появляется после «Добавить столбец».
    const newColumnRow = el(
      'div',
      'display:none;align-items:center;gap:8px;margin:0 0 8px;flex-wrap:wrap;'
    );
    const newColumnLabel = el(
      'div',
      'font-size:12.5px;font-weight:600;color:#334155;',
      'Новый столбец:'
    );
    const newColumnSelect = document.createElement('select');
    newColumnSelect.style.cssText =
      'flex:1;min-width:0;padding:8px 10px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;' +
      'font:13px -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;';
    const newColumnCreate = smallButton('Создать', () => onCreateColumn());
    const newColumnCancel = smallButton('Отмена', () => {
      newColumnRow.style.display = 'none';
    });
    newColumnRow.appendChild(newColumnLabel);
    newColumnRow.appendChild(newColumnSelect);
    newColumnRow.appendChild(newColumnCreate);
    newColumnRow.appendChild(newColumnCancel);
    body.push(newColumnRow);

    const typeNote = el(
      'div',
      'display:none;font-size:12.5px;color:#334155;margin:0 0 8px;line-height:1.35;',
      ''
    );
    body.push(typeNote);

    /** Список работ даты: после добавления столбца он меняется. */
    const syncWorkChoice = () => {
      workSelect.textContent = '';
      info.works.forEach((work, i) => {
        const option = document.createElement('option');
        option.value = String(i);
        option.textContent =
          work.name || work.short || (work.id === '0' ? 'новая работа' : 'Работа');
        workSelect.appendChild(option);
      });
      workSelect.value = String(info.workIndex);
      workSelect.disabled = info.works.length < 2;
      workSelect.title = info.works.length < 2 ? 'У даты одна работа' : '';
      const canAdd = !!workHeadFor(info);
      addColumnBtn.disabled = !canAdd;
      addColumnBtn.title = canAdd
        ? 'Создать в этой дате ещё один столбец с формой контроля'
        : 'Сначала поставьте оценку — МЭШ создаст первый столбец';
    };

    /** Для уже созданной работы форма задана в журнале — менять её не нужно. */
    const syncFormChoice = () => {
      const work = info.work || {};
      const fixed = !!work.id && work.id !== '0';
      formRow.style.display = fixed ? 'none' : 'flex';
      typeNote.style.display = fixed ? 'block' : 'none';
      formHint.textContent = fixed ? 'Форма — из журнала' : 'Форма контроля — одна на столбец';
      typeNote.textContent = fixed
        ? 'Форма контроля: ' + (work.name || 'из журнала') + ' — уже задана в журнале.'
        : '';
    };
    syncWorkChoice();
    syncFormChoice();

    const status = el('div', 'font-size:12px;color:#475569;min-height:16px;margin:0 0 4px;line-height:1.35;', '');
    const setStatus = (text, kind) => {
      status.textContent = text || '';
      status.style.color = kind === 'error' ? '#b91c1c' : kind === 'ok' ? '#15803d' : kind === 'warn' ? '#b45309' : '#475569';
    };
    body.push(status);

    const wrap = el(
      'div',
      'border:1px solid #e2e8f0;border-radius:12px;overflow:auto;flex:1 1 auto;' +
        'min-height:130px;max-height:calc(88vh - 300px);'
    );
    const table = el('table', 'width:100%;border-collapse:separate;border-spacing:0;font-size:13px;');
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    [
      { text: '№', style: 'width:30px;' },
      { text: 'Ученик', style: 'min-width:140px;' },
      { text: 'Было', style: 'width:52px;' },
      { text: 'Оценка', style: 'width:66px;' },
      { text: 'Комментарий', style: 'width:190px;' },
    ].forEach((col) => {
      const th = el(
        'th',
        'position:sticky;top:0;z-index:1;background:#f8fafc;color:#64748b;font-size:11.5px;font-weight:600;' +
          'text-align:left;padding:7px 8px;border-bottom:1px solid #e2e8f0;' +
          col.style,
        col.text
      );
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const rows = students.map((student) => {
      const tr = document.createElement('tr');
      const num = el(
        'td',
        'padding:4px 8px;color:#94a3b8;font-size:11.5px;border-bottom:1px solid #f1f5f9;',
        student.number || ''
      );
      const nameTd = el(
        'td',
        'padding:4px 8px;border-bottom:1px solid #f1f5f9;line-height:1.25;',
        student.name
      );
      nameTd.title = student.name;
      const beforeTd = el(
        'td',
        'padding:4px 8px;border-bottom:1px solid #f1f5f9;font-weight:600;color:#475569;text-align:center;',
        student.before
      );

      const inputTd = el('td', 'padding:4px 8px;border-bottom:1px solid #f1f5f9;');
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.maxLength = 1;
      input.autocomplete = 'off';
      input.style.cssText =
        'width:56px;box-sizing:border-box;padding:4px 6px;border:2px solid #e2e8f0;border-radius:8px;' +
        'text-align:center;font:700 14px/1.2 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;' +
        'background:#fff;outline:none;';
      input.addEventListener('focus', () => {
        input.style.borderColor = '#93c5fd';
        input.select();
      });
      input.addEventListener('blur', () => {
        input.style.borderColor = '#e2e8f0';
      });
      input.addEventListener('input', () => {
        input.style.borderColor = '#e2e8f0';
        const v = input.value.replace(/[^\d]/g, '').slice(-1);
        if (input.value !== v) input.value = v;
      });
      input.addEventListener('keydown', (e) => {
        const index = rows.indexOf(row);
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          const next = rows[index + 1];
          if (next) next.input.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = rows[index - 1];
          if (prev) prev.input.focus();
        }
      });
      inputTd.appendChild(input);

      const commentTd = el('td', 'padding:4px 8px;border-bottom:1px solid #f1f5f9;');
      const commentInput = document.createElement('input');
      commentInput.type = 'text';
      commentInput.autocomplete = 'off';
      commentInput.placeholder = 'необязательно';
      commentInput.style.cssText =
        'width:100%;box-sizing:border-box;padding:4px 7px;border:2px solid #e2e8f0;border-radius:8px;' +
        'font:12px/1.25 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;' +
        'background:#fff;outline:none;';
      commentInput.addEventListener('focus', () => {
        commentInput.style.borderColor = '#93c5fd';
      });
      commentInput.addEventListener('blur', () => {
        commentInput.style.borderColor = '#e2e8f0';
      });
      commentTd.appendChild(commentInput);

      tr.appendChild(num);
      tr.appendChild(nameTd);
      tr.appendChild(beforeTd);
      tr.appendChild(inputTd);
      tr.appendChild(commentTd);
      tbody.appendChild(tr);

      const row = { student, input, commentInput, beforeTd, touched: false };
      return row;
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    body.push(wrap);

    const fillFromText = (text, start) => {
      const parsed = parsePasteText(text);
      const values = parsed.values;
      let filled = 0;
      rows.forEach((row, i) => {
        if (i < start) return;
        const v = values[i - start] || '';
        row.input.value = v;
        row.touched = true;
        if (v) filled++;
      });
      const extra = Math.max(0, values.length - Math.max(0, rows.length - start));
      const infoText =
        'Заполнено значений: ' + filled + ' из ' + rows.length +
        (extra ? ' · лишние ' + extra + ' строк пропущены' : '') +
        (parsed.ignored.length ? ' · не оценки: ' + parsed.ignored.length : '');
      setStatus(infoText, filled ? 'ok' : 'warn');
      const firstEmpty = rows.find((row, i) => i >= start && !row.input.value);
      if (firstEmpty && text) firstEmpty.input.focus({ preventScroll: true });
      return { filled, extra, ignored: parsed.ignored.length };
    };

    textarea.addEventListener('paste', (e) => {
      const text = e.clipboardData && e.clipboardData.getData('text');
      if (!text) return;
      e.preventDefault();
      fillFromText(text, 0);
    });

    wrap.addEventListener('paste', (e) => {
      const input = e.target;
      if (!input || input.tagName !== 'INPUT') return;
      const text = e.clipboardData && e.clipboardData.getData('text');
      if (!text || text.indexOf('\n') === -1) return;
      const start = rows.findIndex((row) => row.input === input);
      if (start < 0) return;
      e.preventDefault();
      fillFromText(text, start);
    });

    ui.setBody(body);

    // Таблица занимает всё оставшееся место и прокручивается отдельно:
    // поле вставки и форма контроля остаются на виду.
    const bodyEl = ui.getBody();
    bodyEl.style.display = 'flex';
    bodyEl.style.flexDirection = 'column';
    bodyEl.style.flex = '1 1 auto';
    bodyEl.style.minHeight = '0';
    bodyEl.style.overflow = 'hidden';

    const closeDialog = () => {
      if (busy) return;
      ui.close();
    };
    ui.onClose(closeDialog);

    const showFooter = () => {
      ui.setFooter([
        uiButton('Сохранить оценки', 'primary', () => saveAll()),
        uiButton('Закрыть', 'ghost', closeDialog),
      ]);
    };
    showFooter();

    /** Вопрос по каждой уже стоящей оценке или отметке об отсутствии. */
    const askReplace = (student, oldValue, newValue) =>
      new Promise((resolve) => {
        const absence = /^н/i.test(oldValue);
        const question = el(
          'div',
          'flex:1 1 100%;font-size:13px;line-height:1.4;color:#334155;margin-bottom:2px;',
          absence
            ? 'У ' + student.name + ' стоит «' + oldValue + '». Поставить ' + newValue + '?'
            : 'У ' + student.name + ' стоит ' + oldValue + '. Заменить на ' + newValue + '?'
        );
        const finish = (answer) => {
          showFooter();
          resolve(answer);
        };
        const yes = uiButton(absence ? 'Поставить' : 'Заменить', 'primary', () => finish('yes'));
        const all = uiButton(absence ? 'Поставить все' : 'Заменить все', '', () => finish('all'));
        const no = uiButton('Пропустить', '', () => finish('no'));
        const none = uiButton('Пропустить все', '', () => finish('none'));
        ui.setFooter([question, yes, all, no, none]);
        yes.focus();
      });

    const studentRow = (id) =>
      [...info.table.tBodies[0].rows].find((tr) =>
        tr.querySelector('[data-test-component="studentCellInfoComments-' + id + '"]')
      );

    const currentCell = (row) => {
      const tr = studentRow(row.student.id);
      return tr ? columnCell(tr, info) : null;
    };

    const refreshBefore = (row) => {
      const cell = currentCell(row);
      row.student.before = cell ? norm(cell.textContent) : '';
      row.beforeTd.textContent = row.student.before;
    };

    /** Переключение работы: обновляем «Было» и очищаем введённые оценки. */
    const applyWork = (index) => {
      const work = info.works[index];
      if (!work) return;
      info.workIndex = index;
      info.work = work;
      rows.forEach((row) => {
        refreshBefore(row);
        row.input.value = '';
        row.input.style.borderColor = '#e2e8f0';
        row.commentInput.value = '';
      });
      textarea.value = '';
      setStatus('', '');
      syncFormChoice();
      ui.setSub(subFor());
    };

    workSelect.addEventListener('change', () => applyWork(Number(workSelect.value)));

    /** «Добавить столбец»: читаем формы, которые журнал даёт для этой даты. */
    async function onAddColumn() {
      if (busy) return;
      addColumnBtn.disabled = true;
      const label = addColumnBtn.textContent;
      addColumnBtn.textContent = 'Читаю…';
      setStatus('Смотрю, какие формы контроля доступны в журнале…');
      try {
        const forms = await readColumnForms(info);
        if (!forms.length) {
          setStatus(
            'Не удалось прочитать формы контроля. Закройте окно и попробуйте ещё раз.',
            'warn'
          );
          return;
        }
        const existing = new Set(
          info.works.map((work) => work.name).filter((name) => name && name !== 'Работа')
        );
        newColumnSelect.textContent = '';
        forms.forEach((form) => {
          const option = document.createElement('option');
          option.value = form.name;
          option.textContent = form.name + (existing.has(form.name) ? ' — уже есть' : '');
          option.disabled = existing.has(form.name);
          newColumnSelect.appendChild(option);
        });
        const available = forms.filter((form) => !existing.has(form.name));
        const preferred =
          available.find((form) => form.name === (info.work && info.work.name)) || available[0];
        if (!preferred) {
          setStatus('У этой даты уже есть все доступные формы контроля.', 'warn');
          return;
        }
        newColumnSelect.value = preferred.name;
        newColumnCreate.disabled = false;
        newColumnRow.style.display = 'flex';
        newColumnRow.scrollIntoView({ block: 'nearest' });
        setStatus('Выберите форму контроля для нового столбца и нажмите «Создать».');
      } finally {
        addColumnBtn.disabled = !workHeadFor(info);
        addColumnBtn.textContent = label;
      }
    }

    /** Создаёт столбец выбранной формы и переключает окно на него. */
    async function onCreateColumn() {
      if (busy) return;
      const formName = newColumnSelect.value;
      if (!formName) return;

      busy = true;
      ui.setCloseVisible(false);
      newColumnCreate.disabled = true;
      newColumnCancel.disabled = true;
      addColumnBtn.disabled = true;
      setStatus('Добавляю столбец «' + formName + '»…');
      try {
        const result = await addColumnWithForm(info, formName);
        if (!result.ok) {
          setStatus(result.error || 'Не удалось добавить столбец', 'error');
          return;
        }
        const adopted = lessonColumn(info.th, null, result.workId);
        if (adopted) {
          info.works = adopted.works;
          info.workIndex = adopted.workIndex;
          info.work = adopted.work;
        }
        newColumnRow.style.display = 'none';
        syncWorkChoice();
        applyWork(info.workIndex);
        setStatus('Столбец «' + formName + '» добавлен: можно вводить оценки.', 'ok');
      } finally {
        busy = false;
        ui.setCloseVisible(true);
        newColumnCreate.disabled = false;
        newColumnCancel.disabled = false;
        addColumnBtn.disabled = !workHeadFor(info);
      }
    }

    const saveAll = async () => {
      if (busy) return;
      const work = info.work || {};
      const fixedForm = !!work.id && work.id !== '0';
      const chosenForm = formSelect.value;
      if (!fixedForm) {
        try {
          localStorage.setItem(PASTE_FORM_KEY, chosenForm);
        } catch (e) {}
      }

      const plan = [];
      const results = [];
      for (const row of rows) {
        const raw = norm(row.input.value);
        const comment = norm(row.commentInput.value);
        if (!raw && !comment) continue;
        if (raw && !/^[1-5]$/.test(raw)) {
          row.input.style.borderColor = '#fca5a5';
          results.push({ row, kind: 'invalid', value: raw, text: 'не оценка: «' + raw + '»' });
          continue;
        }
        refreshBefore(row);
        const before = row.student.before;
        const beforeValue = markValue(before);

        // Комментарий можно сохранить и без новой оценки — у уже стоящей отметки.
        if (!raw) {
          if (!before) {
            results.push({
              row,
              kind: 'invalid',
              value: '',
              text: 'комментарий без оценки сохранить нельзя',
            });
            continue;
          }
          plan.push({ row, value: null, before, beforeValue, comment });
          continue;
        }

        if (beforeValue === raw) {
          if (comment) plan.push({ row, value: null, before, beforeValue, comment });
          else results.push({ row, kind: 'same', value: raw, text: 'уже стоит' });
          continue;
        }

        // «н» и «нб» тоже заменяем оценкой — по подтверждению.
        plan.push({ row, value: raw, before, beforeValue, comment });
      }

      if (!plan.length) {
        const sameRows = results.filter((r) => r.kind === 'same').length;
        const invalidRows = results.filter((r) => r.kind === 'invalid').length;
        const entered = rows.filter(
          (r) => norm(r.input.value) || norm(r.commentInput.value)
        ).length;
        setStatus(
          invalidRows
            ? 'Проверьте строки: нужны оценки 1–5, а комментарий — к уже стоящей оценке.'
            : sameRows === entered
            ? 'Все введённые оценки уже стоят в журнале.'
            : 'Введите хотя бы одну оценку или комментарий.',
          invalidRows ? 'error' : 'warn'
        );
        return;
      }

      let replaceAll = false;
      let skipAll = false;
      const queue = [];
      for (const item of plan) {
        if (item.value && item.before && !replaceAll) {
          if (skipAll) {
            results.push({ row: item.row, kind: 'skip', value: item.value, text: 'пропущено по выбору' });
            continue;
          }
          const answer = await askReplace(item.row.student, item.beforeValue, item.value);
          if (answer === 'no' || answer === 'none') {
            if (answer === 'none') skipAll = true;
            results.push({ row: item.row, kind: 'skip', value: item.value, text: 'пропущено по выбору' });
            continue;
          }
          if (answer === 'all') replaceAll = true;
        }
        queue.push(item);
      }

      if (!queue.length) {
        showSummary(results, 0);
        return;
      }

      busy = true;
      ui.setCloseVisible(false);
      let stop = false;
      ui.setFooter([uiButton('Остановить', 'ghost', () => { stop = true; })]);
      let locked = false;

      for (let i = 0; i < queue.length; i++) {
        if (stop) {
          results.push({ row: queue[i].row, kind: 'skip', value: queue[i].value, text: 'остановлено' });
          continue;
        }
        const item = queue[i];
        setStatus(
          (item.value ? 'Сохраняю ' : 'Сохраняю комментарий ') +
            (i + 1) + ' из ' + queue.length + ': ' + item.row.student.name + '…'
        );
        refreshBefore(item.row);
        const cell = currentCell(item.row);
        if (!cell) {
          results.push({ row: item.row, kind: 'error', value: item.value || '', text: 'ячейка не найдена' });
          continue;
        }
        const saved = await saveMarkThroughPopup(
          cell,
          fixedForm ? null : chosenForm,
          item.value,
          item.comment
        );
        if (!saved.ok) {
          results.push({
            row: item.row,
            kind: 'error',
            value: item.value,
            text: saved.error || 'не удалось сохранить',
          });
          if (saved.locked) {
            locked = true;
            break;
          }
          continue;
        }

        if (!item.value) {
          refreshBefore(item.row);
          results.push({
            row: item.row,
            kind: 'saved',
            value: '',
            text: 'комментарий сохранён',
          });
          continue;
        }

        // Убеждаемся, что оценка действительно появилась в журнале.
        const applied = await waitFor(
          () => {
            const c = currentCell(item.row);
            return c && norm(c.textContent).includes(item.value);
          },
          'оценка в журнале',
          2500
        ).catch(() => null);
        refreshBefore(item.row);
        if (!applied) {
          results.push({
            row: item.row,
            kind: 'error',
            value: item.value,
            text: 'окно закрылось, но оценка не появилась',
          });
          continue;
        }
        results.push({
          row: item.row,
          kind: 'saved',
          value: item.value,
          text: item.comment ? 'оценка и комментарий' : 'сохранено',
        });
      }

      busy = false;
      ui.setCloseVisible(true);
      showSummary(results, queue.length, locked);
    };

    const showSummary = (results, total, locked) => {
      const count = (kind) => results.filter((r) => r.kind === kind).length;
      const saved = count('saved');
      const same = count('same');
      const skipped = count('skip');
      const errors = count('error');
      const invalid = count('invalid');

      const summary = el('div', 'font-size:13px;font-weight:600;color:#334155;margin:0 0 8px;line-height:1.4;', '');
      summary.textContent =
        'Готово. Сохранено: ' + saved +
        (same ? ' · уже стояло: ' + same : '') +
        (skipped ? ' · пропущено: ' + skipped : '') +
        (errors ? ' · ошибок: ' + errors : '') +
        (invalid ? ' · не оценки: ' + invalid : '');
      summary.style.color = errors || invalid ? '#b45309' : '#15803d';

      const lines = [];
      if (locked) {
        lines.push(
          el(
            'div',
            'font-size:12.5px;line-height:1.45;color:#b45309;margin:0 0 8px;',
            'Столбец зафиксирован: отметки в нём менять нельзя. Скорее всего, это прошедший период.'
          )
        );
      }
      results.forEach((r) => {
        if (r.kind === 'saved') return;
        const color = r.kind === 'error' || r.kind === 'invalid' ? '#b91c1c' : '#64748b';
        lines.push(
          el(
            'div',
            'font-size:12px;line-height:1.4;color:' + color + ';',
            r.row.student.name + ' — ' + r.text +
              (r.kind === 'invalid' || !r.value ? '' : ' (нужно ' + r.value + ')')
          )
        );
      });
      if (saved) {
        lines.push(
          el(
            'div',
            'font-size:12px;line-height:1.4;color:#64748b;margin-top:6px;',
            'Оценки и комментарии сохранены по одной через штатное окно МЭШ — проверьте столбец в журнале.'
          )
        );
      }

      // Итог — обычный текст: возвращаем телу нормальную прокрутку.
      bodyEl.style.display = 'block';
      bodyEl.style.flex = 'none';
      bodyEl.style.minHeight = '';
      bodyEl.style.overflow = 'auto';
      ui.setBody([summary].concat(lines));
      ui.setFooter([uiButton('Закрыть', 'primary', () => ui.close())]);
    };

    textarea.focus();
  }

  let pasteClickHandler = null;

  /**
   * Окно вставки открывается по Alt+клику на дату, чтобы обычный клик
   * работал как в МЭШ.
   */
  function enablePaste() {
    if (pasteClickHandler) return;
    pasteClickHandler = (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || !e.altKey) return;
      const hit = dateHeaderOf(e.target);
      if (!hit) return;
      const info = lessonColumn(hit.th, e.clientX, hit.workId);
      if (!info) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      openPasteDialog(info);
    };
    document.addEventListener('click', pasteClickHandler, true);
  }

  function disablePaste() {
    if (pasteClickHandler) document.removeEventListener('click', pasteClickHandler, true);
    pasteClickHandler = null;
    document.querySelectorAll('[data-mesh-skills-ui]').forEach((n) => n.remove());
  }

  // ---- кнопки на странице ----------------------------------------------------

  /**
   * В правом нижнем углу — маленькая кнопка «МЭШ». Свёрнутая, она занимает
   * минимум места; по клику открывает компактную панель с двумя действиями
   * и переключателями функций. Настройки хранятся в localStorage страницы,
   * поэтому расширению не нужно ничего передавать в скрипт.
   */
  function mountLauncher() {
    // Скрипт мог обновиться прямо на открытой странице: убираем кнопку
    // предыдущей версии, чтобы панель всегда была новой.
    document.querySelectorAll('[data-mesh-skills-launcher]').forEach((n) => n.remove());

    const host = document.createElement('div');
    host.setAttribute('data-mesh-skills-launcher', '1');
    host.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483646;';
    const root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

    const style = document.createElement('style');
    style.textContent =
      ':host{all:initial;}' +
      '*{box-sizing:border-box;}' +
      '.wrap{position:relative;font:12px/1.4 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;}' +
      '.pill{display:flex;align-items:center;justify-content:center;height:28px;min-width:46px;padding:0 10px;' +
      'border-radius:999px;border:1px solid #cbd5e1;background:rgba(255,255,255,.96);color:#334155;' +
      'font:700 11px/1 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:0 4px 14px rgba(15,23,42,.18);' +
      'cursor:pointer;transition:background .15s,border-color .15s,color .15s;}' +
      '.pill:hover,.wrap.open .pill{background:#fff;border-color:#94a3b8;color:#0f172a;}' +
      '.panel{display:none;position:absolute;right:0;bottom:34px;width:228px;padding:7px;background:#fff;' +
      'border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 12px 32px rgba(15,23,42,.24);}' +
      '.wrap.open .panel{display:block;}' +
      '.btn{display:block;width:100%;margin:0 0 4px;padding:7px 9px;border-radius:8px;border:1px solid #e2e8f0;' +
      'background:#f8fafc;color:#0f172a;font:600 12px/1.2 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;' +
      'text-align:left;cursor:pointer;white-space:nowrap;}' +
      '.btn:hover{background:#f1f5f9;border-color:#cbd5e1;}' +
      '.btn.primary{background:#1f6feb;border-color:#1f6feb;color:#fff;}' +
      '.btn.primary:hover{background:#1a5fd0;}' +
      '.btn:disabled{opacity:.45;cursor:default;}' +
      '.btn:last-of-type{margin-bottom:0;}' +
      '.sep{height:1px;background:#eef2f7;margin:6px 2px;}' +
      '.opt{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;border-radius:6px;' +
      'color:#334155;cursor:pointer;font-size:11.5px;line-height:1.25;}' +
      '.opt:hover{background:#f8fafc;}' +
      '.opt input{width:14px;height:14px;margin:0;accent-color:#1f6feb;cursor:pointer;flex:none;}' +
      '.ver{margin:5px 6px 1px;font-size:10px;color:#94a3b8;text-align:right;user-select:none;}';
    root.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    root.appendChild(wrap);

    const panel = document.createElement('div');
    panel.className = 'panel';
    wrap.appendChild(panel);

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pill';
    pill.textContent = 'МЭШ';
    pill.title = 'Помощник МЭШ: действия и настройки';
    pill.setAttribute('aria-label', pill.title);
    wrap.appendChild(pill);

    const btnAssess = document.createElement('button');
    btnAssess.type = 'button';
    btnAssess.className = 'btn primary';
    btnAssess.textContent = 'Оценка учебных умений';
    panel.appendChild(btnAssess);

    const btnNoHw = document.createElement('button');
    btnNoHw.type = 'button';
    btnNoHw.className = 'btn';
    btnNoHw.textContent = '«Не задано» на период';
    btnNoHw.title = 'Отметить «Без домашнего задания» на выбранные даты';
    panel.appendChild(btnNoHw);

    panel.appendChild(el('div', '', '')).className = 'sep';

    /** Строка с галочкой: подпись + переключатель. */
    const addOption = (text, key) => {
      const label = document.createElement('label');
      label.className = 'opt';
      const span = document.createElement('span');
      span.textContent = text;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = FEATURES[key] !== false;
      input.addEventListener('change', () => {
        if (applyFeatureSettings) applyFeatureSettings({ [key]: input.checked }, true);
      });
      label.appendChild(span);
      label.appendChild(input);
      panel.appendChild(label);
      return input;
    };

    const optAssess = addOption('Оценка учебных умений', 'assess');
    const optCount = addOption('Столбец оценок', 'count');
    const optPaste = addOption('Вставка оценок по дате', 'paste');
    const optSchedule = addOption('Домашка в расписании', 'schedule');

    const ver = el('div', '', 'v' + VERSION);
    ver.className = 'ver';
    ver.title = 'Помощник МЭШ: скрипт v' + VERSION;
    panel.appendChild(ver);

    let open = false;
    const onDocPointer = (e) => {
      if (!e.composedPath || !e.composedPath().includes(host)) setOpen(false);
    };

    const render = () => {
      wrap.classList.toggle('open', open);
      btnAssess.disabled = FEATURES.assess === false;
      btnAssess.title = FEATURES.assess === false ? 'Оценка выключена в настройках' : '';
      optAssess.checked = FEATURES.assess !== false;
      optCount.checked = FEATURES.count !== false;
      optPaste.checked = FEATURES.paste !== false;
      optSchedule.checked = FEATURES.schedule !== false;
    };

    const setOpen = (value) => {
      open = !!value;
      render();
      if (open) document.addEventListener('pointerdown', onDocPointer, true);
      else document.removeEventListener('pointerdown', onDocPointer, true);
    };

    refreshLauncherPanel = render;
    pill.addEventListener('click', () => setOpen(!open));

    let busy = false;
    btnAssess.addEventListener('click', async () => {
      if (busy || window.__meshSkillsRunning || FEATURES.assess === false) return;
      setOpen(false);
      busy = true;
      btnAssess.disabled = true;
      try {
        await ensureJournalThenRun();
      } finally {
        busy = false;
        render();
      }
    });

    btnNoHw.addEventListener('click', () => {
      setOpen(false);
      ensureScheduleThenNoHomework();
    });

    render();
    document.body.appendChild(host);
  }

  // ---- запуск на странице ------------------------------------------------------

  /**
   * «Помощник МЭШ» работает сам: расширение только приносит скрипт и обновляет
   * его. Всё остальное — на странице: маленькая кнопка «МЭШ» раскрывает панель
   * с действиями и переключателями. Настройки хранятся в localStorage сайта,
   * поэтому расширению не нужно ничего передавать в скрипт.
   */
  function setupExtension() {
    document.documentElement.setAttribute('data-mesh-skills-ext', '1');

    // Первый запуск: фиксируем начальные настройки, чтобы дальше менять только их.
    if (!readSavedFeatures()) saveFeatures();

    /** Включает/выключает функции по изменениям из панели и сохраняет выбор. */
    applyFeatureSettings = (changes, save) => {
      if (changes && typeof changes === 'object') {
        for (const key of Object.keys(FEATURES)) {
          if (typeof changes[key] !== 'boolean' || changes[key] === FEATURES[key]) continue;
          FEATURES[key] = changes[key];

          if (key === 'count') {
            if (FEATURES.count) enableColumn();
            else disableColumn();
          } else if (key === 'schedule') {
            if (FEATURES.schedule) enableSchedule();
            else disableSchedule();
          } else if (key === 'paste') {
            if (FEATURES.paste) enablePaste();
            else disablePaste();
          }
        }
      }
      if (save) saveFeatures();
      if (refreshLauncherPanel) refreshLauncherPanel();
    };

    // Совместимость со старым окном расширения: оно могло присылать команды.
    const onMessage = (e) => {
      if (e.source !== window || !e.data || e.data.__meshSkills !== 'ctl') return;
      const m = e.data;

      const changes = {};
      for (const key of ['count', 'assess', 'schedule', 'paste']) {
        if (typeof m[key] === 'boolean') changes[key] = m[key];
      }
      if (Object.keys(changes).length) applyFeatureSettings(changes, true);

      if (m.noHomework) ensureScheduleThenNoHomework();
      if (m.run) ensureJournalThenRun();
    };

    window.addEventListener('message', onMessage);

    if (FEATURES.count) enableColumn();
    else disableColumn();

    if (FEATURES.schedule) enableSchedule();
    else disableSchedule();

    if (FEATURES.paste) enablePaste();
    else disablePaste();

    // Кнопка «МЭШ» есть всегда: это единственное место с настройками.
    mountLauncher();

    window.__meshSkillsCleanup = () => {
      window.removeEventListener('message', onMessage);
      if (window.__meshSkillsNavTimer) clearInterval(window.__meshSkillsNavTimer);
      testIdObserver.disconnect();
      disableColumn();
      disableSchedule();
      disablePaste();
      document.documentElement.removeAttribute('data-mesh-skills-ext');
      document
        .querySelectorAll('[data-mesh-skills-ui],[data-mesh-skills-launcher],[data-mesh-skills-toast]')
        .forEach((n) => n.remove());
    };
  }

  setupExtension();
  watchNavigation();
})();

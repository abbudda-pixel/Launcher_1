import difflib
import os
import re
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

# Основные настройки путей и адресов
TARGET_URL = "https://vipforum.ru/antifraudrussia"
BASE_DIR = "soft/AF_parcer"
FILE_INIT = os.path.join(BASE_DIR, "AntiFraud2026_0.html")
FILE_NEW = os.path.join(BASE_DIR, "AntiFraud2026_new.html")
FILE_MARKERS = os.path.join(BASE_DIR, "AntiFraud2026_markers.html")
FILE_REPORT = os.path.join(BASE_DIR, "report.txt")

# Ссылка через htmlpreview.github.io для рендеринга HTML как веб-страницы в браузере
REPO_FILE_URL = "https://htmlpreview.github.io/?https://github.com/abbudda-pixel/Launcher_1/blob/main/soft/AF_parcer/AntiFraud2026_markers.html"

# Отслеживаемые разделы сайта
SECTIONS = ["Дата", "Место проведения", "Программа", "Партнёры", "Спикеры"]

# Пороги сходства по разделам:
# 1.0 = строгое сравнение (любое изменение цифры/буквы фиксируется)
# 0.85 = мягкое сравнение для длинных описаний в Программе и Спикерах
SECTION_THRESHOLDS = {
    "Дата": 1.0,
    "Место проведения": 0.95,
    "Партнёры": 1.0,
    "Спикеры": 0.85,
    "Программа": 0.85,
}


def norm(text):
    """Нормализует текст: убирает неразрывные пробелы, унифицирует кавычки и тире,
    убирает пробелы перед знаками препинания и сжимает множественные пробелы.
    """
    if not text:
        return ""
    text = text.replace("\xa0", " ").replace("\u200b", "")
    # Единый вид кавычек
    text = re.sub(r"[«»„“”]", '"', text)
    # Единый вид тире и дефисов
    text = re.sub(r"[–—−]", "-", text)
    # Сжимаем пробелы и переносы строк
    text = re.sub(r"\s+", " ", text).strip()
    # Убираем лишние пробелы перед знаками препинания
    text = re.sub(r"\s+([.,:;!?)\]])", r"\1", text)
    # Убираем лишние пробелы сразу после открывающих скобок
    text = re.sub(r"([(\[])\s+", r"\1", text)
    return text


def fetch_html(url):
    """Загружает страницу через headless Chromium, прокручивает до конца и раскрывает вкладки залов."""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 1440, "height": 900},
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            locale="ru-RU",
        )
        page = context.new_page()
        page.goto(url, wait_until="networkidle", timeout=60000)
        page.wait_for_timeout(3000)

        # Плавная прокрутка страницы через JS для срабатывания lazy-load Tilda без кликов по ссылкам
        page.evaluate("""async () => {
            for (let y = 0; y <= document.body.scrollHeight; y += 800) {
                window.scrollTo(0, y);
                await new Promise(r => setTimeout(r, 200));
            }
            window.scrollTo(0, 0);
        }""")
        page.wait_for_timeout(1500)

        # Раскрываем все вкладки залов в программе и возвращаемся на первую вкладку
        for tab_name in ["Большой зал", "Малый зал", "Лекторий", "Большой зал"]:
            try:
                loc = page.locator(f"text='{tab_name}'").last
                if loc.is_visible():
                    loc.click(timeout=1500)
                    page.wait_for_timeout(400)
            except Exception:
                pass

        print("Фактический URL страницы:", page.url)
        html = page.content()
        browser.close()
    return html


def extract_sections(html):
    """Извлекает смысловые блоки по каждому разделу в виде множеств (set)."""
    soup = BeautifulSoup(html, "html.parser")
    data = {sec: set() for sec in SECTIONS}

    # Удаляем скрипты и стили
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    lines = [norm(s) for s in soup.stripped_strings if norm(s)]

    # 1. ДАТА (ищем дату в первом экране до блока "Что обсудим")
    date_re = re.compile(
        r"^\d{1,2}(?:\s*-\s*\d{1,2})?\s+[а-яё]+\s+202\d(?:\s*г\.?)?$",
        re.IGNORECASE,
    )
    for line in lines:
        if "Что обсудим" in line:
            break
        if date_re.match(line):
            data["Дата"].add(line)
            break

    # 2. МЕСТО ПРОВЕДЕНИЯ (игнорируем пункт верхнего меню, берем основной блок с адресом)
    for idx, line in enumerate(lines):
        if "Цифровое Деловое Пространство" in line or "ул. Покровка" in line:
            start = max(0, idx - 1)
            chunk = [
                l
                for l in lines[start : idx + 3]
                if "Место проведения" not in l and "Организаторы" not in l
            ]
            data["Место проведения"].add(" | ".join(chunk))
            break

    # 3. СПИКЕРЫ (сохраняем статус *приглашен к участию в карточке спикера)
    in_speakers = False
    fio_re = re.compile(
        r"^[А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+(\s+[А-ЯЁ][а-яё-]+)?$"
    )
    i = 0
    while i < len(lines):
        line = lines[i]
        if "Спикеры форума" in line:
            in_speakers = True
            i += 1
            continue
        if in_speakers:
            if (
                "Получите официальное приглашение" in line
                or "Программа форума" in line
            ):
                break
            if fio_re.match(line):
                role_parts = []
                status_note = ""
                j = i + 1
                while (
                    j < len(lines)
                    and not fio_re.match(lines[j])
                    and "Получите официальное" not in lines[j]
                ):
                    if lines[j].lower().startswith("*приглашен"):
                        status_note = lines[j]
                    else:
                        role_parts.append(lines[j])
                    j += 1
                role = " ".join(role_parts)
                entry = f"{line} — {role}" if role else line
                if status_note:
                    entry = f"{entry} ({status_note})"
                data["Спикеры"].add(entry)
                i = j
                continue
        i += 1

    # 4. ПРОГРАММА (группируем по сессиям, сохраняя смысловые пункты и статус приглашения)
    in_program = False
    current_session_header = ""
    time_re = re.compile(r"^\d{2}:\d{2}\s*-\s*\d{2}:\d{2}$")
    noise = {
        "*В программе возможны изменения",
        "Большой зал",
        "Малый зал",
        "Лекторий",
        "Темы к обсуждению:",
        "Модератор:",
        "Спикеры:",
        "Приглашённые спикеры:",
        "-",
        "•",
        "●",
        "Предусмотрена",
        "Прямая трансляция",
    }

    idx = 0
    while idx < len(lines):
        line = lines[idx]
        if "Программа форума" in line:
            in_program = True
            idx += 1
            continue
        if in_program:
            if "Условия" in line and len(line) < 25:
                break
            if line in noise:
                idx += 1
                continue
            if time_re.match(line):
                title_line = ""
                if (
                    idx + 1 < len(lines)
                    and not time_re.match(lines[idx + 1])
                    and lines[idx + 1] not in noise
                ):
                    title_line = lines[idx + 1]
                current_session_header = (
                    f"[{line} | {title_line}]" if title_line else f"[{line}]"
                )
                data["Программа"].add(current_session_header)
                idx += 1
                continue
            if current_session_header and len(line) > 3:
                if line not in current_session_header:
                    data["Программа"].add(f"{current_session_header} {line}")
        idx += 1

    # 5. ПАРТНЁРЫ (извлекаем чистое имя файла логотипа или alt-текст без CDN-параметров ресайза)
    soup_raw = BeautifulSoup(html, "html.parser")
    partner_zone = False
    for el in soup_raw.find_all(["div", "img", "p", "h2", "h3", "strong"]):
        txt = norm(el.get_text()) if el.name != "img" else ""
        if "Партнеры" in txt and len(txt) < 30:
            partner_zone = True
        if partner_zone and "Контакты" in txt and len(txt) < 30:
            break
        if partner_zone and el.name == "img":
            real_url = el.get("data-original") or el.get("src") or ""
            clean_url = real_url.split("?")[0]
            filename = clean_url.split("/")[-1]
            alt = norm(el.get("alt", ""))
            if (
                filename
                and filename not in {"placeholder.png", "_.png", "1.png"}
                and "watch" not in filename
                and "empty" not in clean_url
            ):
                p_name = alt if alt else f"Логотип ({filename})"
                data["Партнёры"].add(p_name)

    return data


def is_similar(str1, str2, threshold=0.85):
    """Проверяет сходство двух строк через difflib.SequenceMatcher.
    Исключение: изменение статуса '*приглашен' всегда считается значимым изменением.
    """
    inv1 = "*приглашен" in str1.lower()
    inv2 = "*приглашен" in str2.lower()
    if inv1 != inv2:
        return False

    # Убираем префикс сессии [10:00 - 11:30 | ...] для чистого сравнения текста
    s1 = re.sub(r"^\[.*?\]\s*", "", str1).lower()
    s2 = re.sub(r"^\[.*?\]\s*", "", str2).lower()

    # Унифицируем нумерацию списков в начале строки (1) -> 1.)
    s1 = re.sub(r"^(\d+)[).]\s*", r"\1. ", s1)
    s2 = re.sub(r"^(\d+)[).]\s*", r"\1. ", s2)

    # Унифицируем ФИО формата "Фамилия Имя Отчество" -> "Фамилия И.О."
    fio_full_re = re.compile(
        r"\b([а-яё]{2,})\s+([а-яё])[а-яё]+\s+([а-яё])[а-яё]+\b"
    )
    s1_short = fio_full_re.sub(r"\1 \2.\3.", s1)
    s2_short = fio_full_re.sub(r"\1 \2.\3.", s2)

    ratio_raw = difflib.SequenceMatcher(None, s1, s2).ratio()
    ratio_short = difflib.SequenceMatcher(None, s1_short, s2_short).ratio()

    return max(ratio_raw, ratio_short) >= threshold


def compare_sections(old_data, new_data, default_threshold=0.85):
    """Сравнивает множества элементов по каждому разделу с индивидуальным порогом сходства."""
    changes = {}
    has_any_changes = False

    for section in SECTIONS:
        threshold = SECTION_THRESHOLDS.get(section, default_threshold)
        old_set = old_data.get(section, set())
        new_set = new_data.get(section, set())

        raw_added = sorted(list(new_set - old_set))
        raw_removed = sorted(list(old_set - new_set))

        filtered_added = []
        matched_removed_indices = set()

        for add_item in raw_added:
            found_similar = False
            for idx, rem_item in enumerate(raw_removed):
                if idx in matched_removed_indices:
                    continue
                if is_similar(add_item, rem_item, threshold=threshold):
                    matched_removed_indices.add(idx)
                    found_similar = True
                    break
            if not found_similar:
                filtered_added.append(add_item)

        filtered_removed = [
            rem_item
            for idx, rem_item in enumerate(raw_removed)
            if idx not in matched_removed_indices
        ]

        if filtered_added or filtered_removed:
            has_any_changes = True
        changes[section] = {
            "added": filtered_added,
            "removed": filtered_removed,
        }

    return has_any_changes, changes


def create_markers_html(current_html, changes):
    """Создает HTML-файл с полупрозрачной красной заливкой поверх всех добавленных или измененных блоков,
    а также добавляет автономный JS-переключатель вкладок залов для корректной работы локально и в htmlpreview.
    """
    soup = BeautifulSoup(current_html, "html.parser")

    added_items = []
    for section_data in changes.values():
        added_items.extend(section_data["added"])

    # Добавляем стиль полупрозрачной красной заливки поверх стилей Tilda
    style_tag = soup.new_tag("style")
    style_tag.string = """
    .af-diff-highlight {
        background-color: rgba(255, 0, 0, 0.3) !important;
        box-shadow: inset 0 0 0 2000px rgba(255, 0, 0, 0.25) !important;
        outline: 3px solid red !important;
        border-radius: 4px !important;
    }
    .af-tab-active {
        background-color: #ff0000 !important;
        color: #ffffff !important;
        border-color: #ff0000 !important;
    }
    """
    if soup.head:
        soup.head.append(style_tag)

    for item in added_items:
        # Подсветка логотипов партнеров
        if item.startswith("Логотип ("):
            filename = item.replace("Логотип (", "").rstrip(")")
            for img in soup.find_all("img"):
                src_all = (img.get("data-original") or "") + (
                    img.get("src") or ""
                )
                if filename in src_all:
                    parent = img.find_parent(["div", "a", "li"]) or img
                    parent["class"] = parent.get("class", []) + [
                        "af-diff-highlight"
                    ]
            continue

        # Очищаем служебные префиксы [10:00 - 11:30 | ...] и приписку статуса для точного поиска текста в DOM
        clean_item = re.sub(r"^\[.*?\]\s*", "", item)
        clean_item = re.sub(
            r"\s*\(\*приглашен.*?\)$", "", clean_item, flags=re.IGNORECASE
        )
        target_phrase = clean_item.split("—")[0].strip()

        if len(target_phrase) < 4:
            continue

        # Подсвечиваем родительский блок найденного текстового узла
        search_snippet = re.escape(target_phrase[:35])
        for tag in soup.find_all(string=re.compile(search_snippet)):
            parent = tag.find_parent(
                ["div", "tr", "li", "p", "span", "strong", "b"]
            )
            if parent:
                parent["class"] = parent.get("class", []) + [
                    "af-diff-highlight"
                ]

    # Автономный скрипт переключения вкладок залов (работает в локальном файле и htmlpreview без серверов Tilda)
    tabs_script = soup.new_tag("script")
    tabs_script.string = """
    document.addEventListener("DOMContentLoaded", function() {
        var hallNames = ["Большой зал", "Малый зал", "Лекторий"];
        var tabButtons = Array.from(document.querySelectorAll("a, button, div, li, span")).filter(function(el) {
            if (el.children.length > 0) return false;
            var txt = (el.textContent || "").trim();
            return hallNames.indexOf(txt) !== -1;
        });

        var panelsByHall = {};
        var allRecords = Array.from(document.querySelectorAll(".t-rec"));

        hallNames.forEach(function(name) {
            panelsByHall[name] = [];
        });

        // Привязываем блоки Tilda к залам по характерным сессиям каждого зала
        var hallSignatures = {
            "Большой зал": ["Единый контур антифрода", "Опасные технологии и ИИ", "Регулирование: финансовый сектор", "Международный контур"],
            "Малый зал": ["Демо-день ИЦК", "Цифровая идентичность как точка атаки", "Финансовая ответственность и модель распределения"],
            "Лекторий": ["Антифрод в телекоме", "Правоохранительный контур антифрода", "Антифрод и общество"]
        };

        allRecords.forEach(function(rec) {
            var txt = rec.textContent || "";
            hallNames.forEach(function(hall) {
                var matched = hallSignatures[hall].some(function(sig) {
                    return txt.indexOf(sig) !== -1;
                });
                if (matched && panelsByHall[hall].indexOf(rec) === -1) {
                    panelsByHall[hall].push(rec);
                }
            });
        });

        // Также поддерживаем стандартные контейнеры вкладок Tilda (t395 / t397 / data-tab-rec-ids)
        document.querySelectorAll("[data-tab-rec-ids]").forEach(function(btn) {
            var txt = (btn.textContent || "").trim();
            var ids = (btn.getAttribute("data-tab-rec-ids") || "").split(",");
            if (hallNames.indexOf(txt) !== -1) {
                ids.forEach(function(id) {
                    var el = document.getElementById("rec" + id.trim());
                    if (el && panelsByHall[txt].indexOf(el) === -1) {
                        panelsByHall[txt].push(el);
                    }
                });
            }
        });

        function showHall(selectedHall) {
            hallNames.forEach(function(hall) {
                var show = (hall === selectedHall);
                panelsByHall[hall].forEach(function(el) {
                    el.style.setProperty("display", show ? "block" : "none", "important");
                    el.style.setProperty("opacity", show ? "1" : "0", "important");
                    el.style.setProperty("visibility", show ? "visible" : "hidden", "important");
                });
            });

            tabButtons.forEach(function(btn) {
                var target = btn.closest("a, button, li, [data-tab-rec-ids]") || btn;
                if ((btn.textContent || "").trim() === selectedHall) {
                    target.classList.add("af-tab-active");
                } else {
                    target.classList.remove("af-tab-active");
                }
            });
        }

        tabButtons.forEach(function(btn) {
            var clickTarget = btn.closest("a, button, li, [data-tab-rec-ids]") || btn;
            clickTarget.style.cursor = "pointer";
            clickTarget.addEventListener("click", function(e) {
                var hall = (btn.textContent || "").trim();
                if (hallNames.indexOf(hall) !== -1) {
                    e.preventDefault();
                    e.stopPropagation();
                    showHall(hall);
                }
            }, true);
        });

        // По умолчанию показываем Большой зал, если найдены блоки других залов
        if (panelsByHall["Большой зал"].length > 0) {
            showHall("Большой зал");
        }
    });
    """
    if soup.body:
        soup.body.append(tabs_script)

    with open(FILE_MARKERS, "w", encoding="utf-8") as f:
        f.write(str(soup))


def save_report(changes):
    """Сохраняет текстовый отчет для тела письма."""
    lines = ["Обнаружены изменения на сайте АнтиФрод Россия:\n"]

    for section in SECTIONS:
        added = changes[section]["added"]
        removed = changes[section]["removed"]

        if not added and not removed:
            continue

        lines.append(f"=== {section.upper()} ===")
        if added:
            lines.append("Добавлено:")
            for item in added:
                lines.append(f"  + {item}")
        if removed:
            lines.append("Убрано:")
            for item in removed:
                lines.append(f"  - {item}")
        lines.append("")

    lines.append(
        "Файл с визуальной подсветкой изменений прикреплен к этому письму (AntiFraud2026_markers.html), а также доступен для просмотра в браузере по ссылке:"
    )
    lines.append(REPO_FILE_URL)

    with open(FILE_REPORT, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


def main():
    # Удаляем старый отчет перед новым запуском
    if os.path.exists(FILE_REPORT):
        os.remove(FILE_REPORT)

    # Определяем эталонный файл для сравнения (при первом запуске AntiFraud2026_0.html, далее AntiFraud2026_new.html)
    base_file = FILE_NEW if os.path.exists(FILE_NEW) else FILE_INIT
    if not os.path.exists(base_file):
        raise FileNotFoundError(f"Не найден базовый файл: {base_file}")

    with open(base_file, "r", encoding="utf-8") as f:
        old_html = f.read()

    current_html = fetch_html(TARGET_URL)

    old_data = extract_sections(old_html)
    new_data = extract_sections(current_html)

    print("База:", {k: len(v) for k, v in old_data.items()})
    print("Сайт:", {k: len(v) for k, v in new_data.items()})

    has_changes, changes = compare_sections(
        old_data, new_data, default_threshold=0.85
    )

    if not has_changes:
        print("Изменений не обнаружено. Письмо не отправляется.")
        return

    print("Обнаружены изменения! Сохраняем файлы и отчет...")

    # Сохраняем актуальную версию страницы для следующих ежедневных проверок
    with open(FILE_NEW, "w", encoding="utf-8") as f:
        f.write(current_html)

    # Генерируем HTML с красной полупрозрачной заливкой и текстовый отчет
    create_markers_html(current_html, changes)
    save_report(changes)


if __name__ == "__main__":
    main()

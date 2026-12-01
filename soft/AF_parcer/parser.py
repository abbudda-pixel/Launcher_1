import difflib
import os
import re
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

TARGET_URL = "https://vipforum.ru/antifraudrussia"
BASE_DIR = "soft/AF_parcer"
FILE_INIT = os.path.join(BASE_DIR, "AntiFraud2026_0.html")
FILE_NEW = os.path.join(BASE_DIR, "AntiFraud2026_new.html")
FILE_MARKERS = os.path.join(BASE_DIR, "AntiFraud2026_markers.html")
FILE_REPORT = os.path.join(BASE_DIR, "report.txt")

REPO_FILE_URL = "https://htmlpreview.github.io/?https://github.com/abbudda-pixel/Launcher_1/blob/main/soft/AF_parcer/AntiFraud2026_markers.html"

SECTIONS = ["Дата", "Место проведения", "Программа", "Партнёры", "Спикеры"]

SECTION_THRESHOLDS = {
    "Дата": 1.0,
    "Место проведения": 0.95,
    "Партнёры": 1.0,
    "Спикеры": 0.9,
    "Программа": 0.9,
}


def norm(text):
    if not text:
        return ""
    text = text.replace("\xa0", " ").replace("\u200b", "")
    text = re.sub(r"[«»„“”]", '"', text)
    text = re.sub(r"[–—−]", "-", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([.,:;!?)\]])", r"\1", text)
    text = re.sub(r"([(\[])\s+", r"\1", text)
    return text


def fetch_html(url):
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

        page.evaluate("""async () => {
            for (let y = 0; y <= document.body.scrollHeight; y += 800) {
                window.scrollTo(0, y);
                await new Promise(r => setTimeout(r, 200));
            }
            window.scrollTo(0, 0);
        }""")
        page.wait_for_timeout(1500)

        for tab_name in ["Большой зал", "Малый зал", "Лекторий"]:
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
    soup = BeautifulSoup(html, "html.parser")
    data = {sec: set() for sec in SECTIONS}

    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    lines = [norm(s) for s in soup.stripped_strings if norm(s)]

    # 1. ДАТА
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

    # 2. МЕСТО ПРОВЕДЕНИЯ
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

    # 3. СПИКЕРЫ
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

    # 4. ПРОГРАММА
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

    # 5. ПАРТНЁРЫ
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
    inv1 = "*приглашен" in str1.lower()
    inv2 = "*приглашен" in str2.lower()
    if inv1 != inv2:
        return False

    s1 = re.sub(r"^\[.*?\]\s*", "", str1).lower()
    s2 = re.sub(r"^\[.*?\]\s*", "", str2).lower()

    s1 = re.sub(r"^(\d+)[).]\s*", r"\1. ", s1)
    s2 = re.sub(r"^(\d+)[).]\s*", r"\1. ", s2)

    fio_full_re = re.compile(
        r"\b([а-яё]{2,})\s+([а-яё])[а-яё]+\s+([а-яё])[а-яё]+\b"
    )
    s1_short = fio_full_re.sub(r"\1 \2.\3.", s1)
    s2_short = fio_full_re.sub(r"\1 \2.\3.", s2)

    ratio_raw = difflib.SequenceMatcher(None, s1, s2).ratio()
    ratio_short = difflib.SequenceMatcher(None, s1_short, s2_short).ratio()

    return max(ratio_raw, ratio_short) >= threshold


def compare_sections(old_data, new_data, default_threshold=0.85):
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
    soup = BeautifulSoup(current_html, "html.parser")

    added_items = []
    for section_data in changes.values():
        added_items.extend(section_data["added"])

    style_tag = soup.new_tag("style")
    style_tag.string = """
    .af-diff-highlight {
        background-color: rgba(255, 0, 0, 0.3) !important;
        box-shadow: inset 0 0 0 2000px rgba(255, 0, 0, 0.25) !important;
        outline: 3px solid red !important;
        border-radius: 4px !important;
    }
    """
    if soup.head:
        soup.head.append(style_tag)

    for item in added_items:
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

        clean_item = re.sub(r"^\[.*?\]\s*", "", item)
        clean_item = re.sub(
            r"\s*\(\*приглашен.*?\)$", "", clean_item, flags=re.IGNORECASE
        )
        target_phrase = clean_item.split("—")[0].strip()

        if len(target_phrase) < 4:
            continue

        search_snippet = re.escape(target_phrase[:35])
        for tag in soup.find_all(string=re.compile(search_snippet)):
            parent = tag.find_parent(
                ["div", "tr", "li", "p", "span", "strong", "b"]
            )
            if parent:
                parent["class"] = parent.get("class", []) + [
                    "af-diff-highlight"
                ]

    # 1. Защита вкладок залов от красной подсветки изменений и синяя подсветка активной вкладки
    tab_style = soup.new_tag("style")
    tab_style.string = """
    .t395__tab, .t397__tab, [data-tab-rec-ids] {
        background-color: transparent !important;
        box-shadow: none !important;
        outline: none !important;
    }
    .t395__tab_active, .t397__tab_active, .af-tab-active-blue {
        border-bottom: 3px solid #1f5bff !important;
        color: #1f5bff !important;
        font-weight: 700 !important;
    }
    """
    if soup.head:
        soup.head.append(tab_style)

    # 2. Автономный JS-переключатель вкладок залов
    tab_script = soup.new_tag("script")
    tab_script.string = """
    document.addEventListener('DOMContentLoaded', function() {
        const hallNames = ['Большой зал', 'Малый зал', 'Лекторий'];
        const allElements = Array.from(document.querySelectorAll('a, div, li, button, span'));

        let tabs = Array.from(document.querySelectorAll('.t395__tab, .t397__tab, [data-tab-rec-ids]'));
        if (tabs.length === 0) {
            tabs = allElements.filter(el =>
                el.children.length === 0 && hallNames.includes(el.textContent.trim())
            );
        }

        if (tabs.length === 0) return;

        const tabPairs = tabs.map(tab => {
            const recIdsAttr = tab.getAttribute('data-tab-rec-ids') ||
                               (tab.closest('[data-tab-rec-ids]') && tab.closest('[data-tab-rec-ids]').getAttribute('data-tab-rec-ids')) || '';
            const recIds = recIdsAttr.split(',').map(s => s.trim()).filter(Boolean);
            const blocks = recIds.map(id => document.getElementById('rec' + id)).filter(Boolean);
            return { tab, blocks };
        });

        function activateTab(selectedPair) {
            tabPairs.forEach(pair => {
                const isSelected = pair === selectedPair;
                pair.tab.classList.remove('t395__tab_active', 't397__tab_active', 'af-tab-active-blue');
                if (isSelected) {
                    pair.tab.classList.add('t395__tab_active', 't397__tab_active', 'af-tab-active-blue');
                }
                pair.blocks.forEach(block => {
                    block.style.setProperty('display', isSelected ? 'block' : 'none', 'important');
                });
            });
        }

        tabPairs.forEach(pair => {
            pair.tab.style.cursor = 'pointer';
            pair.tab.addEventListener('click', function(e) {
                e.preventDefault();
                e.stopPropagation();
                activateTab(pair);
            }, true);
        });

        if (tabPairs.length > 0 && tabPairs.some(p => p.blocks.length > 0)) {
            activateTab(tabPairs[0]);
        }
    });
    """
    if soup.body:
        soup.body.append(tab_script)

    with open(FILE_MARKERS, "w", encoding="utf-8") as f:
        f.write(str(soup))


def save_report(changes):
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
    if os.path.exists(FILE_REPORT):
        os.remove(FILE_REPORT)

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

    has_changes, changes = compare_sections(old_data, new_data)

    if not has_changes:
        print("Изменений не обнаружено. Письмо не отправляется.")
        return

    print("Обнаружены изменения! Сохраняем файлы и отчет...")

    with open(FILE_NEW, "w", encoding="utf-8") as f:
        f.write(current_html)

    create_markers_html(current_html, changes)
    save_report(changes)


if __name__ == "__main__":
    main()

import os
import re
import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
import requests
from bs4 import BeautifulSoup

# Конфигурация путей и URL
TARGET_URL = "https://vipforum.ru/antifraudrussia"
BASE_DIR = "soft/AF_parcer"
FILE_INIT = os.path.join(BASE_DIR, "AntiFraud2026_0.html")
FILE_NEW = os.path.join(BASE_DIR, "AntiFraud2026_new.html")
FILE_MARKERS = os.path.join(BASE_DIR, "AntiFraud2026_markers.html")
MARKERS_PUBLIC_URL = "https://abbudda-pixel.github.io/Launcher_1/soft/AF_parcer/AntiFraud2026_markers.html"

# Настройки почты из переменных окружения (GitHub Secrets)
EMAIL_TO = "suryanus@yandex.ru"
EMAIL_FROM = os.environ.get("SMTP_USER")
EMAIL_PASS = os.environ.get("SMTP_PASS")
SMTP_SERVER = os.environ.get("SMTP_SERVER", "://gmail.com")
SMTP_PORT = int(os.environ.get("SMTP_PORT", 465))


def fetch_html(url):
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
    resp = requests.get(url, headers=headers, timeout=30)
    resp.raise_for_status()
    resp.encoding = "utf-8"
    return resp.text


def clean_text(text):
    return re.sub(r"\s+", " ", text).strip()


def extract_sections(html):
    """Извлекает элементы по границам разделов Спикеры, Программа и Партнёры."""
    soup = BeautifulSoup(html, "html.parser")
    data = {"Спикеры": [], "Программа": [], "Партнёры": []}

    # Убираем скрипты и стили для чистого разбора текста
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    # Получаем упорядоченный список всех непустых текстовых строк страницы
    lines = [clean_text(s) for s in soup.stripped_strings if clean_text(s)]

    # 1. СПИКЕРЫ (между заголовком "Спикеры форума 2026" и формой приглашения)
    in_speakers = False
    i = 0
    while i < len(lines):
        line = lines[i]
        if "Спикеры форума 2026" in line:
            in_speakers = True
            i += 1
            continue
        if in_speakers:
            if "Получите официальное приглашение" in line or "Программа форума 2026" in line:
                break
            # ФИО обычно состоит из 2-3 слов с заглавных букв (например, Мирошников Борис Николаевич)
            if re.match(r"^[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+(\s+[А-ЯЁ][а-яё]+)?$", line):
                role = ""
                if i + 1 < len(lines) and not re.match(r"^[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+", lines[i + 1]):
                    role = lines[i + 1]
                    i += 1
                entry = f"{line} — {role}" if role else line
                if entry not in data["Спикеры"]:
                    data["Спикеры"].append(entry)
        i += 1

    # 2. ПРОГРАММА (между "Программа форума 2026" и "Условия участия")
    in_program = False
    current_slot = []
    time_re = re.compile(r"^\d{2}:\d{2}\s*[-–—]\s*\d{2}:\d{2}$")

    for line in lines:
        if "Программа форума 2026" in line:
            in_program = True
            continue
        if in_program:
            if "Условия участия" in line:
                if current_slot:
                    data["Программа"].append(" | ".join(current_slot))
                break
            if line in ["*В программе возможны изменения", "Большой зал", "Малый зал", "Лекторий"]:
                continue
            if time_re.match(line):
                if current_slot:
                    slot_text = " | ".join(current_slot)
                    if slot_text not in data["Программа"]:
                        data["Программа"].append(slot_text)
                current_slot = [line]
            elif current_slot:
                current_slot.append(line)

    # 3. ПАРТНЁРЫ (собираем подписи и имена файлов логотипов после заголовка "Партнеры форума")
    soup_raw = BeautifulSoup(html, "html.parser")
    partner_zone = False
    for el in soup_raw.find_all(["div", "img", "p", "h2", "h3"]):
        txt = clean_text(el.get_text()) if el.name != "img" else ""
        if "Партнеры форума" in txt:
            partner_zone = True
        if partner_zone and "Контакты" in txt and len(txt) < 30:
            break
        if partner_zone:
            if el.name == "img":
                alt = clean_text(el.get("alt", ""))
                src = el.get("src", "").split("/")[-1]
                if src and "placeholder" not in src and "watch" not in src:
                    p_name = alt if alt else f"Логотип ({src})"
                    if p_name not in data["Партнёры"]:
                        data["Партнёры"].append(p_name)

    return data


def compare_sections(old_data, new_data):
    """Сравнивает два словаря разделов и возвращает добавленные/удаленные элементы."""
    changes = {}
    has_any_changes = False

    for section in ["Программа", "Партнёры", "Спикеры"]:
        old_set = set(old_data.get(section, []))
        new_set = set(new_data.get(section, []))

        added = [item for item in new_data.get(section, []) if item not in old_set]
        removed = [item for item in old_data.get(section, []) if item not in new_set]

        if added or removed:
            has_any_changes = True
        changes[section] = {"added": added, "removed": removed}

    return has_any_changes, changes


def create_markers_html(current_html, changes):
    """Создает HTML-файл с полупрозрачной красной заливкой для всех новых элементов."""
    soup = BeautifulSoup(current_html, "html.parser")

    added_items = []
    for section_data in changes.values():
        added_items.extend(section_data["added"])

    style_tag = soup.new_tag("style")
    style_tag.string = """
    .af-diff-highlight {
        background-color: rgba(255, 0, 0, 0.25) !important;
        outline: 2px solid rgba(255, 0, 0, 0.6) !important;
        border-radius: 4px;
    }
    """
    if soup.head:
        soup.head.append(style_tag)

    for item in added_items:
        if item.startswith("Логотип ("):
            filename = item.replace("Логотип (", "").rstrip(")")
            for img in soup.find_all("img", src=re.compile(re.escape(filename))):
                parent = img.find_parent(["div", "a", "li"]) or img
                parent["class"] = parent.get("class", []) + ["af-diff-highlight"]
            continue

        # Берем уникальную часть текста (ФИО спикера или название сессии из программы)
        parts = [p.strip() for p in re.split(r"—|\|", item) if len(p.strip()) > 4]
        target_phrase = parts[1] if (len(parts) > 1 and re.match(r"^\d{2}:\d{2}", parts[0])) else (parts[0] if parts else "")

        if target_phrase:
            for tag in soup.find_all(string=re.compile(re.escape(target_phrase[:45]))):
                parent = tag.find_parent(["div", "tr", "li", "p", "span"])
                if parent:
                    parent["class"] = parent.get("class", []) + ["af-diff-highlight"]

    with open(FILE_MARKERS, "w", encoding="utf-8") as f:
        f.write(str(soup))


def send_email(changes):
    """Отправляет отчет на почту."""
    lines = ["Обнаружены изменения на сайте АнтиФрод Россия:\n"]

    for section in ["Программа", "Партнёры", "Спикеры"]:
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

    lines.append(f"Файл с визуальной подсветкой изменений:\n{MARKERS_PUBLIC_URL}")
    body = "\n".join(lines)

    msg = MIMEMultipart()
    msg["From"] = EMAIL_FROM
    msg["To"] = EMAIL_TO
    msg["Subject"] = "Обновление АнтиФрод"
    msg.attach(MIMEText(body, "plain", "utf-8"))

    with smtplib.SMTP_SSL(SMTP_SERVER, SMTP_PORT) as server:
        server.login(EMAIL_FROM, EMAIL_PASS)
        server.send_message(msg)
    print("Письмо успешно отправлено.")


def main():
    base_file = FILE_NEW if os.path.exists(FILE_NEW) else FILE_INIT
    if not os.path.exists(base_file):
        raise FileNotFoundError(f"Не найден базовый файл для сравнения: {base_file}")

    with open(base_file, "r", encoding="utf-8") as f:
        old_html = f.read()

    current_html = fetch_html(TARGET_URL)

    old_data = extract_sections(old_html)
    new_data = extract_sections(current_html)

    print(f"Найдено элементов в базе: Спикеры={len(old_data['Спикеры'])}, Программа={len(old_data['Программа'])}, Партнёры={len(old_data['Партнёры'])}")
    print(f"Найдено элементов на сайте: Спикеры={len(new_data['Спикеры'])}, Программа={len(new_data['Программа'])}, Партнёры={len(new_data['Партнёры'])}")

    has_changes, changes = compare_sections(old_data, new_data)

    if not has_changes:
        print("Изменений не обнаружено. Письмо не отправляется.")
        return

    print("Обнаружены изменения! Обновляем файлы и отправляем уведомление...")

    with open(FILE_NEW, "w", encoding="utf-8") as f:
        f.write(current_html)

    create_markers_html(current_html, changes)
    send_email(changes)


if __name__ == "__main__":
    main()

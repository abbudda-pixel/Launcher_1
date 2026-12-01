import os
import re
import smtplib
import difflib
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
SMTP_SERVER = os.environ.get("SMTP_SERVER", "smtp.yandex.ru")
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
    """Извлекает структурированные списки элементов по трем разделам."""
    soup = BeautifulSoup(html, "html.parser")
    data = {"Спикеры": [], "Программа": [], "Партнёры": []}

    # 1. СПИКЕРЫ (карточки с ФИО и должностью)
    for card in soup.find_all(["div", "li"], class_=re.compile(r"t-card|t524|t544|t-item")):
        title = card.find(class_=re.compile(r"t-name|t-card__title"))
        descr = card.find(class_=re.compile(r"t-descr|t-card__descr"))
        if title:
            name = clean_text(title.get_text())
            role = clean_text(descr.get_text()) if descr else ""
            # Фильтруем, чтобы не захватить карточки партнеров или программы
            if len(name.split()) >= 2 and any(w in role.lower() for w in ["директор", "министр", "председатель", "начальник", "президент", "сенатор", "депутат", "руководитель"]):
                entry = f"{name} — {role}" if role else name
                if entry not in data["Спикеры"]:
                    data["Спикеры"].append(entry)

    # 2. ПРОГРАММА (блоки с таймингом HH:MM - HH:MM)
    time_pattern = re.compile(r"\b\d{2}:\d{2}\s*[-–—]\s*\d{2}:\d{2}\b")
    for block in soup.find_all(["div", "tr"]):
        text = clean_text(block.get_text(" | "))
        if time_pattern.match(text) and 20 < len(text) < 2500:
            # Берем только листовые контейнеры сессий, чтобы избежать дублирования родительских div
            if not block.find(string=time_pattern) or len(block.find_all(string=time_pattern)) == 1:
                if text not in data["Программа"]:
                    data["Программа"].append(text)

    # 3. ПАРТНЁРЫ (поиск по блокам, содержащим заголовки партнеров или alt/ссылки логотипов)
    for rec in soup.find_all("div", class_=re.compile(r"r\s+t-rec")):
        rec_text = rec.get_text(" ", strip=True)
        if "Партнеры форума" in rec_text or "Информационные партнеры" in rec_text:
            for img in rec.find_all("img"):
                alt = clean_text(img.get("alt", ""))
                src = img.get("src", "").split("/")[-1]
                # Используем alt, если он заполнен, иначе имя файла логотипа
                partner_id = alt if alt else f"Логотип ({src})"
                if partner_id and partner_id not in data["Партнёры"]:
                    data["Партнёры"].append(partner_id)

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

    # Собираем все добавленные фрагменты текста
    added_items = []
    for section_data in changes.values():
        added_items.extend(section_data["added"])

    # Внедряем CSS-стиль для подсветки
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

    # Подсвечиваем совпадения в DOM
    for item in added_items:
        # Берем ключевую часть строки (например, ФИО или название сессии до разделителя)
        key_phrase = item.split("—")[0].split("|")[0].strip()
        if len(key_phrase) < 5 or key_phrase.startswith("Логотип ("):
            # Если партнер без alt, ищем по имени файла картинки
            if key_phrase.startswith("Логотип ("):
                filename = key_phrase.replace("Логотип (", "").rstrip(")")
                for img in soup.find_all("img", src=re.compile(re.escape(filename))):
                    parent = img.find_parent(["div", "a", "li"]) or img
                    parent["class"] = parent.get("class", []) + ["af-diff-highlight"]
            continue

        for tag in soup.find_all(string=re.compile(re.escape(key_phrase[:40]))):
            parent = tag.find_parent(["div", "tr", "li", "p"])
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
    # Определяем базовый файл для сравнения
    base_file = FILE_NEW if os.path.exists(FILE_NEW) else FILE_INIT
    if not os.path.exists(base_file):
        raise FileNotFoundError(f"Не найден базовый файл для сравнения: {base_file}")

    with open(base_file, "r", encoding="utf-8") as f:
        old_html = f.read()

    current_html = fetch_html(TARGET_URL)

    old_data = extract_sections(old_html)
    new_data = extract_sections(current_html)

    has_changes, changes = compare_sections(old_data, new_data)

    if not has_changes:
        print("Изменений не обнаружено. Письмо не отправляется.")
        return

    print("Обнаружены изменения! Обновляем файлы и отправляем уведомление...")

    # Сохраняем актуальную версию как AntiFraud2026_new.html для следующих проверок
    with open(FILE_NEW, "w", encoding="utf-8") as f:
        f.write(current_html)

    # Генерируем файл с красной полупрозрачной заливкой
    create_markers_html(current_html, changes)

    # Отправляем отчет на почту
    send_email(changes)


if __name__ == "__main__":
    main()

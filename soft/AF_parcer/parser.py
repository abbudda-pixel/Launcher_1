import os
import re
import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright

TARGET_URL = "https://vipforum.ru"
BASE_DIR = "soft/AF_parcer"
FILE_INIT = os.path.join(BASE_DIR, "AntiFraud2026_0.html")
FILE_NEW = os.path.join(BASE_DIR, "AntiFraud2026_new.html")
FILE_MARKERS = os.path.join(BASE_DIR, "AntiFraud2026_markers.html")
MARKERS_PUBLIC_URL = "https://github.io"

EMAIL_TO = "suryanus@yandex.ru"
EMAIL_FROM = (os.environ.get("SMTP_USER") or "").strip()
EMAIL_PASS = (os.environ.get("SMTP_PASS") or "").replace(" ", "").strip()
SMTP_SERVER = "://gmail.com"
SMTP_PORT = 465

SECTIONS = ["Дата", "Место проведения", "Программа", "Партнёры", "Спикеры"]


def clean_text(text):
    return re.sub(r"\s+", " ", text).strip()


def fetch_html(url):
    """Загружает страницу через Chromium с полноценным User-Agent и прокруткой."""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 1440, "height": 900},
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        )
        page = context.new_page()
        page.goto(url, wait_until="networkidle", timeout=60000)
        page.wait_for_timeout(3000)
        for _ in range(15):
            page.mouse.wheel(0, 1500)
            page.wait_for_timeout(300)
        for tab_name in ["Большой зал", "Малый зал", "Лекторий"]:
            try:
                page.get_by_text(tab_name, exact=True).first.click(timeout=1500)
                page.wait_for_timeout(500)
            except Exception:
                pass
        html = page.content()
        browser.close()
    return html



def extract_sections(html):
    soup = BeautifulSoup(html, "html.parser")
    data = {sec: [] for sec in SECTIONS}

    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()

    lines = [clean_text(s) for s in soup.stripped_strings if clean_text(s)]

    # 1. ДАТА
    date_re = re.compile(r"^\d{1,2}\s+[а-яё]+\s+202\d$", re.IGNORECASE)
    for line in lines:
        if date_re.match(line):
            data["Дата"].append(line)
            break

    # 2. МЕСТО ПРОВЕДЕНИЯ
    in_place = False
    place_lines = []
    for line in lines:
        low = line.lower()
        if "место проведения" in low and len(low) < 30:
            in_place = True
            continue
        if in_place:
            if any(w in low for w in ["организаторы", "партнеры форума", "контакты"]):
                break
            place_lines.append(line)
    if place_lines:
        data["Место проведения"].append(" | ".join(place_lines[:4]))

    # 3. СПИКЕРЫ
    in_speakers = False
    fio_re = re.compile(r"^[А-ЯЁ][а-яё-]+\s+[А-ЯЁ][а-яё-]+(\s+[А-ЯЁ][а-яё-]+)?$")
    i = 0
    while i < len(lines):
        line = lines[i]
        low = line.lower()
        if "спикеры форума" in low:
            in_speakers = True
            i += 1
            continue
        if in_speakers:
            if "получите официальное приглашение" in low or "программа форума" in low:
                break
            if fio_re.match(line):
                role = ""
                if i + 1 < len(lines) and not fio_re.match(lines[i + 1]):
                    role = lines[i + 1]
                    i += 1
                entry = f"{line} — {role}" if role else line
                if entry not in data["Спикеры"]:
                    data["Спикеры"].append(entry)
        i += 1

    # 4. ПРОГРАММА
    in_program = False
    current_slot = []
    time_re = re.compile(r"^\d{2}:\d{2}\s*[-–—]\s*\d{2}:\d{2}$")

    for line in lines:
        low = line.lower()
        if "программа форума" in low:
            in_program = True
            continue
        if in_program:
            if "условия участия" in low:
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

    # 5. ПАРТНЁРЫ
    soup_raw = BeautifulSoup(html, "html.parser")
    partner_zone = False
    for el in soup_raw.find_all(["div", "img", "p", "h2", "h3", "strong"]):
        txt = clean_text(el.get_text()).lower() if el.name != "img" else ""
        if "партнеры форума" in txt:
            partner_zone = True
        if partner_zone and "контакты" in txt and len(txt) < 30:
            break
        if partner_zone and el.name == "img":
            alt = clean_text(el.get("alt", ""))
            src = el.get("src", "").split("/")[-1]
            if src and "placeholder" not in src and "watch" not in src and "empty" not in el.get("src", ""):
                p_name = alt if alt else f"Логотип ({src})"
                if p_name not in data["Партнёры"]:
                    data["Партнёры"].append(p_name)

    return data


def compare_sections(old_data, new_data):
    changes = {}
    has_any_changes = False

    for section in SECTIONS:
        old_set = set(old_data.get(section, []))
        new_set = set(new_data.get(section, []))

        added = [item for item in new_data.get(section, []) if item not in old_set]
        removed = [item for item in old_data.get(section, []) if item not in new_set]

        if added or removed:
            has_any_changes = True
        changes[section] = {"added": added, "removed": removed}

    return has_any_changes, changes


def create_markers_html(current_html, changes):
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

        parts = [p.strip() for p in re.split(r"—|\|", item) if len(p.strip()) > 4]
        if not parts:
            continue
        first_part = parts.pop(0)
        target_phrase = parts.pop(0) if (parts and re.match(r"^\d{2}:\d{2}", first_part)) else first_part

        for tag in soup.find_all(string=re.compile(re.escape(target_phrase[:45]))):
            parent = tag.find_parent(["div", "tr", "li", "p", "span"])
            if parent:
                parent["class"] = parent.get("class", []) + ["af-diff-highlight"]

    with open(FILE_MARKERS, "w", encoding="utf-8") as f:
        f.write(str(soup))


def send_email(changes):
    import socket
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

    lines.append(f"Файл с визуальной подсветкой изменений:\n{MARKERS_PUBLIC_URL}")
    body = "\n".join(lines)

    msg = MIMEMultipart()
    msg["From"] = EMAIL_FROM
    msg["To"] = EMAIL_TO
    msg["Subject"] = "Обновление АнтиФрод"
    msg.attach(MIMEText(body, "plain", "utf-8"))

    # Принудительно получаем IPv4-адрес ://gmail.com, чтобы избежать gaierror
    gmail_ip = socket.gethostbyname("://gmail.com")
    print(f"Подключаемся к Google SMTP ({gmail_ip}:587)...")

    with smtplib.SMTP("://gmail.com", 587, timeout=30) as server:
        server.ehlo()
        server.starttls()
        server.ehlo()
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

    print("База:", {k: len(v) for k, v in old_data.items()})
    print("Сайт:", {k: len(v) for k, v in new_data.items()})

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

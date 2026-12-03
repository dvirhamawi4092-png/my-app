#!/usr/bin/env python3
"""
מסדר תיקייה (למשל ~/Downloads) לתת-תיקיות לפי סוג קובץ, ובתוך כל סוג לפי שנה/חודש.

    ~/Downloads/
        מסמכים/2026/12/report.pdf
        תמונות/2025/07/photo.jpg
        ...

בטיחות:
  * ברירת המחדל היא "הרצה יבשה": מוצגת רשימה של מה יזוז לאן, ושום דבר לא זז
    עד שמאשרים (או מעבירים --yes).
  * שום קובץ לא נמחק ולא נדרס. אם כבר קיים קובץ באותו שם ביעד, נוסף מספר: "name (1).pdf".
  * כל העברה נרשמת בקובץ יומן בתיקייה, ואפשר לבטל עם --undo.

שימוש:
    python3 organize.py ~/Downloads            # הצגת תוכנית ובקשת אישור
    python3 organize.py ~/Downloads --dry-run  # רק הצגת התוכנית, בלי לשאול
    python3 organize.py ~/Downloads --yes      # בלי שאלה (לאוטומציה)
    python3 organize.py ~/Downloads --undo     # החזרת ההעברה האחרונה

דורש Python 3.8 ומעלה, ללא ספריות חיצוניות. עובד ב-Windows, macOS ו-Linux.
"""

import argparse
import csv
import os
import shutil
import sys
from datetime import datetime
from pathlib import Path

CATEGORIES = {
    "מסמכים": {
        ".pdf", ".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".tex",
        ".xls", ".xlsx", ".ods", ".csv", ".tsv",
        ".ppt", ".pptx", ".odp", ".key", ".pages", ".numbers",
        ".epub", ".mobi", ".json", ".xml", ".html", ".htm",
    },
    "תמונות": {
        ".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".tif", ".tiff",
        ".svg", ".heic", ".heif", ".ico", ".raw", ".cr2", ".nef", ".arw", ".psd",
    },
    "וידאו": {
        ".mp4", ".mkv", ".mov", ".avi", ".wmv", ".flv", ".webm", ".m4v",
        ".mpg", ".mpeg", ".3gp",
    },
    "קבצים דחוסים": {
        ".zip", ".rar", ".7z", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".zst",
    },
    "התקנות": {
        ".exe", ".msi", ".msix", ".appx", ".dmg", ".pkg", ".deb", ".rpm",
        ".apk", ".appimage", ".snap", ".flatpak", ".iso",
    },
}
OTHER = "אחר"
ALL_FOLDERS = list(CATEGORIES) + [OTHER]

# הורדות שעדיין בתהליך - לא נוגעים בהן
IN_PROGRESS = {".crdownload", ".part", ".partial", ".download", ".tmp", ".opdownload"}
# סיומות כפולות שצריך לזהות לפני הסיומת האחרונה
MULTI_SUFFIXES = (".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst")

LOG_NAME = ".organize-log.csv"


def category_of(path: Path) -> str:
    name = path.name.lower()
    if name.endswith(MULTI_SUFFIXES):
        return "קבצים דחוסים"
    ext = path.suffix.lower()
    for cat, exts in CATEGORIES.items():
        if ext in exts:
            return cat
    return OTHER


def file_date(path: Path) -> datetime:
    """תאריך הקובץ: זמן היצירה אם מערכת ההפעלה יודעת (Windows/macOS), אחרת זמן השינוי."""
    st = path.stat()
    ts = getattr(st, "st_birthtime", None)
    if ts is None:
        ts = st.st_ctime if os.name == "nt" else st.st_mtime
    return datetime.fromtimestamp(ts)


def free_name(dest: Path, taken: set) -> Path:
    """שם פנוי ביעד - לעולם לא דורסים קובץ קיים."""
    if not dest.exists() and dest not in taken:
        return dest
    stem, suffix = dest.stem, dest.suffix
    n = 1
    while True:
        cand = dest.with_name(f"{stem} ({n}){suffix}")
        if not cand.exists() and cand not in taken:
            return cand
        n += 1


def build_plan(root: Path):
    plan, skipped = [], []
    taken = set()
    me = Path(__file__).resolve()
    for p in sorted(root.iterdir(), key=lambda x: x.name.lower()):
        if p.is_dir() or p.is_symlink():
            continue  # תיקיות (כולל תיקיות שכבר סודרו) וקיצורי דרך נשארים במקום
        if p.name.startswith(".") or p.name.lower() in {"desktop.ini", "thumbs.db"}:
            continue  # קבצים נסתרים/מערכת
        if p.resolve() == me:
            continue
        if p.suffix.lower() in IN_PROGRESS:
            skipped.append((p, "הורדה שעדיין בתהליך"))
            continue
        d = file_date(p)
        dest = root / category_of(p) / f"{d.year:04d}" / f"{d.month:02d}" / p.name
        dest = free_name(dest, taken)
        taken.add(dest)
        plan.append((p, dest))
    return plan, skipped


def print_plan(root: Path, plan, skipped):
    print(f"\nתיקייה: {root}\n")
    if not plan:
        print("אין קבצים להזיז - התיקייה כבר מסודרת.")
    else:
        by_cat = {}
        for src, dest in plan:
            by_cat.setdefault(dest.relative_to(root).parts[0], []).append((src, dest))
        for cat in ALL_FOLDERS:
            items = by_cat.get(cat)
            if not items:
                continue
            print(f"== {cat} ({len(items)}) ==")
            for src, dest in items:
                rel = dest.relative_to(root)
                note = "   [שם שונה - קיים קובץ בשם זה]" if dest.name != src.name else ""
                print(f"  {src.name}  ->  {rel}{note}")
            print()
        print(f"סה\"כ {len(plan)} קבצים יועברו. שום קובץ לא יימחק.")
    for p, why in skipped:
        print(f"  דילוג: {p.name} ({why})")


def execute(root: Path, plan):
    log_path = root / LOG_NAME
    run_id = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    moved = 0
    with open(log_path, "a", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        for src, dest in plan:
            try:
                if dest.exists():  # הגנה נוספת למקרה שמשהו השתנה מאז התוכנית
                    dest = free_name(dest, set())
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(dest))
                w.writerow([run_id, str(src), str(dest)])
                f.flush()
                moved += 1
            except OSError as e:
                print(f"  שגיאה בהעברת {src.name}: {e} - הקובץ נשאר במקומו")
    print(f"\nהועברו {moved} מתוך {len(plan)} קבצים.")
    print(f"יומן: {log_path}   (לביטול: --undo)")


def undo(root: Path, assume_yes: bool):
    log_path = root / LOG_NAME
    if not log_path.exists():
        print("אין יומן העברות - אין מה לבטל.")
        return
    with open(log_path, newline="", encoding="utf-8") as f:
        rows = [r for r in csv.reader(f) if len(r) == 3]
    if not rows:
        print("היומן ריק.")
        return
    last = rows[-1][0]
    batch = [r for r in rows if r[0] == last]
    print(f"\nביטול ההרצה מ-{last}: {len(batch)} קבצים יחזרו למקומם:\n")
    for _, src, dest in batch:
        print(f"  {Path(dest).relative_to(root)}  ->  {Path(src).name}")
    if not assume_yes and not confirm():
        print("בוטל. שום דבר לא זז.")
        return
    restored = 0
    for _, src, dest in reversed(batch):
        s, d = Path(src), Path(dest)
        if not d.exists():
            print(f"  לא נמצא (אולי הוזז ידנית): {d}")
            continue
        target = free_name(s, set())
        shutil.move(str(d), str(target))
        restored += 1
        # מסירים רק תיקיות שנשארו ריקות לגמרי (לא קבצים)
        for parent in (d.parent, d.parent.parent, d.parent.parent.parent):
            try:
                if parent != root and parent.is_dir() and not any(parent.iterdir()):
                    parent.rmdir()
            except OSError:
                pass
    with open(log_path, "w", newline="", encoding="utf-8") as f:
        csv.writer(f).writerows(r for r in rows if r[0] != last)
    print(f"\nהוחזרו {restored} קבצים.")


def confirm() -> bool:
    try:
        ans = input("\nלבצע את ההעברה? הקלד y לאישור (כל דבר אחר = ביטול): ")
    except EOFError:
        return False
    return ans.strip().lower() in {"y", "yes", "כ", "כן"}


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # עברית תקינה גם בטרמינל של Windows
    ap = argparse.ArgumentParser(description="סידור תיקייה לפי סוג קובץ ושנה/חודש")
    ap.add_argument("folder", help="התיקייה לסידור, למשל ~/Downloads")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--dry-run", action="store_true", help="רק להציג מה יזוז, בלי לשאול ובלי להזיז")
    g.add_argument("--yes", "-y", action="store_true", help="להזיז בלי לבקש אישור")
    g.add_argument("--undo", action="store_true", help="להחזיר את ההרצה האחרונה")
    args = ap.parse_args()

    root = Path(args.folder).expanduser().resolve()
    if not root.is_dir():
        sys.exit(f"התיקייה לא קיימת: {root}")

    if args.undo:
        undo(root, assume_yes=False)
        return

    plan, skipped = build_plan(root)
    print_plan(root, plan, skipped)
    if not plan or args.dry_run:
        if args.dry_run and plan:
            print("\n(הרצה יבשה - שום דבר לא זז)")
        return
    if args.yes or confirm():
        execute(root, plan)
    else:
        print("בוטל. שום דבר לא זז.")


if __name__ == "__main__":
    main()

"""Draws the UML use-case diagram for the README, in English and Polish.

python docs/use-cases.py  ->  docs/images/use-cases.svg, docs/images/use-cases.pl.svg
Plain SVG with its own white card, so it reads the same on GitHub's light and dark themes.
"""
from math import hypot, sqrt
from pathlib import Path

W, H = 1400, 910
BOX = (250, 40, 1150, 880)  # system boundary
INK, BLUE, FILL, GREY = "#071f50", "#093fca", "#f2f7ff", "#52698b"
FONT = "Segoe UI, Helvetica Neue, Helvetica, Arial, sans-serif"
RX, RY = 122, 29

# id: (cx, cy)
CASES = {
    "connect": (470, 138), "limits": (470, 226), "send": (470, 314), "track": (470, 402),
    "why": (470, 496), "cancel": (470, 588), "model": (470, 678), "telegram": (470, 786),
    "history": (930, 138), "check": (930, 240), "shorten": (850, 348), "refund": (1010, 438),
    "evidence": (900, 538), "release": (930, 656), "status": (930, 786),
}
ACTORS = {"sender": (110, 446), "tg": (110, 816), "cg": (1300, 130), "agent": (1300, 410), "crank": (1300, 640), "recipient": (1300, 790)}
LINKS = [("sender", c) for c in ("connect", "limits", "send", "track", "cancel", "model", "telegram")] + [
    ("tg", "telegram"), ("cg", "history"), ("agent", "check"), ("agent", "shorten"), ("agent", "refund"),
    ("crank", "release"), ("recipient", "status")]
# (from, to, stereotype): dashed, open arrow at `to`
DEPS = [("send", "check", "include"), ("check", "history", "include"), ("why", "track", "extend"),
        ("shorten", "check", "extend"), ("refund", "check", "extend"),
        ("shorten", "evidence", "include"), ("refund", "evidence", "include")]

TEXT = {
    "en": {
        "title": "Airlock · Solana devnet",
        "sender": "Sender", "tg": "Telegram", "cg": "CoinGecko API", "agent": "AI agent", "crank": "Crank (timer)", "recipient": "Recipient",
        "connect": "Connect a wallet", "limits": "Set wait limits", "send": "Send SOL or a token", "track": "Track a transfer",
        "why": "See why: checks, evidence", "cancel": "Cancel before it arrives", "model": "Choose the AI model", "telegram": "Get alerts in Telegram",
        "history": "Read wallet history", "check": "Check the recipient", "shorten": "Shorten the wait", "refund": "Return to the sender",
        "evidence": "Write evidence hash", "release": "Release when time is up", "status": "See transfer status",
    },
    "pl": {
        "title": "Airlock · Solana devnet",
        "sender": "Nadawca", "tg": "Telegram", "cg": "CoinGecko API", "agent": "Agent AI", "crank": "Crank (zegar)", "recipient": "Odbiorca",
        "connect": "Podłącz portfel", "limits": "Ustaw limity czekania", "send": "Wyślij SOL lub token", "track": "Śledź przelew",
        "why": "Zobacz uzasadnienie", "cancel": "Cofnij przed dotarciem", "model": "Wybierz model AI", "telegram": "Powiadomienia w Telegramie",
        "history": "Czytaj historię portfela", "check": "Sprawdź odbiorcę", "shorten": "Skróć czekanie", "refund": "Zwróć nadawcy",
        "evidence": "Zapisz hash dowodu", "release": "Wypłać po czasie", "status": "Zobacz status przelewu",
    },
}


def edge(c, toward, rx=RX, ry=RY):
    """Point where the line from ellipse centre c toward `toward` leaves the ellipse."""
    dx, dy = toward[0] - c[0], toward[1] - c[1]
    t = 1 / sqrt((dx / rx) ** 2 + (dy / ry) ** 2)
    return c[0] + dx * t, c[1] + dy * t


def actor(x, y, label):
    return (f'<g stroke="{INK}" stroke-width="2.4" fill="none" stroke-linecap="round">'
            f'<circle cx="{x}" cy="{y - 48}" r="14" fill="#fff"/><path d="M{x} {y - 34}V{y + 6}M{x - 24} {y - 20}H{x + 24}'
            f'M{x} {y + 6}L{x - 18} {y + 38}M{x} {y + 6}L{x + 18} {y + 38}"/></g>'
            f'<text x="{x}" y="{y + 66}" text-anchor="middle" font-size="19" font-weight="600" fill="{INK}">{label}</text>')


def render(lang):
    t = TEXT[lang]
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}">',
           '<defs><marker id="open" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" orient="auto-start-reverse">'
           f'<path d="M1 1 11 6 1 11" fill="none" stroke="{GREY}" stroke-width="1.6"/></marker></defs>',
           f'<rect width="{W}" height="{H}" rx="22" fill="#fff"/>',
           f'<rect x="{BOX[0]}" y="{BOX[1]}" width="{BOX[2] - BOX[0]}" height="{BOX[3] - BOX[1]}" rx="14" fill="none" stroke="{INK}" stroke-width="2"/>',
           f'<text x="{BOX[0] + 22}" y="{BOX[1] + 32}" font-size="18" font-weight="700" fill="{INK}">{t["title"]}</text>']
    # associations: actor to use case
    for a, c in LINKS:
        ax, ay = ACTORS[a]
        side = 1 if CASES[c][0] > ax else -1
        start = (ax + side * 30, ay - 14)
        # end at the ellipse's near tip: a fan of lines then never cuts through the neighbouring cases
        ex, ey = CASES[c][0] - side * RX, CASES[c][1]
        out.append(f'<line x1="{start[0]}" y1="{start[1]}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{INK}" stroke-width="1.6"/>')
    # include / extend
    for a, b, kind in DEPS:
        sx, sy = edge(CASES[a], CASES[b])
        ex, ey = edge(CASES[b], CASES[a])
        out.append(f'<line x1="{sx:.1f}" y1="{sy:.1f}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{GREY}" stroke-width="1.6" stroke-dasharray="7 6" marker-end="url(#open)"/>')
        mx, my = (sx + ex) / 2, (sy + ey) / 2
        length = hypot(ex - sx, ey - sy)
        nx, ny = -(ey - sy) / length, (ex - sx) / length  # normal, to keep the label off the line
        if nx < 0: nx, ny = -nx, -ny
        out.append(f'<text x="{mx + nx * 14:.1f}" y="{my + ny * 14 + 5:.1f}" font-size="14" font-style="italic" fill="{GREY}">«{kind}»</text>')
    for c, (x, y) in CASES.items():
        out.append(f'<ellipse cx="{x}" cy="{y}" rx="{RX}" ry="{RY}" fill="{FILL}" stroke="{BLUE}" stroke-width="2"/>'
                   f'<text x="{x}" y="{y + 6}" text-anchor="middle" font-size="16.5" font-weight="600" fill="{INK}">{t[c]}</text>')
    for a, (x, y) in ACTORS.items():
        out.append(actor(x, y, t[a]))
    out.append("</svg>")
    return "\n".join(out)


here = Path(__file__).parent / "images"
(here / "use-cases.svg").write_text(render("en"), encoding="utf-8")
(here / "use-cases.pl.svg").write_text(render("pl"), encoding="utf-8")
print("wrote", here / "use-cases.svg", here / "use-cases.pl.svg")

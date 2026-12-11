"""Builds docs/manual/EAKOS-User-Manual.pdf, the step-by-step guide for employees.
Run from the repo root:  python docs/manual/build_manual.py   (needs: pip install reportlab)"""
import os
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Table, TableStyle,
                                PageBreak, KeepTogether, NextPageTemplate, Flowable)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "docs", "manual", "EAKOS-User-Manual.pdf")
LOGO = os.path.join(ROOT, "assets", "logo.png")
MARK = os.path.join(ROOT, "assets", "brand-mark.png")

# EAKOS colour palette
BLUE = colors.HexColor("#0B3D91"); ORANGE = colors.HexColor("#F57C00"); NAVY = colors.HexColor("#0A1F44")
LIGHTBLUE = colors.HexColor("#E6F0FF"); CHARCOAL = colors.HexColor("#1F2937"); GRAY = colors.HexColor("#6B7280")
LIGHTGRAY = colors.HexColor("#F3F4F6"); ORANGE_SOFT = colors.HexColor("#FFF1E0")
GREEN_SOFT = colors.HexColor("#E8F6EC"); GREEN = colors.HexColor("#15803D")

W, H = A4
M = 20 * mm
CW = W - 2 * M

body = ParagraphStyle("body", fontName="Helvetica", fontSize=10.5, leading=15, textColor=CHARCOAL, spaceAfter=6)
h1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=22, leading=27, textColor=NAVY, spaceAfter=4)
kicker = ParagraphStyle("kicker", fontName="Helvetica-Bold", fontSize=9, leading=12, textColor=colors.HexColor("#C2410C"), spaceAfter=2)
lead = ParagraphStyle("lead", parent=body, fontSize=11.5, leading=17, textColor=GRAY, spaceAfter=10)
h2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=13.5, leading=18, textColor=BLUE, spaceBefore=10, spaceAfter=6)
step = ParagraphStyle("step", parent=body, spaceAfter=0, leading=14.5)
num = ParagraphStyle("num", parent=step, alignment=1, fontName="Helvetica-Bold", fontSize=9.5, textColor=colors.white)
cell = ParagraphStyle("cell", parent=body, fontSize=9.5, leading=13, spaceAfter=0)
cellb = ParagraphStyle("cellb", parent=cell, fontName="Helvetica-Bold", textColor=NAVY)
qstyle = ParagraphStyle("q", parent=body, fontName="Helvetica-Bold", textColor=NAVY, spaceAfter=1)


def P(t, s=body):
    return Paragraph(t, s)


class Chapter(Flowable):
    """Invisible marker: records the page a chapter starts on, for the contents page."""
    registry = {}

    def __init__(self, key):
        super().__init__(); self.key = key

    def wrap(self, *a):
        return (0, 0)

    def draw(self):
        Chapter.registry[self.key] = self.canv.getPageNumber()


def chapter(n, title, intro):
    return [Chapter(title), P(f"PART {n}", kicker), P(title, h1), P(intro, lead)]


class Steps(Flowable):
    """Numbered steps with an orange circle behind each number."""

    def __init__(self, items):
        super().__init__()
        rows = [[P(str(i), num), P(t, step)] for i, t in enumerate(items, 1)]
        self.t = Table(rows, colWidths=[8 * mm, CW - 8 * mm])
        self.t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                    ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 3),
                                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4), ("LEFTPADDING", (1, 0), (1, -1), 9)]))

    def wrap(self, aw, ah):
        self.w, self.h = self.t.wrap(aw, ah)
        return self.w, self.h

    def draw(self):
        y = self.h
        for rh in self.t._rowHeights:
            self.canv.setFillColor(ORANGE)
            self.canv.circle(4 * mm, y - 3 - 4.3, 3.3 * mm, stroke=0, fill=1)
            y -= rh
        self.t.drawOn(self.canv, 0, 0)


def box(text, kind="tip"):
    colour, hexc, bg, label = {"tip": (BLUE, "#0B3D91", LIGHTBLUE, "TIP"),
                               "warn": (colors.HexColor("#C2410C"), "#C2410C", ORANGE_SOFT, "IMPORTANT"),
                               "ok": (GREEN, "#15803D", GREEN_SOFT, "GOOD TO KNOW")}[kind]
    t = Table([[P(f'<font color="{hexc}"><b>{label}</b></font>&nbsp;&nbsp;{text}', cell)]], colWidths=[CW])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), bg), ("LINEBEFORE", (0, 0), (0, -1), 3, colour),
                           ("LEFTPADDING", (0, 0), (-1, -1), 10), ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                           ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7)]))
    return t


def steps(title, items, note=None, kind="tip"):
    out = [P(title, h2), Steps(items)]
    if note:
        out += [Spacer(1, 4), box(note, kind)]
    return [KeepTogether(out)]


def table(header, rows, first):
    data = [[P(f'<font color="#FFFFFF"><b>{h}</b></font>', cell) for h in header]]
    data += [[P(c, cellb if j == 0 else cell) for j, c in enumerate(r)] for r in rows]
    t = Table(data, colWidths=[first, CW - first], repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), NAVY), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHTGRAY]),
                           ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 7), ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                           ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                           ("LINEBELOW", (0, -1), (-1, -1), .6, BLUE)]))
    return t


TITLES = ["Welcome to EAKOS", "Getting started", "Finding your way", "Your everyday work", "Leave, money and requests",
          "Company and people", "For department heads", "For Sales and Finance", "Good habits and help"]


class TOC(Flowable):
    """Contents list. Page numbers come from the first of two build passes."""

    def wrap(self, aw, ah):
        self.aw = aw
        return aw, len(TITLES) * 11 * mm

    def draw(self):
        c = self.canv
        for i, t in enumerate(TITLES):
            y = (len(TITLES) - 1 - i) * 11 * mm + 3 * mm
            c.setFillColor(ORANGE); c.circle(4 * mm, y + 1.3 * mm, 3.6 * mm, stroke=0, fill=1)
            c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 10); c.drawCentredString(4 * mm, y, str(i + 1))
            c.setFillColor(NAVY); c.setFont("Helvetica-Bold", 12); c.drawString(12 * mm, y, t)
            c.setFillColor(BLUE); c.drawRightString(self.aw, y, str(Chapter.registry.get(t, "")))
            c.setStrokeColor(colors.HexColor("#E5E7EB")); c.setLineWidth(.6); c.line(12 * mm, y - 3.5 * mm, self.aw, y - 3.5 * mm)


# ---------------------------------------------------------------- page decoration
def cover(c, d):
    c.saveState()
    c.setFillColor(NAVY); c.rect(0, 0, W, H, stroke=0, fill=1)
    c.setFillColor(BLUE); c.setFillAlpha(.55); c.circle(W + 20 * mm, H - 10 * mm, 120 * mm, stroke=0, fill=1)
    c.setFillColor(ORANGE); c.setFillAlpha(.35); c.circle(W + 10 * mm, -30 * mm, 90 * mm, stroke=0, fill=1)
    c.setFillAlpha(1)
    pw = 92 * mm; ph = (pw - 12 * mm) * 290 / 796 + 12 * mm
    c.setFillColor(colors.white); c.roundRect(M, H - 30 * mm - ph, pw, ph, 4 * mm, stroke=0, fill=1)
    c.drawImage(LOGO, M + 6 * mm, H - 30 * mm - ph + 6 * mm, width=pw - 12 * mm, height=ph - 12 * mm, mask="auto")
    c.setFillColor(ORANGE); c.setFont("Helvetica-Bold", 11); c.drawString(M, 160 * mm, "EAKOS  |  EMPLOYEE GUIDE")
    c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 42); c.drawString(M, 140 * mm, "User Manual")
    c.setFont("Helvetica", 16); c.setFillColor(colors.HexColor("#CBD5E1"))
    c.drawString(M, 127 * mm, "Step-by-step help for everything you do")
    c.drawString(M, 119 * mm, "in the EAK PUSTAK Workspace.")
    c.setFillColor(ORANGE); c.rect(M, 109 * mm, 28 * mm, 1.6 * mm, stroke=0, fill=1)
    c.setFont("Helvetica", 11)
    for i, line in enumerate(["Signing in and staying secure", "Tasks, time, calendar and meetings",
                              "Leave, expenses, purchases and requests", "Company news, polls, reviews and equipment",
                              "Extra steps for department heads, Sales and Finance"]):
        y = 94 * mm - i * 8 * mm
        c.setFillColor(ORANGE); c.circle(M + 1.5 * mm, y + 1.2 * mm, 1.1 * mm, stroke=0, fill=1)
        c.setFillColor(colors.HexColor("#E2E8F0")); c.drawString(M + 6 * mm, y, line)
    c.setFont("Helvetica", 9); c.setFillColor(colors.HexColor("#94A3B8"))
    c.drawString(M, 16 * mm, "EAK PUSTAK  |  Read Anywhere, Anytime")
    c.drawRightString(W - M, 16 * mm, "Version 1.0  |  December 2026")
    c.restoreState()


def page(c, d):
    c.saveState()
    c.setFillColor(NAVY); c.rect(0, H - 14 * mm, W, 14 * mm, stroke=0, fill=1)
    c.setFillColor(ORANGE); c.rect(0, H - 14.8 * mm, W, .8 * mm, stroke=0, fill=1)
    c.drawImage(MARK, M, H - 11.5 * mm, width=9 * mm, height=9 * mm, mask="auto")
    c.setFillColor(colors.white); c.setFont("Helvetica-Bold", 10); c.drawString(M + 12 * mm, H - 8.2 * mm, "EAKOS User Manual")
    c.setFont("Helvetica", 9); c.setFillColor(colors.HexColor("#CBD5E1")); c.drawRightString(W - M, H - 8.2 * mm, "EAK PUSTAK Workspace")
    c.setStrokeColor(colors.HexColor("#E5E7EB")); c.setLineWidth(.6); c.line(M, 13 * mm, W - M, 13 * mm)
    c.setFont("Helvetica", 8.5); c.setFillColor(GRAY); c.drawString(M, 8.5 * mm, "For EAK PUSTAK employees  |  Internal use")
    c.setFillColor(BLUE); c.setFont("Helvetica-Bold", 9); c.drawRightString(W - M, 8.5 * mm, str(c.getPageNumber()))
    c.restoreState()


# ---------------------------------------------------------------- content
def story():
    s = [NextPageTemplate("body"), PageBreak()]

    s += [P("CONTENTS", kicker), P("What is in this guide", h1), Spacer(1, 8), TOC(), Spacer(1, 12),
          box("New here? Read Parts 1 to 3 first. They cover signing in and finding your way, which is all you need on day one. "
              "Come back to the other parts when you need them.", "ok"), PageBreak()]

    # 1 ------------------------------------------------------------
    s += chapter(1, TITLES[0], "EAKOS is our company workspace: one place for your tasks, leave, expenses, requests, meetings "
                 "and company news, so nothing gets lost in chats or email.")
    s += [P("What you can do in EAKOS", h2),
          table(["Area", "What it is for"], [
              ["My work", "Your home page: what needs your attention today."],
              ["Tasks", "Work given to you and work you give to others, each with one owner and a due date."],
              ["Leave and Holidays", "Request leave, see your balance and the company holiday calendar."],
              ["Expenses and Purchases", "Claim money you spent for the company, or ask for something to be bought."],
              ["Service requests and Handovers", "Ask another department for help, or pass work to another team."],
              ["Calendar, Meetings, Timesheet", "Your schedule, meetings with Google Meet links, and the time you spend."],
              ["Company", "Announcements, policies, polls, the directory and Company Pulse."],
          ], 52 * mm),
          P("Who sees what", h2),
          P("EAKOS shows you only the work you are involved in. Your menu depends on your department and role, so a "
            "colleague's menu may look different from yours. If a page from this guide is missing from your menu, your job "
            "does not need it. Ask your department head if you think you should have it."),
          box("Every action is recorded with who did it and when. That keeps work clear and fair for everyone."),
          PageBreak()]

    # 2 ------------------------------------------------------------
    s += chapter(2, TITLES[1], "Your administrator creates your account. You receive your work email address and a "
                 "temporary password.")
    s += steps("Sign in for the first time", [
        "Open the EAKOS web address your administrator gave you, in Chrome, Edge, Safari or Firefox.",
        "Type your work <b>Email</b> and the temporary <b>Password</b>, then click <b>Sign in</b>.",
        "EAKOS asks you to choose your own password. Type it twice and save. Use at least 12 characters, and do not "
        "reuse a password from another website.",
        "You land on <b>My work</b>, your home page. You are ready to go.",
    ], "Never share your password with anyone, including your manager or IT. Nobody at EAK PUSTAK will ever ask you for it.", "warn")
    s += steps("Sign in with Google (optional)", [
        "Sign in with your password once, then open <b>Account settings</b> (click your name at the top).",
        "Under <b>Sign in with Google</b>, click <b>Link Google account</b> and choose your work Google account.",
        "From now on you can click <b>Continue with Google</b> on the sign-in page instead of typing a password.",
    ])
    s += steps("If you forget your password", [
        "On the sign-in page, click <b>Forgot password?</b>",
        "Type your work email and send. Check your inbox for the reset link, and look in Spam too.",
        "Open the link, choose a new password and sign in. The link works only once and expires after a short time.",
    ])
    s += steps("Turn on two-step sign-in (recommended)", [
        "Install an authenticator app on your phone: Google Authenticator, Microsoft Authenticator, Authy or 1Password.",
        "In EAKOS open <b>Account settings</b> and click <b>Set up two-step sign-in</b>.",
        "Scan the QR code with the authenticator app.",
        "Type the <b>6-digit code</b> the app shows, then click <b>Turn on</b>.",
        "EAKOS shows your <b>recovery codes</b>. Write them down or keep them somewhere safe, then click <b>I've saved them</b>.",
        "From now on, after your password EAKOS asks for the 6-digit code from your phone.",
    ], "Lost your phone? Sign in with one of your recovery codes instead of the 6-digit code (each works once), then set "
       "up two-step sign-in again on your new phone.")
    s += steps("Update your profile and email notifications", [
        "Open <b>Account settings</b>.",
        "Change your <b>Full name</b> if needed and click <b>Save name</b>. Your email and departments are set by the administrator.",
        "Under <b>Email notifications</b>, choose whether EAKOS emails you when something is sent to you, then click <b>Save preference</b>.",
        "To change your password, fill in <b>Current password</b>, <b>New password</b> and <b>Confirm new password</b>, "
        "then click <b>Change password</b>.",
    ])
    s += [PageBreak()]

    # 3 ------------------------------------------------------------
    s += chapter(3, TITLES[2], "Every page has the same layout: the menu on the left, the top bar across the top, and "
                 "your work in the middle.")
    s += [table(["Part of the screen", "What it does"], [
        ["Left menu", "Every page you can use, grouped into Deals, Delivery, Money, People, Company and Admin. A number "
                      "next to an item shows how many things are waiting for you."],
        ["My work", "Your home page. It lists what is due, what is waiting for you and what needs your decision."],
        ["Search", "Finds people, projects, deals, documents, invoices and more. You only see results you are allowed to open."],
        ["Quick actions", "Press <b>Ctrl + K</b> (<b>Cmd + K</b> on a Mac) anywhere, type a few letters such as \"leave\" "
                          "or \"task\", and press Enter to jump straight there."],
        ["Bell icon", "Your notifications: new tasks, decisions, mentions and handovers. Click one to open it."],
        ["Light / dark switch", "Switches the colours between light and dark. By default EAKOS follows your computer's setting."],
        ["Your name", "Opens Account settings and Sign out."],
    ], 42 * mm), Spacer(1, 4)]
    s += steps("Start your day in EAKOS", [
        "Open <b>My work</b>. Deal with anything overdue or due today first.",
        "Click the <b>bell</b> and read your new notifications.",
        "If there is a number next to <b>Approvals</b> or <b>Handovers</b> in the menu, something is waiting for you there.",
        "Update your tasks as you work, so your team always sees the real status.",
    ], "On a phone, EAKOS works in the web browser. Open the menu with the button at the top left.")
    s += [PageBreak()]

    # 4 ------------------------------------------------------------
    s += chapter(4, TITLES[3], "Tasks, time, calendar and meetings: the pages you will use most.")
    s += steps("Create a task", [
        "Go to <b>Tasks</b> and click <b>New task</b> (or press Ctrl + K and type \"New task\").",
        "Write a short <b>Title</b> that says what needs to happen.",
        "Add a <b>Description</b> with context, links, or what \"done\" looks like.",
        "Choose who it is for, the <b>Priority</b> and the <b>Due date</b>.",
        "Click <b>Create task</b>. The owner gets a notification.",
    ], "Every task has exactly one owner. If many people are involved, make one of them the owner and mention the others in comments.")
    s += steps("Work on a task", [
        "Open <b>Tasks</b>. Switch between work assigned to you and work you gave to others.",
        "Click a task to open it.",
        "Change its <b>status</b> as you go, for example to In progress, Blocked or Done.",
        "Write a comment to give an update. Type <b>@</b> and a colleague's name to mention them; they get a notification.",
        "Click <b>Attach file</b> to add a document or image.",
    ], "Set a task to <b>Blocked</b> when you are waiting on someone, and say why in a comment. Your head sees blocked work on their home page.")
    s += steps("Set up a task that repeats", [
        "In <b>Tasks</b>, open <b>Recurring</b> and click <b>New recurring task</b>.",
        "Write the task, choose how often it <b>Repeats</b> (for example weekly or monthly), the <b>Owner</b> and the <b>Next due</b> date.",
        "Click <b>Save</b>. EAKOS creates each new copy when it is due. Use it for weekly reports, monthly filings and similar work.",
    ])
    s += steps("Log your time (Timesheet)", [
        "Open <b>Timesheet</b>.",
        "Choose the date and enter how long you worked.",
        "Optionally link the time to a task or project, and add a short note.",
        "Click <b>Log time</b>. <b>This week</b> shows your total so far.",
    ])
    s += steps("Use the calendar", [
        "Open <b>Calendar</b> to see your tasks, meetings, leave and company holidays for the month.",
        "The colour on the left of each item tells you what it is: <font color='#0B3D91'><b>blue</b></font> for meetings, "
        "<font color='#C2410C'><b>orange</b></font> for tasks, <font color='#B45309'><b>amber</b></font> for your leave, "
        "<font color='#15803D'><b>green</b></font> for holidays and <font color='#6B7280'><b>grey</b></font> for team leave.",
        "Click any item to open it.",
    ])
    s += steps("Schedule a meeting", [
        "Go to <b>Meetings</b> and create a new meeting (or Ctrl + K, \"Schedule a meeting\").",
        "Add the title, date, time and the people to invite.",
        "Click <b>Schedule and send invitations</b>. Google Calendar sends the invitations with a Google Meet link.",
        "After the meeting, open it and click <b>Record outcome</b> to note what was decided. The organiser is reminded until this is done.",
    ], "To move a meeting, open it and change the time. Everyone is asked to confirm the new time, and Google emails the update.")
    s += [PageBreak()]

    # 5 ------------------------------------------------------------
    s += chapter(5, TITLES[4], "Anything that needs someone else's decision goes through EAKOS, so you can always see where it is.")
    s += steps("Request leave", [
        "Go to <b>Leave</b> and start a new request (or Ctrl + K, \"Request leave\").",
        "Choose the <b>Leave type</b>. Your remaining balance for each type is shown.",
        "Pick the <b>First day</b> and the <b>Last day</b>, and write a short <b>Reason</b>.",
        "Click <b>Send request</b>. Your department head is notified and decides. (Heads' leave is decided by Management.)",
        "You get a notification when it is approved or declined. The <b>Leave</b> page always shows the status.",
    ], "Company holidays that fall inside your leave are not counted against your balance. See <b>Holidays</b> for the list.", "ok")
    s += steps("Claim an expense", [
        "Go to <b>Expenses</b> and start a new claim (or Ctrl + K, \"Submit an expense\").",
        "Enter the <b>Amount</b>, <b>Currency</b>, <b>Category</b> and <b>Date of expense</b>.",
        "Explain <b>What was it for?</b>, add the <b>Receipt reference</b>, and attach a photo or PDF of the receipt.",
        "Click <b>Submit expense</b>. Your department head approves it, then Finance records the payment.",
        "Made a mistake before it was decided? Open it and click <b>Cancel expense</b>, then submit a new one.",
    ], "Keep the original receipt until Finance has paid you.", "warn")
    s += steps("Ask for something to be bought", [
        "Go to <b>Purchases</b> and start a request (or Ctrl + K, \"Request a purchase\").",
        "Fill in <b>What do you want to buy?</b>, <b>Category</b>, <b>Quantity</b>, <b>Estimated total</b> and <b>Currency</b>.",
        "Set <b>Needed by</b> and explain <b>Why is it needed?</b>",
        "Click <b>Submit request</b>. Your head approves it, then Operations places the order.",
    ])
    s += steps("Ask another department for help (Service request)", [
        "Go to <b>Service requests</b> and start a new one, for example for IT support or an office need.",
        "Choose the <b>Category</b> and <b>Priority</b>, write a <b>Title</b> and describe <b>What do you need?</b>",
        "Click <b>Submit request</b>. Follow its progress and reply on the same page.",
    ])
    s += steps("Hand work over to another team (Handover)", [
        "Go to <b>Handovers</b> and start a new handover.",
        "Describe the work and attach anything the other team needs.",
        "Choose the person who will receive it and click <b>Send handover</b>.",
        "Only that person can <b>accept</b> it, <b>ask for clarification</b> or <b>reject</b> it with a reason. You are notified either way.",
    ])
    s += [PageBreak()]

    # 6 ------------------------------------------------------------
    s += chapter(6, TITLES[5], "Stay up to date and find your colleagues.")
    s += [table(["Page", "How to use it"], [
        ["Company hub", "Announcements, policies and shared resources, for everyone or for your department. Check it regularly."],
        ["Company Pulse", "What is happening across the company: new clients, projects, meetings and milestones."],
        ["Polls", "Quick questions for everyone. You get one vote and it cannot be changed, so think before you vote."],
        ["Directory", "Everyone in the company with their department and role. Use it to find who to ask."],
        ["Holidays", "The company holiday calendar."],
        ["Performance reviews", "Write your self review when a cycle opens, then read your reviewer's view once it is shared."],
        ["My equipment", "The laptop, phone or other company equipment assigned to you. Tell Operations if anything is wrong."],
        ["Documents and My salary", "Your own HR documents and payslips, if any have been added. Only you and HR can see them."],
        ["Applications", "Links to the other tools the company uses. Each opens in a new tab and asks for its own sign-in."],
    ], 44 * mm), Spacer(1, 4)]
    s += steps("Write your self review", [
        "When a review cycle starts you get a notification. Open <b>Performance reviews</b>.",
        "Under <b>Your reviews</b>, open the current review.",
        "Answer each question honestly, with examples, and submit.",
        "Your reviewer adds their view. You can read it on the same page once it is shared with you.",
    ])
    s += steps("Vote in a poll", [
        "Open <b>Polls</b> and click the open poll.",
        "Choose your answer and vote. You see the results when the poll allows it.",
    ])
    s += [PageBreak()]

    # 7 ------------------------------------------------------------
    s += chapter(7, TITLES[6], "If you head a department, you decide on your team's requests and keep an eye on their work.")
    s += steps("Decide on requests (Approvals)", [
        "Open <b>Approvals</b>, or click an item waiting for you on <b>My work</b>.",
        "Open the request: leave, leave extension, expense or purchase.",
        "Check the details and any attachments.",
        "Click <b>Approve</b>, or decline it with a clear reason. The person is notified at once.",
    ], "Decide quickly: the person cannot plan until you do. Requests that wait too long are shown as stalled.")
    s += steps("Watch your team's work", [
        "Open <b>My department</b> to see your team's tasks, blocked work and anything overdue.",
        "Open <b>Timesheet</b>: <b>Your team this week</b> shows the hours your team logged.",
        "Open <b>Calendar</b> to see who on your team is on leave.",
    ])
    s += steps("Run a review cycle", [
        "Open <b>Performance reviews</b> and click <b>Create cycle</b>.",
        "Name the cycle, set its dates and choose who is reviewed and by whom.",
        "When self reviews are in, write your view under <b>Reviews you write</b> and share it.",
    ])
    s += [PageBreak()]

    # 8 ------------------------------------------------------------
    s += chapter(8, TITLES[7], "Leads, quotations and invoices. You only see these pages if your role needs them.")
    s += steps("Add and follow up a lead", [
        "Open <b>Leads</b> and create a new lead (or Ctrl + K, \"New lead\").",
        "Enter the client and contact details, the stage and the <b>next follow-up</b> date.",
        "After each call or meeting, update the stage and set the next follow-up so no lead goes cold.",
        "Enquiries from the public website form arrive here automatically and are shared out in turn.",
    ])
    s += steps("Send a quotation and turn it into an invoice", [
        "Open <b>Sales quotations</b> and create a quotation for the client.",
        "Add the items, quantities and prices. GST is added automatically when it is switched on for the company.",
        "Click <b>Download PDF</b> and send it to the client.",
        "When the client accepts, open the quotation and click <b>Convert to invoice</b>. This creates a draft invoice.",
    ])
    s += steps("Raise a sales invoice and track payment", [
        "Open <b>Sales invoices</b> and create a new invoice, or open one converted from a quotation. It is saved as a "
        "draft; nothing is sent to the client.",
        "Check the details, issue it, click <b>Download PDF</b> and send it. Then click <b>Mark as sent</b>.",
        "When the client pays, click <b>Record payment</b>.",
        "Unpaid invoices get <b>Payment reminders</b> by email. The client needs an email address in EAKOS for this.",
    ], "Amounts in different currencies are never added together. Totals are shown per currency.", "ok")
    s += steps("Download a report", [
        "Open <b>Reports</b>, or a list such as Tasks, Leads or Invoices.",
        "Filter the list to what you need.",
        "Click <b>Download as CSV</b> and open the file in Excel or Google Sheets.",
    ])
    s += [PageBreak()]

    # 9 ------------------------------------------------------------
    s += chapter(9, TITLES[8], "A few simple rules keep EAKOS useful and safe for everyone.")
    s += [box("<b>Never</b> put passwords, API keys, card numbers or customers' personal data in tasks, comments, "
              "incidents or attachments.", "warn"), Spacer(1, 8),
          table(["Do this", "Why"], [
              ["Keep task status up to date", "Your team and your head see the real picture without having to ask."],
              ["Give a reason when you decline or block", "The other person knows exactly what to fix."],
              ["Use @mentions instead of side chats", "The conversation stays with the work, for whoever picks it up later."],
              ["Attach receipts and files to the request", "Approvers can decide without chasing you."],
              ["Sign out on shared computers", "Your account stays yours."],
          ], 64 * mm),
          P("Common questions", h2)]
    for q, a in [
        ("I can't see a page my colleague has.", "Menus depend on your department and role. Ask your department head if you need access."),
        ("The password reset email didn't arrive.", "Check Spam, wait a few minutes and try again. If it still doesn't come, ask the administrator."),
        ("My authenticator code is rejected.", "Make sure your phone sets its time automatically. If you have lost the phone, use a recovery code."),
        ("My leave balance looks wrong.", "Balances are set by the administrator. Tell your department head or HR."),
        ("I made a mistake in a request.", "If nobody has decided yet, open it and cancel it, then send a new one. Otherwise ask the approver to decline it."),
        ("A page says \"Something went wrong\".", "Click <b>Try again</b>; nothing was changed. If it keeps happening, raise a service request to Technology."),
    ]:
        s.append(KeepTogether([P(q, qstyle), P(a)]))
    s += [Spacer(1, 6), box("Still stuck? Raise a <b>Service request</b> to Technology, or ask your department head.")]
    return s


def build():
    for _ in range(2):  # pass 1 records chapter pages, pass 2 prints them on the contents page
        doc = BaseDocTemplate(OUT, pagesize=A4, leftMargin=M, rightMargin=M, topMargin=24 * mm, bottomMargin=20 * mm,
                              title="EAKOS User Manual", author="EAK PUSTAK", subject="Employee guide to the EAK PUSTAK Workspace")
        frame = Frame(M, 18 * mm, CW, H - 42 * mm, id="f")
        doc.addPageTemplates([PageTemplate("cover", [frame], onPage=cover), PageTemplate("body", [frame], onPage=page)])
        doc.build(story())
    print("wrote", OUT)


if __name__ == "__main__":
    build()

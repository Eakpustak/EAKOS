# Salary maintenance and payslips (slice 7.1)

Administrative **record-keeping** for salary: who earns what, how it changed, and what each person's monthly payslip says. It is **not statutory payroll**. There is no PF, ESI, professional tax or income tax, no bank file, and no money movement. "Paid" records that someone paid it.

PRD listed payroll as out of scope. This slice is a deliberate, narrow addition; the rest of payroll (statutory deductions, filings, payment files) is still out of scope.

## What it does

1. **Salary record per person** (`/salary/people/<id>`): basic pay, allowance lines, deduction lines, currency, effective date and a reason. Append-only: a change is a new revision, never an edit, and a person with salary history cannot be deleted.
2. **Salary structure**: up to 8 allowance lines and 8 deduction lines per revision, typed by hand. Net before leave must not be negative.
3. **Tie to leave**: approved leave of type *Unpaid* reduces pay. Loss of pay = gross x unpaid days / days in the month, rounded half up. Overlapping requests count each day once; only days inside the month count.
4. **Monthly payslips** (`/salary/payroll/<yyyy-mm>`, `/salary/payslips/<id>`): HR makes drafts for everyone with a salary in force, publishes them (the employee is notified, with no amounts in the notification), then marks each paid with a payment reference. A published payslip can be voided with a reason (not once paid); voiding frees the month for a corrected payslip.

## Who can do what (UNCONFIRMED by stakeholders)

| | Can |
|---|---|
| Head of Human Resources | Everything above, for everyone **except themselves**. Opening someone else's record or payslip is written to the audit log (no amounts). |
| Another HR head | May handle the first HR head's record: nobody handles their own. |
| Each employee | Read their **own** salary record and their **own published or paid** payslips. Never drafts or voided ones. |
| Administrator role, Management heads, department heads, Finance head, plain HR members | Nothing (RULES 2.7). |

Catalogue keys: `hr.salary.manage` (role level) and `work.payslips.read` (record level).

## Rules worth knowing

- A payslip uses the revision **in force on the 1st** of its month. A mid-month change applies from the next month. A mid-month joiner has no payslip until HR sets an effective date on or before the 1st. **No proration.**
- A payslip is a **snapshot**: later revisions never rewrite it.
- Payslips can be made for the current month and earlier months only.
- One live payslip per person and month (partial unique index; voided ones do not count).
- Amounts are integer minor units. Audit rows hold ids, months and counts, never amounts.
- The database also enforces: positive amounts, listed currencies, `gross = basic + allowances`, `net = gross - loss of pay - deductions`, and the who/when fields for published, paid and voided states.

## Not built

Proration for joiners and leavers; statutory deductions; bank/payment files; PDF payslips (the page has a Print button); arrears; bonuses or one-off lines on a single month; employee-facing year summaries; approvals (one person publishes); reports.

## Before it goes live

Run `prisma migrate deploy` (`20261225000000_salary`), `prisma validate`, `npm run build`. Confirm the open decisions above with the HR head and the directors, especially who may see salaries and the first-of-month rule.

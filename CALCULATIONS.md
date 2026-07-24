# ProTrack — Calculation Specification (confirmed)

This document records the agreed calculation rules. Any change to
`backend/config/calcEngine.js` or `backend/config/sarEngine.js` must be
checked against this spec and against the automated verification suite
(`node backend/scripts/testEngines.js`), which encodes worked examples
for every rule below. All times are industrial minutes (decimals allowed,
e.g. 1.89 min).

## Unplanned production

Production the operator records with "+ Unplanned Product" is unplanned —
always, even when the same part number also appears in that day's plan.
It never counts toward a plan row's adherence; it becomes its own "UP"
row with Qty Adherence = N and Seq Adherence = N, and that row counts in
the SAR denominator, so unplanned output reduces adherence.

This matters when a planned part is produced outside its sequence: the
plan row is then judged only on the quantity actually recorded against
its sequence, so a plan of 20 with 10 in-sequence plus 10 unplanned reads
10 against plan (Qty Adh = N) plus a UP row of 10 — not a satisfied plan
row of 20.

Plan-vs-Actual reports the same split in its reconciliation line:
matched to plan + out-of-sequence + unplanned = total OK produced.

## Required Manpower

Required MP = Σ(CT × OK qty) ÷ (Standard shift minutes × Number of days).

Manpower required is a property of the QUANTITY produced, not of the shift
pattern used to produce it. The denominator is therefore the plant's
standard shift length — never the sum of shifts that happened to run — so
the same quantity returns the same figure whether it was built in one
shift or spread across two or three, and whether the report covers one day
or a month (the day count scales the basis).

Standard shift minutes comes from Plant Settings ("Standard Shift (prod.
minutes)"); 420 for a seven-hour shift, 720 for a twelve-hour plant. Left
at 0 it is derived automatically from the shift blueprint, so plants that
use one shift structure need no configuration.

Work Content = Σ(CT × qty) in standard man-minutes is reported alongside.
It is fixed for a given quantity on any shift or day, and is the figure to
use when costing an order's labour.

Required MP is a ratio, not a crew size: round it up for deployment, and
read it as utilisation when a line has a fixed number of manned stations.

## DLE — Direct Labour Efficiency

DLE % = Σ(CT × OK qty) ÷ ((Total Shift Time − Planned Setup) × Deployed MP) × 100.
Total Shift Time is the full shift blueprint (sum of PROD intervals for
that shift), counted once per line × date × shift that has at least one
hourly entry; scheduled shifts with zero entries are excluded. Manpower is
recorded per hour; Deployed MP is the time-weighted average of the hourly
entries (total man-minutes ÷ recorded minutes), which for equal hourly
slots equals the simple average — this average is then applied to the full
shift time in the denominator, so hours without entries still count
against efficiency. The report shows Entry Coverage % so a low DLE caused
by missing entries is distinguishable from genuine inefficiency. Required
MP = Σ(CT × OK) ÷ (Total Shift Time − Planned Setup).

## SAR — Sequence Adherence Rate (replaces RSF)

Plans are uploaded per day by PPC and allocated to hours by pitch time,
but adherence is judged by SEQUENCE, not by hour: production may happen
at any time as long as it is recorded against the planned sequence.
For each plan row: Qty Adh = Y when the actual quantity is within
± tolerance % of planned (two-sided — overproduction beyond the band also
fails); the tolerance is admin-configurable in Plant Settings (default
±10%). Seq Adh = Y when any quantity (even one piece) of that part was
recorded with the planned sequence number. SAR row = Y only when both are
Y, and SAR % = Y-rows ÷ total plan rows × 100. For a part planned in a
single sequence, quantity counts all production of that part; for a part
planned in multiple sequences, each row counts only quantity recorded
with that row's sequence (prevents double counting). Unplanned
production — quantity not attributed to any plan row, whether an
unplanned entry of a multi-sequence part or a part never planned —
appears as its own row with sequence "UP", Qty Adh = N, Seq Adh = N,
and COUNTS in the SAR denominator: unplanned production reduces
adherence. SAR is always evaluated at day level, never shift-filtered.

Worked examples (encoded in the test suite): sequences 1–5 with
adherence Y/Y, Y/N, N/N, Y/Y, Y/Y → SAR = 3/5 = 60%; and 4 plan rows
with 3 hits plus one unplanned entry → 1 UP row → SAR = 3/5 = 60%.

## OEE

Planned production (loading) time = worked time − planned setup − PLANNED
stoppages. Downtime categories carry a Planned/Unplanned type set by the
admin: planned stoppages (breaks, scheduled maintenance, meetings) reduce
loading time and are NOT an availability loss; unplanned downtime is.
Availability = operating ÷ loading time; Performance = Σ(pitch × total
qty) ÷ operating time, capped at 100% for the OEE product but reported
raw, with an anomaly flag above 105% (signals wrong CT/pitch master
data); Quality = OK ÷ total. OEE = A × P × Q computed from unrounded
rates. Downtime entries are validated at save: minutes derive from
start/end times when both are given and cannot exceed the slot's
available time.

## Plan vs Actual

Day-level, same quantity-matching rules as SAR. ALL unplanned
production appears as explicit "UP" rows with the part number and is
INCLUDED in Total Actual, so Total Actual always equals total OK
production and ties out with OEE. Gap and Completion % are computed on
that inclusive total; the reconciliation block still shows the
matched / out-of-sequence / unplanned split.

## Shift filters

OEE, DLE and Downtime respect a shift filter. SAR and Plan-vs-Actual are
always whole-day because plans have no shift dimension; the PMR states
this in its meta note when a shift filter is applied.

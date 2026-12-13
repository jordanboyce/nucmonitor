# NucMonitor demo script (5 minutes — NRC & All Things Nuclear Portal)

A repeatable walkthrough tailored for demoing NucMonitor to NRC colleagues,
branch chiefs, regional leadership, or interagency partners. It assumes a
showcase build (`VITE_SHOWCASE_SCENARIO=1`, see [showcase-mode.md](showcase-mode.md))
so every panel lights up consistently. Start on the landing page with the
dashboard already loaded in a second tab.

## 0:00 — Frame it (30 s)

> "Every morning, NRC operations officers, resident inspectors, project
> managers, and emergency planners open a dozen different tabs — Power Reactor
> Status, Event Notification Reports, Part 21, ADAMS, eCFR, Federal Register,
> NWS, USGS, EPA RadNet, and grid alerts — to answer one question: what is
> happening across the US nuclear landscape today? NucMonitor brings all of
> those public open-data sources into one unified nuclear portal."

Point at the landing page's coverage tiles (169 facilities & dockets, 10/50-mile
EPZ rings, live NRC feeds + Federal Register, 4 role-based workspaces). Click
**Open the NucMonitor Portal**.

## 0:30 — Fleet situational awareness & live map popups (60 s)

Switch to the dashboard. Note the **Sample scenario** banner: "Everything
marked SAMPLE is simulated on top of the real rules and live feeds, so we can
walk through an active morning on demand."

In **Facility All-Hazards Watch**:

- Opens on **Flagged** sites: **Waterford 3** (Warning), **River Bend** (Warning),
  **Diablo Canyon** (Warning).
- Expand **Waterford 3**: walk through the 10-mile plume EPZ and 50-mile
  ingestion EPZ signals, the live reactor power table, AND the cross-linked
  **Recent NRC Event Notifications** and **Recent Federal Register Filings**
  right inside one drawer.
- Click **Show on map + EPZ**: the map flies to Waterford 3 and draws the 10-
  and 50-mile planning-zone rings. Click the facility hexagon to show the
  enriched **Map Popup** (live EPZ badge, live unit power %, recent ENRs,
  `★ Watch site`, and `Print site brief`).

## 1:30 — Daily NRC operations: Power Status & Event Notifications (60 s)

- In **NRC Reactor Power Status**: highlight the fleet summary including
  **Est. online GW**, filter by **NRC Region** or **★ My sites**, or type a
  plant/docket into the search box. Expand a unit to show the 30-day sparkline
  and direct **ADAMS docket** & **NRC unit page** links.
- In **NRC Event Notifications**: filter by **Reactor trips**, **Unusual Event
  or higher**, **NRC Region**, or search `50.72`. Expand the Waterford 3 trip
  and click any **10 CFR section code** (`50.72(b)(2)...`) — it jumps straight
  to the exact section on **eCFR**. Scroll down briefly to show live **Part 21
  defect reports** and regional **Preliminary Notifications**.

## 2:30 — The "Portal for All Things Nuclear" (75 s)

Scroll to **NRC Federal Register & Portal**:

- **Instant 10 CFR & ADAMS Workbench**: type `50.59` or click `Part 53` to jump
  straight into eCFR; type `50-382` (or an `ML` accession number) to jump
  directly into ADAMS Public Search filtered on docket `05000382`.
- **Federal Register tab**: show **Open comments** and the red **days-left
  countdown badges** (`6d left`, `12d left`), CFR citation pills, and automatic
  docket-to-facility cross-linking (`Waterford 3`, `Palisades`).
- Switch to the **All Things Nuclear Portal** tab: show the 27-source curated
  directory across **NRC Core & Oversight** (ROP, ADAMS, Public Meetings,
  Enforcement, Generic Comms, NUREG/Reg Guides), **Operating Experience & PRA**
  (LERSearch, NRCOE, NROD, NMED, SAPHIRE/SPAR), **Federal & Emergency Partners**
  (DOE-NE, EIA, EPA RadNet, FEMA REP, NOAA SWPC, USGS), and **Industry,
  Standards & Global** (IAEA PRIS, OECD-NEA, ANS, EPRI, The Second Atomic Age).

## 3:45 — Instant Cmd+K docket search, Role Presets & Morning Brief (60 s)

- Press **`Cmd+K` / `Ctrl+K`** and type `05000382` or `50-382` or `Palisades`
  or `BWRX-300` — jump straight to any of the 169 US nuclear facilities with
  EPZ rings drawn and the directory focused.
- Show the **4 Role-Based Workspaces** (Mission Presets): **Nuclear Facilities**
  (Full Hub), **NRC Operations & EP**, **Licensing & Rulemaking**, and
  **Fleet & Regional Inspector**.
- Click **`📋 Morning brief`** (or run `Print US Nuclear Fleet Morning Brief`
  in `Cmd+K`): show the 1–2 page executive PDF/printout summarizing watched
  sites, fleet generation & offline/reduced units, active ENRs, flagged EPZ
  hazards, and open Federal Register comment deadlines. Also show **Print site
  brief** and **⬇ CSV** export.

## 4:45 — Wrap-up & guardrails (15 s)

> "Every figure links back to its public federal source — NRC, Federal Register,
> eCFR, ADAMS, DOE, EIA, EPA, USGS, NWS, NOAA, and NASA. Zero non-public or
> sensitive data, zero black-box scoring, and ready to customize with your own
> RSS/Atom feeds in Settings → Custom."

## Questions to expect

- *Is this an official NRC system?* No. It aggregates public open-source data
  only and is informational — not an official NRC notification channel. Every
  item links back to its authoritative source.
- *Does it contain any SUNSI, SGI, or non-public data?* No. The registry holds
  only publicly documented facility facts (dockets, capacities, license dates,
  public coordinates) and every live feed is public.
- *Can staff customize it for their branch or region?* Yes: star sites to build
  a shared **My Sites** watchlist across every panel, pick a role workspace
  (**Ops/EP**, **Licensing**, **Inspector**), filter by **NRC Region I–IV**,
  and add custom RSS/Atom panels under Settings → Custom.

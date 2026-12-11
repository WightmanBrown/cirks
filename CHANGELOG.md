<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (C) 2026 Wightman Brown Limited -->

# Changelog

Every release of CIRKS, newest first. Versions follow
[semantic versioning](https://semver.org/): a change in the first number may
need you to act when you upgrade, and the release notes say what.

Upgrading migrates your data in place, and CIRKS backs up the database before
it changes anything. See [Upgrade](docs/INSTALL.md#upgrade) in the install
guide.

## v1.6.3

Controls are rated by how capable an attacker must be to get past them, a
page that reads the risk register the same way, and the NCSC Cyber
Assessment Framework as a shipped standard. Also review cycles made from the
screens, owners rating their own information, a reason for every degraded
part, and changing your own password.

**To upgrade:** `git pull`, then `docker compose up -d --build`. Five
migrations run (v196 to v200), after the usual backup. **Read the first
section before you upgrade: every control objective's rating is cleared**, and
needs rating again on the new scale.

### Controls rated by the attacker they resist

- **A new scale.** A control objective's rating now says how capable an
  attacker must be to get past it: *resists attacks up to* Minimal (1),
  Intermediate (2), Advanced (3), Expert (4) or State-level (5). It replaces
  the COBIT maturity scale.
- **n/a (supporting)** is for an objective that resists no attack itself,
  such as a policy, a register or the risk process. It needs a reason, and
  counts as rated.
- **Every existing rating is cleared on upgrade**, because a maturity level
  says nothing about the attacker a control holds back. Each cleared rating
  and its reason is written to the audit log first, so nothing is lost. An
  export made before this version imports without its ratings.
- **Likelihood and scores do not change.** Where you judge a likelihood, the
  objective's rating is shown beside it as a cue, and the help suggests
  reading likelihood as how easy the attack is to carry through.
- **No good-enough line.** Control quality (*Insights*) no longer groups
  ratings into weak, adequate and strong: it counts objectives at each level,
  and filters by them.
- **Attacker Capability** (*Risk Management*, and in *Insights* as *How
  capable would an attacker have to be?*): each current risk from a
  deliberate threat on a line from Minimal to State-level, with the target
  after planned work. Accidental and environmental threats are listed apart.
  It reads the register; it judges and stores nothing.

### The NCSC Cyber Assessment Framework

- **CAF 4.0 is a shipped standard**, beside ISO 27001, CIS v8.1 and NIST
  CSF. Its 41 contributing outcomes, in the NCSC's own words (Open Government
  Licence v3.0), are mapped onto the CIRKS objectives.
- **It reports from your Statement of Applicability**, like every standard:
  the board summary and *meeting a standard* show it once it is switched on.
- **An upgraded install gains it.** The mapping loads once, on any install
  whose CAF has none, and your own edits to it are kept afterwards. C2.a,
  threat hunting, is deliberately left unmapped.

### Review cycles from the screens

- **Review Cycles** (*Risk Management → Security Meetings*): create a cycle
  as a draft, edit it, and open it. Until now nothing on the screens made a
  cycle, so an organisation could not open its first quarterly review.
- **Who:** the CISO, the meeting secretary and the administrator
  (`cycles.manage`). Everyone else sees the list.
- **One open at a time.** Opening a cycle creates its security action plan;
  opening a second is refused, naming the one still open. Once a cycle has
  gone to the SIRO its dates are fixed. Every change is audited.

### For everyone

- **Change your own password** on *My account*: your current password, then
  the new one twice. Your other sessions are signed out, this one stays.
- **Information Asset Owners rate their own department's information**: the
  ratings and which impact tables an asset is rated against, nothing more
  (`assets.rate`). Linking an impact table to an asset now checks the
  department for everyone, so an Information Asset Manager can no longer link
  one to another department's asset.
- **A degraded part says why.** Marking a component degraded on a system
  asks for a reason, shown under the part with who set it and when. Parts
  marked degraded before this version read *No reason recorded*.

### Also

- **A department's owner** is whoever holds the Information Asset Owner role
  in it. The *Owner* field on the department forms, which saved a value
  nothing used, is gone; the department page names the real owner, or the
  SIRO standing in.
- **Security solutions say their reach**: *Organisation-wide*, or *On x/y
  systems*, instead of "in place on 0 systems".
- **The risk page's *About this risk* picture** shows C, I and A in each box,
  and only the highest on each line.
- **The top bar** has no Dashboard entry (the CIRKS mark opens it), a menu
  keeps its name however few entries it has, and the Statement of
  Applicability is back in the simple menu.
- **New screenshots** in the README.

## v1.6.2

A Help menu in the top bar, with a way to report a bug or suggest a change
from whatever page you are on.

**To upgrade:** `git pull`, then `docker compose up -d --build`. There is no
migration. Three new settings in `.env` choose where reports go; with none of
them set, reports go to the CIRKS issue forms on GitHub (see below).

### The Help menu

- **One menu for help.** *Help* in the top bar replaces the separate
  *Automap*, *Tour* and *Edit help* buttons. It holds *Take the tour*, *Show
  Automap* (a tick), *Documentation*, *Report a bug…*, *Suggest a change or
  feature…*, *Edit help text* (a tick, for those who may edit help) and
  *About CIRKS*.
- **Reports know which page you are on.** *Report a bug…* and *Suggest a
  change or feature…* ask whether it is about *this page* (named, such as
  *Risk*) or *something else*, then open a form or an email already filled in
  for you to finish and send. CIRKS never sends anything itself.
- **It shows exactly what it adds**: the page's fixed name and pattern (such
  as `/risks/:id`), the CIRKS version, your role and your browser. Never the
  record you were looking at, nor anything shown on the page.
- **You choose where reports go**, in `.env`:
  - `CIRKS_REPORTS=github` (the default): the public CIRKS issue forms on
    GitHub, with *Email us instead* for people without a GitHub account. The
    dialog warns that GitHub issues are public.
  - `CIRKS_REPORTS=url` with `CIRKS_REPORTS_URL`: your own service desk form
    (https only).
  - `CIRKS_REPORTS=email` with `CIRKS_CONTACT_EMAIL`: an email to that
    address.
  - `CIRKS_REPORTS=off`: the two report items are hidden.
- **About CIRKS** shows the version you are running, the licence and links to
  the source and the documentation.
- **Keyboard and screen readers.** The menu follows the standard menu-button
  pattern: Enter, Space or the arrow keys open it, the arrow keys, Home and End
  move through it, and Escape closes it.

### Also

- **A dependency update.** `glob`, used inside the export's zip library, is
  moved to a version without a newly published advisory (GHSA-c6wh-w8c3-cv3g).
  Exports work as before.

## v1.6.1

A short guided tour of the CIRKS model, offered to everyone the first time
they sign in.

**To upgrade:** `git pull`, then `docker compose up -d --build`. There is no
migration.

### The tour

- **"Take a quick tour?"** On their first sign-in, each person is offered a
  short tour in a card over the page. *Start tour* walks through nine steps;
  *Not now* closes it.
- **Each step points at the model.** The page is dimmed and one thing is
  ringed in amber, with an arrow and a few words: information assets, systems
  (and on to business services), threats, risks, controls, then the risk
  register and the information asset register. Most steps point at a box in
  Automap, so the tour teaches the same picture people use to get about.
  Someone who holds more than one role is also shown *Change Role*.
- **Offered once.** *Not now*, *End tour*, Escape or *Finish* means it is not
  offered again on that browser. **Tour**, a new button in the top bar,
  replays it at any time.
- **Never pointing at nothing.** A step whose page your role does not open is
  shown in the middle of the screen, saying so, and the tour carries on.
- **The words are yours to change.** They are help text, so an administrator
  can reword any step in the help editor (switch on *Edit help* and use the ⓘ
  on the tour's card).
- **Keyboard and screen readers.** The card takes the focus; Escape ends the
  tour and the arrow keys step through it; a screen reader is told in words
  what each step points at. Nothing moves if your device asks for reduced
  motion.
- **Automap is left as you had it.** If you had folded it away, the tour opens
  it for the steps that need it and folds it again at the end.

### Also

- **The likelihood column's ⓘ** was still titled *Probability*; it now says
  *Likelihood*, like the column.

## v1.6.0

Automap: the CIRKS model drawn above every page, with the page you are on
picked out, so you can see where you are and step to what it connects to. The
SIRO can now read the whole record.

**To upgrade:** `git pull`, then `docker compose up -d --build`. From v1.5.1
or v1.5.2, one migration runs by itself (v195), after the usual backup. From
v1.5.0, read the v1.5.1 notes below first: everything they say applies,
including that everyone signs in again once. Then:

- **The SIRO can no longer edit suppliers.** They read suppliers and their
  evidence as before. Supplier records are kept by the department's
  information asset owner and manager, the risk analyst, the CISO and the
  administrator.

### Automap

- **The CIRKS model above every page.** Each box is a part of the model
  (System, Risk, Threat, Control Objective, Security Solution, Supplier and so
  on), and each line is how one leads to another. The box for the page you are
  on is highlighted. A page with no box of its own, such as the dashboard or
  Insights, shows the whole model.
- **A box opens that part's main page**, never a single record. A box your
  role cannot open stays in the picture, faded, so the model is always whole;
  choosing it says your role does not open that page.
- **Three views:** the drawing zoomed on where you are, *Neighbours* (the box
  and only what it connects to), and the whole model.
- **A side bar lists the lines** in to the box, out of it and both ways, each
  with an ⓘ that says why the two parts are linked. An administrator can
  reword every one in the help editor, like any other help point.
- **One button folds it away** (*Automap*, in the top bar), on every page at
  once, and CIRKS remembers it for you. The meeting secretary starts with it
  folded; everyone else with it open. It is not printed.
- **The picture is a drawing**, not generated: change it in draw.io, export it
  over the file in the source, and run one script (see `docs/automap.md`).

### The SIRO reads the record

The SIRO accepts risks, sets the risk appetite and stands in as risk owner
where a department has none, but could not open a risk or a system. They can
now read, organisation-wide: systems, risks and the risk register, business
services, information assets, the control library and Statement of
Applicability, security solutions and patterns, components, and knowledge
search. Nothing they could do before is lost apart from editing suppliers
(above), and they still have no administration: accounts, access control, API
keys and the audit log stay with the administrator.

### Also

- **Easier to see what folds.** Everything that folds open and shut, across
  the app, now has a larger chevron in the accent colour, pointing right when
  shut and down when open. It replaces the small triangles.
- **Developers:** the test database reset (`test/e2e/db/reset.mjs`) now
  rebuilds the database on the server `TEST_DATABASE_URL` names. It used to
  connect to port 5432 whatever the address said.

## v1.5.2

Two fixes found after v1.5.1 was published.

**To upgrade:** `git pull`, then `docker compose up -d --build`. There is no
migration.

- **Installing or upgrading could stop at the first start** with
  `image "cirks:latest" already exists`. The application image was built twice
  at once, for the app and for the container that upgrades the database; now
  only once. If it happened to you on v1.5.1, running the same command again
  will have worked.
- **Log shipping says why a log server cannot be reached.** When the server's
  name has several addresses and none answers, the admin page's last error said
  only *AggregateError*; it now names each address and the reason.

## v1.5.1

Security hardening. Nothing changes in how CIRKS models risk, and the screens
look the same apart from the name under the logo, now *Cyber Knowledge
Console*. This release fixes a fault that could stop the server: upgrade
promptly.

**To upgrade:** `git pull`, then `docker compose up -d --build`. The first
start after the upgrade takes a few minutes longer than usual, because it also
builds CIRKS's own database image (PostgreSQL 17.12 with pgaudit). Nine
migrations run by themselves (v186 to v194), and the database is backed up
before they do: on the Misty Isles training data the whole upgrade took under
a minute. Then:

- **Everyone signs in again once.** The sign-in is now kept in a cookie the
  page cannot read (see *Sign-in*), so sessions from before the upgrade end.
- **Admin commands run in the `tools` container**, never with
  `docker compose exec app`. For example:
  `docker compose run --rm tools node riskapp/db/reset-password.js --email you@example.org`.
  The application container no longer holds the database owner's password, and
  the commands refuse to run there.
- **`APP_DB_PASSWORD` is no longer used.** The application always connects as
  the restricted database role, with a password made when CIRKS first starts.
  You can delete the line from `.env`; it is ignored if left.
- **The *Data export* page is gone.** The export is a command run on the
  machine: `docker compose run --rm -T tools node riskapp/db/export.js --zip > cirks-export.zip`.
  See *Export to spreadsheets* in the install guide.
- **Separation of duties is switched on** (five rules, see below). Someone who
  identified a risk can no longer validate it, for example. An administrator
  can switch a rule off on **Admin → Access Control**, giving a reason.
- **Going back to v1.5.0 means restoring the backup** taken before the upgrade.
  v1.5.0 refuses to start on the upgraded database. See *Restore onto a wiped
  machine* in the install guide.
- **The monthly maintenance has changed.** The database image is now built on
  the machine, so `docker compose pull db` fails with "pull access denied for
  cirks-db". Use `docker compose pull caddy`, then
  `docker compose build --pull db app` (see *Regular maintenance*).
- **Integrations:** a program that renews its sign-in through
  `POST /api/v1/auth/refresh` with the token in the request body must now use
  the cookie. Machine API keys (`X-API-Key`) are not affected.

### Sign-in

- **The sign-in is kept out of reach of the page's scripts.** The long-lived
  token is in an HttpOnly cookie, and the short-lived one only in the page's
  memory. Two tabs renewing at once no longer sign each other out.
- **Two-factor sign-in can be required for everyone.** An administrator
  switches it on, with a reason, on **Admin → Access Control**. A password
  alone then only opens the two-factor setup, and nobody can turn their own
  off. Each person gets ten one-time recovery codes. A lost authenticator can
  be cleared by another administrator (**Reset 2FA**) or on the machine
  (`db/reset-totp.js`).
- **An account that keeps failing to sign in is held, never locked.** After
  ten failures in fifteen minutes, that sign-in name is refused for fifteen
  minutes, whether or not an account has it. An administrator can lift a hold
  early. At the next sign-in the person is told how many attempts failed.
- **Requests are limited per person and per API key** (600 a minute by
  default), and repeated wrong API keys from one address are refused.
- **Tokens are signed and accepted only with HS256.**

### The audit trail

- **Changes to access control are recorded by the database itself**: accounts,
  roles, role permissions, API keys and department isolation, each with the
  person who made it.
- **Ratings, impact-table levels and risk judgements are recorded** with who
  changed what, from what, to what.
- **The database keeps its own audit log** (pgaudit): every statement of every
  account except the application's and the log shipper's, which record their
  schema, role and permission changes.
- **A copy of the audit trail can leave the machine** as it is written, to your
  log server over syslog with TLS or OpenTelemetry over HTTPS. Off unless you
  switch it on. See *Send the audit trail to your log server* in the install
  guide.

### Records that cannot be rewritten

The application's database account can no longer:

- **change or delete the audit trail**;
- **rewrite decisions**: an acceptance once given, an accepted security action
  and its items, issued minutes;
- **make any write CIRKS never makes**, such as deleting a risk, a system or a
  user, which CIRKS retires instead.

So a fault in the application, or someone who takes it over, cannot quietly
alter the record.

### Separation of duties

All five rules are on:

- a risk cannot be validated by the person who identified it;
- an action cannot be marked complete by the person who created it;
- an exception cannot be accepted by the owner of what it is about;
- an impact table cannot be published by the person who created it;
- nobody can grant a role to themselves.

A refusal names the rule. Switching a rule off needs a reason, and is recorded.

### Requests

- **A malformed request gets a clear answer.** A wrong type or a value the
  database cannot read is refused with a message naming the field, instead of
  an error, and an error inside a request no longer stops the server.

### Also

- **Faster:** the security record is recalculated only when something it reads
  has changed. Saving a risk went from about 200 ms to under 10 ms on Misty
  Isles.
- **Caddy 2.11.9 and Node.js 24.23.0**, which clear most of the known flaws a
  daily scan found in the images v1.5.0 ships (Caddy: 19 fixable critical
  flaws down to 1). PostgreSQL moves from 17.11 to 17.12, in CIRKS's own
  database image.
- **Dependencies:** react-router 7.18.7 and minimatch 11.0.10, for published
  advisories; the build and test tools are on vite 8, vitest 4 and jsdom 29.
- **The console is called *Cyber Knowledge Console*** on the sign-in page, in
  the top bar and in the browser tab (it was *Governance Console*).
- **Plain-English comments** throughout the code.

## v1.5.0

Pictures: the risk, system, asset, service, threat, component and supplier
pages show their relationships as diagrams, and *Why this score?* draws the
threat, the control objectives against it, their security solutions and the
best likelihood they reach. CIRKS now says *likelihood* everywhere, shows a
control's effectiveness one way with its meaning on mouseover, takes an
objective's applicability from the Statement of Applicability, and sorts every
list page by any column.

**To upgrade:** `git pull`, then `docker compose up -d --build`. One migration
runs by itself when CIRKS starts (v185), and CIRKS backs up the database before
applying it. Then:

- **Baseline / Specific is gone.** An objective's applicability is now what the
  Statement of Applicability says: *Whole organisation*, the scopes it is
  narrowed to, *Not applicable* or *Not decided*. The typed flag it replaces is
  dropped by the migration; nothing else read it. A CSV import or an older
  export with an `is_baseline` column still loads (the column is ignored), and
  setting it through the API is refused with a reason.
- **"Probability" now reads "likelihood"** on every screen, help text and
  message. Names in the API, the database and exports are unchanged, so
  integrations and exports keep working. Help text an administrator has edited
  keeps its own words.
- **The row of amber dots is gone.** A control's effectiveness is one chip,
  "3 Defined", with the five levels explained on mouseover.

### Pictures

- **Relation diagrams.** A section with many relationships shows them as boxes
  and lines; choosing a box opens the record beneath. On the risk page: *How
  bad is it?*, *Who decided what?*, *About this risk* and a new *Which
  components are vulnerable?* section. On a system: its risks, control
  objectives, information assets, threats and suppliers. And on asset, service,
  threat, component and supplier pages.
- **Why this score?** The threat fans out to every control objective against
  it, each to its security solution, each solution to its parts on request.
  Chips on the lines give the likelihood each brings; the objectives lowering
  it run green into a *Best likelihood* box. Choosing an objective shows its
  full row beneath, its components boxed as they are drawn.

### Reading and finding things

- **Every list page sorts** by any column — the threat catalogue and 17 more,
  from pending risks to API keys. The sort is kept in the address, so Back
  returns to it. References sort with their numbers in order (AA-9 before
  AA-10). The audit log, paged by the server, does not yet.
- **Links are readable** on the dark background, and the accent blue is
  lighter (about 8:1 against the page).
- **An objective delivered once** for the organisation or a group says so on
  its page, and lists only the systems where it counters a risk, instead of
  every system.

### Misty Isles (the training dataset)

New installs of the training dataset only; an existing instance is not changed.

- **Security solutions for the objectives that had none:** 98 → 10. CIRKS
  itself where it does the job, five new processes (incident management,
  account management, HR security, security testing and audit, change
  management), the policies and datacentres extended, and fifteen technical
  solutions (web and email filtering, email authentication, DNSSEC, DDoS
  protection, wireless, secure administration, mobile device management, time,
  logging and more). Data leakage prevention is accepted for a year.
- **Effectiveness ratings for 150 of the 154 applicable objectives** (it was
  49), each with an evidence note, and the existing ratings that contradicted
  the record corrected.
- **How each objective is delivered is stated** for all but twenty, and the
  Statement of Applicability corrected where it said less than was in place.

No change to how risk is scored.

## v1.4.1

No change to CIRKS itself: a fix to the automated tests that run on every
release.

**To upgrade:** nothing to do. If you are on v1.4.0 you are running the same
application; `git pull` brings the test fix with it. There is no migration.

- **Tests:** the three test jobs that use their own database failed on GitHub's
  machines for v1.4.0, before any test ran: the step that sets the database's
  port started in a folder that only exists after the code is downloaded. It
  now starts from the top folder. The application tests, front end and
  dependency check had passed.

## v1.4.0

Patterns: a system follows a pattern, and the pattern decides which security
questions it must answer. A security solution follows a pattern too, and says
what it lacks. Owners and managers get a shorter menu and their department's
obligations in My Tasks, and the CISO gets four more reports.

**To upgrade:** `git pull`, then `docker compose up -d --build`. Nine
migrations run by themselves when CIRKS starts (v175 to v184), and CIRKS backs
up the database before applying them. Then:

- **No system, security solution or standard build is given a pattern.** Each
  says *pattern not stated* until someone chooses one. Patterns are a report:
  choosing one changes no status and no score, except where a security pattern
  trigger names the pattern (only *S2 → Provided by the supplier* is set up).
- **The System profile page is gone.** Its groups said which components can
  answer which question. That is now each component's **roles**, copied from
  the groups when you upgrade; every group is written to the audit log first.
  Check them under *Which components fulfil which roles?* on *System Patterns*.
- **Some people see a shorter menu.** Information Asset Owners and Managers,
  the SIRO, the meeting secretary and SOC analysts start on the *simple menu*,
  which leaves out the design and library pages. Anyone can switch at the foot
  of any menu, or on *My account*. The menu never changes what a person may do.
- **Owners and managers see less of other departments' supplier figures.** On
  a relationship another department holds, the criticality and system counts
  now cover only the reader's own department's systems, and say so.

- **System patterns.** Eight patterns a business system follows, on the new
  *System Patterns* page:
  - S1 an application on servers we run, S7 on cloud infrastructure (IaaS),
    S8 on a cloud platform (PaaS), S2 a service the supplier runs (SaaS);
  - S3 dedicated equipment and operational technology, S4 an end-user device,
    S5 network infrastructure, S6 a document record.

  A system is asked only the questions its pattern requires, and a question
  is required only where CIRKS reads the answer. Each system's Components tab
  opens with its pattern, the system drawn in that shape and its unanswered
  questions, each with *+ New* to answer it with a new component. Systems with
  no pattern are listed with the closest pattern suggested (never chosen for
  you). A business system with no pattern is a line in the component-record
  finding; security systems are exempt.
- **Security solution patterns.** Eight patterns a security solution follows,
  from a governing document to physical protection, on *Security Solution
  Patterns*. Solutions are grouped by pattern, and a solution's page draws its
  pattern and what it lacks.
- **Component roles.** A component says what it can answer on a system:
  operating system, where it runs, network, sign-in, support team or users. A
  change is previewed first, showing every system it affects, and one that
  would leave a system with a gap must be confirmed.
- **Standard builds follow a pattern.** A build states the system pattern it
  follows. Applying a build to a system with a different pattern is refused;
  a system with no pattern is offered the build's. Applying a second build
  that answers the same once-only question (two operating systems, say) needs
  a tick to confirm. The creation wizard picks the build's pattern for you.
- **Delete a component made by mistake.** From the component's page, once
  nothing uses it. While anything does, CIRKS names every place.
- **The risk page answers four questions first:** how bad is it, why this
  score, what is being done, and who decided what. The risk context graph is
  retired.
- **Insights:**
  - in a report's list of risks, a risk unfolds its answer beneath it;
  - seven question pages sit between the reports and the records (coverage,
    exposure, decisions, control quality, meeting a standard, work, changes),
    each reached from the questions listed under a report panel;
  - four more reports for the CISO: *Who owns what*, *The security team's
    service*, *Audit readiness*, and *Is the record current and trusted?*;
  - an administrator may now set the board's tolerances, as well as the SIRO.
- **My Tasks lists the department's unmet obligations** for Information Asset
  Owners and Managers, each with how many things are open. A row clears by
  itself once the obligation is met.
- **Back to a long list lands where you left it.** The risk register, Systems
  and Assets keep their search, filters and sort in the address.
- **Smaller changes:**
  - dashboard widgets are never narrower than 480 px (two columns on a laptop);
  - graph node colours no longer clash with component type colours, and each
    type has its own shape;
  - the CIRKS library keeps configuration and software vulnerabilities apart,
    and adds an acceptable use policy, device containment and leadership
    resources;
  - a system's page loads faster (v184).
  - the empty *Plan* column on *Security Actions*, and the *Plan* field on an
    action's page, are gone: nothing creates a security action plan.
- **Fixed:** the risk register's department dropdown listed a dash for every
  department.

## v1.3.0

Insights: reports for each role. Each shows what has been decided, what is in
hand and what still needs someone, and links to the place to act. The
organisation can also now set its own risk appetite.

**To upgrade:** `git pull`, then `docker compose up -d --build`. Eight
migrations run by themselves when CIRKS starts (v167 to v174), and CIRKS backs
up the database before applying them. Then:

- **Your risk appetite is unchanged.** The action threshold and the two
  acceptance limits keep the values you had (12, 11 and 19 unless you changed
  them). Check them on *Admin → Risk Appetite*.
- **Trends start from your upgrade.** CIRKS records the headline figures once a
  month from now on, so the trend lines on the board summary and the
  department and system reports fill in over time. Nothing is back-filled.
- **No tolerances are set.** Until the SIRO sets green and amber limits for a
  board headline, that figure is not rated.
- **No impact table is marked reputational.** Until the CISO or an
  administrator marks one (open the table on *Impact Tables*, then *Mark as
  reputational*), the department report's reputational risk section is empty.

- **Insights** (the menu was *Metrics & Reporting*) lists the reports you may
  read:
  - **Board summary**: one printable page in pictures. It shows heat maps of
    risk now and after the work in hand, how much risk has been answered, the
    trend, compliance with each standard you have switched on, the Statement
    of Applicability, control coverage, quality of the record, remediation and
    departments.
  - **SIRO report** (printable): the decisions waiting for the SIRO, and
    exposure against the thresholds by department. The decisions are those
    decided and not delivered, accepted and not recorded, with no decision,
    above the risk owner's limit, or whose acceptance has expired.
  - **CISO report**:
    - whether the business has agreed each risk at or above the threshold,
      with the minuted decision or the owner's act;
    - where investment removes the most risk, ranked by risk points removed
      and, where a security solution has an estimated cost, by points per
      1,000;
    - the risk departments share through common systems, with the fixes that
      would help them together.
  - **My department** (Information Asset Owners):
    - how much of the department's risk has been answered, and the obligations
      met;
    - the actions, grouped into those needing you, those in hand and those
      done;
    - the risk from shared systems owned elsewhere (read only, with each
      owner named);
    - reputational risk, improvement with its evidence, and what nobody has
      looked at yet.

    Administrators, the CISO, the SIRO and risk analysts choose a department.
  - **My systems** and a **system report** (Information Asset Managers). For
    each system it shows:
    - its risks, assets, services and actions;
    - compliance with each standard on that system;
    - the value the system holds and the decisions about it;
    - the people needed to run its security solutions.

    Each system's page links to its report.
  - **My work** (risk analysts):
    - what to do next, and the actions in hand;
    - the quality of your record: completeness, first-time acceptance,
      timeliness and consistency;
    - the risk your work has removed, and the departments you work with.

    The CISO and administrators can see the whole team or one analyst.
  - **Where unknown risk is hiding** (risk analysts and the CISO). Each group
    says who can put it right. The groups are:
    - objectives nobody has judged;
    - threats identified and not assessed;
    - systems with no threat or no assets;
    - missing ratings and unrated controls;
    - components whose scope is not stated;
    - risks past review and risks waiting.
- **Set your own risk appetite.** The SIRO or an administrator sets the action
  threshold and the analyst and risk-owner acceptance limits on the new *Risk
  Appetite* page.
  - Each change needs a reason and is recorded in the audit log.
  - The three must stay in order, and the page shows how many risks sit at
    each score before you change them.
  - A change that would put a risk marked *no action required* at or above the
    threshold is refused, naming the risks.

  Every report and page that mentions the threshold now reads it from here
  ("scoring 12 or more").
- **Tolerances for the board's headlines.** The SIRO can give each headline
  figure a green and an amber limit, with a reason, and the board summary rates
  it to match.
- **Estimated cost and effort on a security solution.** A solution's page can
  record an optional one-off and annual cost, and the hours a month it takes
  to run, each for the organisation or per system. Nothing is filled in for
  you. The CISO report uses the cost, and the system report the effort. Both
  are in the data export and import.
- **Record your view on a decision.** On a risk's page, the department's
  Information Asset Owner and Manager can record their view on a decision about
  the risk: its validation, a minuted decision, an acceptance or an accepted
  action. A recorded view is never changed or removed.
- **One probability and impact grid everywhere.** The risk register, the
  dashboard heat maps, a risk's page and the reports all draw the same grid,
  with every square coloured by its band.
- **The development control statement** (`CONTROL_STATEMENT.md`) sets out the
  rules every contribution to CIRKS follows.

## v1.2.0

Two-factor sign-in, accounts that start locked until an administrator sets a
password, and a starter library so a new organisation has threats, policies,
impact tables and an architecture template to begin from.

**To upgrade:** `git pull`, then `docker compose up -d --build`. Three
migrations run by themselves when CIRKS starts (v164 to v166), and CIRKS backs
up the database before applying them. Then:

- **Turn on two-factor sign-in for your administrator account** (select your
  email address in the top bar, then *Set up two-factor sign-in*).
- **Your existing threats, documents and impact tables are not changed.** The
  starter library loads by itself only into a new installation. To add the
  starter threats and documents to an existing one (anything already there is
  skipped): `docker compose exec app node riskapp/db/import.js
  riskapp/db/seed/starter`. Their links name the CIRKS control objectives, so on
  an installation whose library is still NIST CSF the links are reported as
  errors and the rest loads.
- **Existing accounts are counted as having a password set,** including any
  loaded with a shared starting password. Only accounts created from now on
  show *sign-in locked*.

- **Two-factor sign-in.** Each person can turn it on for their own account on
  the new *My account* page: scan a QR code with an authenticator app (Microsoft
  Authenticator, Google Authenticator, 1Password and others) and type the code
  it shows. From then on, signing in needs the password and a code. Turning it
  off needs both the password and a code. If someone loses their phone, an
  administrator clears it with *Reset 2FA* on Account Management; that now asks
  first and is recorded in the audit log. The secret never leaves the
  database: codes are checked there, so the application itself cannot read
  anyone's second factor, and a code that has been used once is refused.
  Turning it on signs the account out of its other sessions.
- **New accounts start with sign-in locked.** An account created on Account
  Management, or loaded from the capture workbook without a password, gets its
  own random password that nobody is told. It is active, so the person owns
  their risks and actions straight away, but nobody can sign in until an
  administrator chooses *Set password* on their row. The *New account* form no
  longer asks for a password, and the import no longer needs `--password`: it
  reports how many accounts it locked. (For scripts: `POST
  /api/v1/admin/users` now refuses a `password` field.)
- **A starter library for new installations.**
  - **20 threats**, each linked to the CIRKS control objectives that counter it
    (157 links), loaded when CIRKS first starts. The links are what let a
    deployed objective reduce a risk. Each threat's likelihood is a starting
    estimate with a note on where it comes from: review them for your
    organisation before you assess risks.
  - **25 policies, standards and procedures** — information security policy,
    access control policy, incident response plan and so on — loaded when the
    first administrator is created. Each is *not published* and linked to the
    objectives it supports; until you approve and publish one, it counts for
    nothing.
  - **Six impact tables** on demand (*Impact Tables → Starter tables…*):
    financial loss, reputation and trust, legal and regulatory, service
    delivery, personal data and privacy, and health and safety. Each level is
    described in words, not figures, and the tables are not published until you
    have read and adapted them.
  - **Six systems architecture template groups** on demand (*Systems
    architecture template → Add the starter groups*): connectivity, hosting,
    operating system, authentication service, support team and user group,
    created empty for your own answers.
- **A template group with no members asks nothing.** Until it has at least one
  member, a group is no longer reported as a gap on every system, which no
  system owner could have fixed.
- **Suppliers show how completely their control objectives are met.** On the
  Suppliers list, each supplier has a ring of its objectives across its live
  relationships: met (green), evidence expired (amber) and not evidenced (red),
  with the percentage met in the centre, and one ring for all suppliers sits
  beside the summary. Objectives you meet with your own control are not
  counted, as the supplier assurance finding does not count them.
- **One page for departments.** *Business Departments* is gone from the Risk
  Management menu: departments are listed, created, edited and removed under
  *Business Architecture → Organisation*. A department's page has *Set up
  services* (the service template walkthrough) and *Remove*. Removing a
  department is now refused, with what still belongs to it named, while it has
  active people, systems, assets, services, impact tables or supplier
  relationships; before, its people and impact tables were silently cut loose
  from it. Old links to the setup page open Organisation.
- **Sign-in says when a code is wrong** (it used to clear the code box without
  a word), and its fields are labelled for screen readers.
- `docs/templates/starter-threats.csv` is retired: the threats now come with
  CIRKS.

## v1.1.1

Two security updates to libraries CIRKS uses, and a sturdier install test.

**To upgrade:** `git pull`, then `docker compose up -d --build`. There is no
migration in this release.

- **Security:** `follow-redirects` 1.16.2 in the web front end fixes a
  high-severity advisory published after v1.1.0 (GHSA-mrwp-f3q8-3g9p).
- **Security:** `minimatch` 11.0.4 inside `archiver`, the library that builds
  the *export all* ZIP, fixes a moderate denial-of-service advisory
  (GHSA-g3hv-75wg-m249). CIRKS never uses the affected pattern matching, so it
  was not exploitable here, but the dependency check rightly refused it.
- **Install test:** the check that the installer refuses Docker installed as a
  snap now tries the snap download three times. On 2026-11-02 the snap store
  was unreachable from GitHub's machines and failed the test three times
  before CIRKS ran at all.

## v1.1.0

CIRKS now ships its own control objectives, and a standard's requirement counts
as met only when everything mapped to it is in place.

**To upgrade:** `git pull`, then `docker compose up -d --build`. Three
migrations run by themselves when CIRKS starts (v161 to v163). **Your existing
control objectives are not changed:** the CIRKS objectives load only into a new
installation's empty library. After upgrading, expect some requirements in the
Statement of Applicability to read *partly covered* where they read *covered*
before (see below).

- **CIRKS control objectives.** A new installation's library is now 156 CIRKS
  control objectives (references such as `CIRKS1.SVM-03`), written for CIRKS
  and grouped by subject, rather than NIST CSF 2.0. They are mapped onto every
  NIST CSF 2.0 subcategory, every ISO 27001:2022 clause and Annex A control,
  and every CIS Controls v8.1 safeguard, so those standards become ways of
  reporting on the one library. NIST ships with its wording. ISO and CIS ship
  as reference numbers only: upload your licensed copy of a catalogue to give
  them their words (the upload now fills in the wording of requirements that
  already exist). The Control Library has a *CIRKS* filter, and *Custom* now
  means objectives your organisation wrote itself.
- **A requirement is met only when every objective mapped to it is in place.**
  In the Statement of Applicability, a standard's requirement is *covered* only
  when every control objective mapped to it is implemented, *partly covered*
  when some are implemented or under way, and a *gap* when none has started.
  Each requirement shows how many of its objectives are implemented and names
  the ones that fall short; the CSV export adds both. An objective ruled not
  applicable is left out; one nobody has decided counts against the
  requirement. Before, any one objective covered a requirement, which
  overstated coverage wherever several objectives map to one requirement.
- **CIS Controls registered as v8.1** (v161).
- **Starting supplier control sets** are stated in CIRKS objectives for new
  installations (v163).
- **The Misty Isles training dataset is built in CIRKS objectives**, settles
  each system's security before assessing its risks, and builds the same data
  every time: 227 risks (69 at or above 12), 8 security actions (3 awaiting
  acceptance, 3 under way, 2 finished) and all 34 deliberate problems intact.
  A new automated check builds it for every change and fails if the dataset
  stops telling the story the walkthrough describes.
- **Templates README** links each template file and explains
  `starter-threats.csv`.
- **Security update:** `qs` 6.16.2 (GHSA-6pq8-jhm2-2vcw).

## v1.0.6

A guide to the Misty Isles training dataset. Nothing in CIRKS itself changes.

**To upgrade:** nothing to do unless you want the new guide in your checkout:
`git pull`. There is no migration and no change to the application.

- **A walkthrough of Misty Isles.**
  [`docs/dataset/misty-isles-walkthrough.md`](docs/dataset/misty-isles-walkthrough.md)
  takes a first-time user through the training dataset role by role: which
  accounts to unlock, what each role sees, one risk followed from a failed
  backup test to the SIRO's sign-off, exercises built on the story's deliberate
  problems, a glossary and the rough edges to expect. The install guide links
  to it.
- **Install test time limit.** The automated test of the install guide now
  allows 90 minutes rather than 60. Slow package downloads on GitHub's runners
  had stopped a healthy run at the limit.

## v1.0.5

Help on every page, text that is easier to read, a security update, and fixes
to screens that had stopped telling the truth.

**To upgrade:** `git pull`, then `docker compose up -d --build`. There is no
migration in this release.

- **Help on every page.** Every page title, panel and table column now has an
  ⓘ that explains it: where its numbers come from and what to do with them,
  about 560 explanations in all. They are drafts. An administrator can rewrite
  any of them in place (**✎ Edit help** in the top bar) or from *Admin → Help
  Content*. Your wording replaces the draft, and clearing it brings the draft
  back.
- **Text that is easier to read.** The grey used for labels, hints and column
  headers was too faint against the dark background. It now meets the WCAG AA
  standard for contrast, as does coloured text on tinted badges and text on
  coloured buttons. Bold text is now real bold: the bold weights were not being
  loaded, so browsers imitated them.
- **One place for colours and fonts.** Every colour is now defined once, so a
  day theme can follow. *Admin → Colours & Fonts* shows them all on one page:
  every font in every weight, every colour, and how readable each text colour
  is on each background.
- **Security.** `body-parser` 1.20.9 and `multer` 2.5.0 fix two high-severity
  denial-of-service advisories published on 26 October 2026 (GHSA-27r3-jxmh-p828
  and GHSA-q7qp-rjg7-q26m).

- **Fixed: screens that said something no longer true.** Several explanations
  still said that security solutions change no status or risk score; since
  v1.0.0 an objective's status on a system follows its security solution, and
  the system's risk scores follow that status. The supplier control sets, the
  department wizard, the asset page's suggested impact tables, the control owner
  hint and the API keys page are corrected too.
- **Fixed: the CISO's Impact Tables widget showed NaN.** It now counts the
  organisation's impact tables not yet published.
- **Fixed: SWG agendas left out *Identified exposures awaiting assessment*.**
  The item was generated but never shown, in the agenda, the pack or the
  meeting kiosk.
- **Fixed: transferring a business service blanked the page** after the
  transfer had succeeded.
- **Fixed: an ⓘ could sit far from the title it explains**, or wrap under it,
  on the risk page's cards, a supplier's assurance and narrow table columns.
- **The README** describes what CIRKS does differently, with an example from
  the training data.

## v1.0.4

Supplier assurance that asks each supplier only for what a supplier can give,
CIRKS offered as the security solution for the objectives it delivers, an
unattended install, and a fix for a fault that could leave a newly loaded
organisation stuck.

**To upgrade:** `git pull`, then `docker compose up -d --build`. One migration
(0160) runs on start, and CIRKS backs up the database before applying it. If
you loaded an organisation with `db/import.js` on an earlier release and saving
has been slow since, see the first row of *Troubleshooting* in the install
guide: one command fixes it.

- **CIRKS as a security solution.** CIRKS itself delivers some control
  objectives: GV.SC-04 (*suppliers are known and prioritized*) is met by its
  supplier register, ID.RA-04 and ID.RA-05 by its risk register, and so on, 11
  NIST CSF objectives in all. The page of each such objective now says so, with
  what in CIRKS does the work, and offers *Use CIRKS for this objective*.
  Nothing is chosen for you: the first choice creates the CIRKS security
  solution, and the Statement of Applicability still says whether the objective
  is implemented.

- **Supplier assurance: the objectives that are ours.** An objective delivered
  once for the whole organisation, such as GV.SC-04 (*suppliers are known and
  prioritized*), is now met on every supplier relationship by our own control
  when the Statement of Applicability says it is implemented. It is no longer
  asked of each supplier, and it no longer counts towards a supplier's finding;
  each relationship lists them apart, with how they stand and the security
  solution that delivers them.
- **Recording a supplier's evidence is quicker.** A supplier assurance finding
  opens the supplier at that relationship, with its assurance open, and each
  unmet control objective has its own *Record evidence* button.

- **Loading an organisation no longer leaves CIRKS stuck.** `db/import.js` now
  brings the security record up to date before it finishes. It left that to the
  application, whose first attempt after a large load could take longer than
  the application's 15-second database time limit: it was cancelled, nothing was
  saved, and every later attempt was cancelled the same way. Every save then
  took about 15 seconds, and the *Findings* page and meeting agendas failed. An
  instance loaded before this release: see the first row of *Troubleshooting*
  in the install guide.
- **Unattended install.** `deploy/install.sh` installs CIRKS with nobody at the
  keyboard: the guide's Parts 1 and 2, then a Misty Isles training instance
  (`--training`) or the first administrator of an empty one (`--empty`), with
  the password passed in. It runs the guide's own commands, copied word for
  word, and CI fails if the two ever differ.
- **A training VM from a cloud-init file,**
  `deploy/cloud-init/cirks-training.yaml`, for Multipass, LXD, a cloud provider
  or any hypervisor that takes cloud-init. The administrator's password is
  random and kept in a file only the VM's user can read.
- **The install guide is tested on every change to it:** CI installs CIRKS
  with the script on new Ubuntu machines, x86_64 and arm64, for both a training
  instance and an empty one, checks that Docker installed as a snap is refused,
  and every week builds training VMs from the cloud-init file on Ubuntu 24.04
  and 26.04.
- Install guide: 2.3 waits until the application is healthy before reading its
  log, and 1.1's snap check no longer exits with an error when there is no snap.
  Suggested by the first external tester.

## v1.0.3

A security release: the runtime, the database and the web server move to
patched releases, and the images now name exact versions so an upgrade always
fetches them. No schema change.

**To upgrade:** back up first (`deploy/backup.sh`, see *Back up* in the install
guide), then `git pull` and `docker compose up -d --build`. CIRKS backs itself
up only before a schema change, and this release has none. The database
container restarts on PostgreSQL 17.11; a minor release changes no data
format. If you have never
rebuilt since installing, this is the upgrade that matters: until now the image
tags were floating (`postgres:17`, `caddy:2`, `node:20`), and Docker never
fetches a tag it already has, so an instance kept the releases it was first
installed with.

- **Node.js 24.22.1** (was 20). Node.js 20 reached end of life on 2026-04-30,
  so the Node.js security release of 2026-10-21 — four high-severity issues,
  among them remote code execution in the Brotli decoder and TLS hostname
  checks — has no fix for it. CIRKS does not decode Brotli request bodies and
  makes no outbound connections, so none of the high-severity issues is known
  to reach it; it moves because version 20 will receive no fixes at all.
- **PostgreSQL 17.11.** Fixes some 25 issues, many rated 8.8, among them code
  execution in the server (`to_char`, regular expressions, cursors) and in the
  `pg_dump` and `psql` clients that the application image carries. The build
  refuses an older client.
- **Caddy 2.11.7.** 2.11.6 fixed a request reaching the wrong upstream when
  `forward_auth` is used, which CIRKS does not use; 2.11.7 fixes 2.11.6's
  regressions.
- **`ip-address` 10.7.4** (GHSA-rxp7-6hxx-x8q5, moderate), used by the sign-in
  rate limiter to read client addresses: a long crafted IPv6 address could
  stall the server.
- `make bundle` (the air-gapped install) carries the database image that
  `docker-compose.yml` names; it saved `postgres:17` by name.

## v1.0.2

Fixes from the first external tester's install, and a dependency update. No
schema change.

- **One password rule everywhere: at least 12 characters, at most 72 bytes.**
  The command-line tools already asked for 12, but *Account Management* and the
  admin API accepted 8, and the importer checked nothing. A password over 72
  bytes is now refused: bcrypt ignores everything after the first 72 bytes, so
  until now the API accepted up to 128 characters and anything past the 72nd
  byte made no difference. Accented and other non-English letters count as two
  bytes or more. Passwords already set keep working until they are next
  changed.
- **Install guide:**
  - 1.1 checks for Docker installed as a snap, which stops the application
    container starting (`exec /usr/local/bin/cirks-entrypoint: operation not
    permitted`), and says how to swap it for the apt package. The troubleshooting
    table names the error. curl comes from apt too.
  - 2.1 makes the secrets only once. Running it again used to replace `.env` and
    its secrets, and on a CIRKS that has started the new database password no
    longer matches the database.
  - The hosts-file and `COMPOSE_FILE` lines are no longer added twice when a
    block is run again.
  - A copy of `.env` is saved after 2.3, once the file is complete, not in 2.1.
  - A training VM can use its own browser; the certificate steps cover Firefox.
  - 3B.1 states the password rule, and the 3B.4 dry run takes the real starting
    password.
  - Ubuntu 26.04 LTS on x86_64 is listed among the tested installs.
- **Dependency update:** the frontend's `follow-redirects` 1.16.1, for
  GHSA-q3jh-wrc6-jgq8 and GHSA-8r9p-f939-6h3c (credential headers kept across a
  cross-origin redirect). axios uses it only under Node.js, not in the browser,
  so CIRKS was not exposed; the update keeps the dependency audit clean.

Thanks to the first external tester for a careful install report.

## v1.0.1

- The CIRKS logo on the sign-in screen, in the README and as the browser-tab
  icon, recoloured to match CIRKS's dark theme.
- The documentation site's home page links to every guide again.

## v1.0.0

The first public release.

**Risk derived from what you record, not typed in as opinion**

- **Impact** comes from information assets, rated against your impact tables.
  A system's impact is the highest of the assets it holds, and a business
  service's follows from its systems.
- **Probability** comes from the controls that counter each threat on each
  system, using only the controls actually in place there.
- **Target risk** is derived from the security actions you have committed to,
  not set by hand.

**Security architecture and controls**

- A control objective's status on a system follows the security solution that
  delivers it: when the solution's parts are working, the objective is met.
- Systems architecture template, security pattern triggers and system
  architecture patterns, so that a new system starts with the security it
  should have.
- Statement of Applicability, with scopes, findings and approved, frozen
  versions. The NIST CSF 2.0 catalogue is included. Organisations can load
  their own licensed copy of other standards.

**Governance**

- Validation of risks by the CISO, security actions built from the gap,
  time-limited risk exceptions, and assurance findings that can be acted on or
  accepted.
- Security Working Group meetings: agenda, attendance, decisions, and minutes
  that cannot be changed once issued.
- Suppliers, their relationships and assurance evidence.
- Role-based access with department scoping, and an audit trail.

**Installing and running**

- Docker install with HTTPS, guided step by step from an empty Ubuntu machine.
- Misty Isles Government, a fictional organisation with a year of risk
  management, for training and demonstrations.
- An organisation capture workbook for loading your own organisation.
- Backup and restore onto a wiped machine, documented and tested.

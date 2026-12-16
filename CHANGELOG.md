# Changelog

All notable changes to this project are documented in this file.

## [1.0.74] - 2026-12-16

### What's Fixed
- **Qualified lists** - The prompter returns repeated qualified names separated by spaces, as in `STRJRNPF FILE(QGPL/IBMIRD COZTEST/COZZITEST) JRN(NOJOURN)`. Repeated and nested ELEM groups retain their parentheses.
- **Implicit defaults** - Prompting `CRTPGM` preserves unqualified entries such as `&EXTRA` and omits untouched defaults such as `BNDDIR(*NONE)`. Explicit defaults remain in the command.
- **CL formatting** - Line wrapping keeps qualified names such as `&OBJLIB/&CLMOD` together across continuation lines.

## [1.0.73] - 2026-12-16

### What's Fixed
- **Cleared parameters** - Cutting a supplied value or replacing it with spaces restores the parameter default and omits the keyword from the command preview and returned command. Clearing `CMPDTA(DO)` on `MONMSG` now removes it even when submitting directly from that field.
- **Explicit defaults** - A default value supplied in the original command or entered explicitly in the prompt is retained. Untouched defaults remain omitted.

## [1.0.72] - 2026-12-03

### What's Fixed
- **Qualified lists without a parent default** - Multi-instance qualified parameters without a parent-level default, such as `FILE` on `STRJRNPF`, no longer throw while building the command. The command preview updates and Enter submits the prompted command as expected.

## [1.0.71] - 2026-12-02

### What's Fixed
- **Repeated host component installation attempts** - CL Prompter now remembers its host SQL UDTF check and installation attempts for each extension version, including failed attempts. Reopening VS Code or reconnecting no longer repeatedly uploads and compiles missing components, preventing repeated compiler listings (spooled files) on hosts without the required IBM i compilers. A new CL Prompter version permits a fresh check and installation attempt. Attempt records are local to each developer's VS Code storage and are scoped to the host, user, port, target library, and component. Failed components remain unavailable; they are not treated as installed.

### What's New
- **Retry Host Component Installation** - After installing the required IBM i C/C++ or RPG compiler, correcting permissions, or restoring host objects, connect to your IBM i host and open the Command Palette with **Cmd+Shift+P** on Mac or **Ctrl+Shift+P** on Windows. Run **CL Prompter: Retry Host Component Installation**. This clears the current target's attempt records and immediately checks all managed components, installing only missing or outdated ones. Results appear in a notification and the CL Prompter output. Other hosts and target libraries are unaffected.

## [1.0.70] - 2026-11-30
-**Version Bump** - No code changes. Removed FIELD_LIST UDTF from installer now that it is shipped with the VSCODE-RPGLE extension.


## [1.0.69] - 2026-11-27

### What's New
- **Code for IBM i integration** - CL Prompter now registers itself with Code for IBM i's command prompter API. A `?` library list command (for example `?CHGLIBL`) in a connection profile now opens the full CL Prompter form instead of a plain input box. Cancelling the prompt runs nothing. Older Code for IBM i versions without the API are unaffected.

## [1.0.68] - 2026-11-25

### What's Fixed
- Required child values in ELEM parameters are now validated for every materialized instance when that tuple is used. Optional blank tuples remain optional, and parent-level or first-ELEM SNGVAL values continue to stand alone without requiring later ELEM values.

## [1.0.67] - 2026-11-04

### What's New
- **CL prompter choice text** — The `Choice text` in the command definition (e.g. `Name, *LIBL, *CURLIB`, `*NO, *YES`, `Name, generic*, *FIRST, *ALL`) now appears to the right of each parameter, matching the 5250 prompter's right-hand column. It shows on plain inputs, dropdowns, and text areas, and also serves as the field's placeholder when no value is present. Fields that already carry a constraint hint or validation message in that spot keep those instead. Fields with no `Choice text` show nothing, exactly as on the 5250.
- **Prompter reads more of the CL command definition XML** — Following an audit against the QCDRCMDD API and DTD, the prompter now consumes attributes it previously ignored:
  - `ChoicePgm, PmtOvrPgm, and others` — on in plan to be implemented in a future release.
  - Keyword-referenced constraints are now enforced live: `RelKwd` (a value must satisfy a relational operator against another parameter's current value, e.g. `MAX >= MIN`) and `RangeMinKwd`/`RangeMaxKwd` (a range whose bounds come from other parameters), with matching constraint hints to the right of the field.
  - `Expr=YES` parameters no longer trip name/type validation on parenthesized or operator-bearing expression values.

### What's Fixed
- Prompter `PmtCtl`/`Dep` conditions with `NbrTrueRel="ALL"` were evaluated as "at least one condition true"; they now correctly require *every* condition to hold.
- `PmtCtlCond` prompt-control conditions using `SPCFD`/`UNSPCFD` with no comparison value (legal per IBM's DTD) were silently dropped, so some parameters never showed/hid; they are now honored.
- The command-level `MaxPos` attribute is now passed through to the prompter's positional-parameter handling on every form load path.

## [1.0.66] - 2026-11-04

### What's New
- **Format CL (selection)** — A new editor context-menu command formats the CL commands in the current selection. With no selection, it formats the CL command under the caret (including `+`/`-` continuations). The context menu now offers **Format CL (selection)** and **Format CL (file)**.

### What's Fixed
- Formatter dropped bare positional parameter values (e.g. `DLTF SVHDR`, `MONMSG CPF0000`) — the value was silently removed, leaving just `DLTF`. Bare-word and parenthesized positional values are now preserved.
- Formatter leaked internal `__POS1(...)` markers into output when case-conversion was active.
- Formatter removed parentheses around positional values and parenthesized expressions, producing invalid statements (e.g. `IF (&A = '1') GOTO ENDPGM` became `IF &A = '1' GOTO ENDPGM`; `MONMSG (CPF0000 CPF9999)` became `MONMSG CPF0000 CPF9999`). Parentheses are now preserved.
- Prompter dropped the contents of a `*CMD`/`*CMDSTR` positional parameter's nested command. For example:`IF (&TEST *EQ &TRUE) CLRPFM FILE(EDIT)` now populates THEN with the full `CLRPFM FILE(EDIT)` instead of just `CLRPFM`. Applies to IF/ELSE THEN and MONMSG EXEC.
- Prompter's "exactly N characters" (Full=YES) and name/length validations no longer fire on CL expressions (built-in functions like `%SST(...)`/`%SUBSTRING(...)`, or expressions combining a variable with an operator like `'Q' *TCAT &LIB`, `&Y > 100`), which IBM i evaluates at runtime.
- Prompter's Full=YES length check counted the surrounding quotes of a quoted value, so `'HelloWorld'` failed `Len=10`. The check now measures content length (quotes removed, escaped `''` counted as one).
- Character (CHAR and other non-NAME) parameter values such as `5733WQX` or `04747B` were incorrectly quoted (e.g. `PRDID('5733WQX')`) because they were held to the CL "valid name" leading-letter rule. Non-NAME-typed values with no delimiter characters are now returned unquoted.
- Dependency-constraint error messages named only the count ("exactly 1 of 1 conditions must hold"). They now describe the actual condition, e.g. `(CPD0141): exactly 1 of 1 must be met (AMOUNT > B)`.

## [1.0.65] - 2026-11-03

### What's New
- **Run CL source statements in Command Entry** — A new editor context-menu submenu, **Run in Command Entry**, appears for CL source editors (`clle`, `clp`, `cl`). It offers **Run Selected** (runs the selection expanded to whole-statement boundaries, or the statement at the cursor when nothing is selected) and **Run All** (the entire source file). Statements run sequentially in Command Entry exactly as if typed in, and are logged to the Command/Message Log and history per your existing settings. If a statement fails, a notification offers **Retry** / **Ignore** / **Ignore All** / **Stop** and stays until you answer it. Program-only commands (`PGM`, `ENDPGM`, `DCL`, `DCLF`, `MONMSG`, `CHGVAR`, `SNDPGMMSG`, and `RTV*`) are skipped with a notice since they cannot run outside a compiled CL program. Running `GOTO <label>` / `GOTO CMDLBL(<label>)` (including `MONMSG ... EXEC(GOTO <label>)`) jumps the editor to that label instead of sending it to the server.
- **CL variable prompting** — When running commands from a source file, each `&variable` in the command prompts for a value (title shows the variable, e.g. `CL Variable &TESTFILE`). Values substitute into the command before it runs; add quotes for character values where needed. A variable used multiple times (any casing) prompts once. Control with the `clPrompter.cmdEntryPromptForVariables` setting (default on).

### What's Fixed
- Command Entry now only posts the SQL job status refresh when the job ID or identity actually changes, avoiding redundant status updates.

## [1.0.64] - 2026-10-30

### Documentation
- **Breaking API change (shipped in v1.0.48, documented now)**: The `CLPrompter()` function exported to other extensions resolves with `Promise<CLPrompterResult>` (`{ command: string; action: 'submit' | 'cancel' | 'error' }`) instead of `Promise<string | null>`. The `CLPrompter()` method was not removed; only the resolved value changed. On `cancel` and `error`, `result.command` contains the original command, so the minimal migration is `command = (await CLPrompter(command)).command`. Reported in issue #22.
- Updated CLPROMPTER_API.md: all signatures, type declarations, and examples now reflect `CLPrompterResult`, and a "Migrating from v1.x API" section was added.

## [1.0.63] - 2026-10-23

### What's Fixed
- Fixed CL prompter ELEM/QUAL return assembly so prompted values now behave closer to IBM i green-screen prompting: values supplied in the original command or explicitly touched are retained (including defaults), untouched trailing defaults are not force-emitted, and cases such as `TOPGMQ(*SAME)` no longer expand to `TOPGMQ(*SAME (* *NONE *NONE))` unless those trailing ELEM fields were actually changed.
- Fixed prompt-input parsing so spacing inside quoted literals is preserved when opening and returning from the prompter (including embedded blanks and quote-like/comment-like text inside the literal), rather than being collapsed by outside-quote whitespace normalization.
- Fixed prompter with qualified names in some cases would prevent the prompter from returning via Enter key.
- Prompter enhancements and bug fixes.
- New command preview in the Prompter that shows the command as it would appear once returned to the caller.

## [1.0.60] - 2026-10-22

### What's Fixed
- Component install flow no longer does redundant source-file verification or per-component CRTLIB, and now updates only the installed component's cached version entry instead of invalidating the full managed UDTF cache.

- Managed host components are no longer potentially re-installed or re-updated on each activation/connection; install/update now runs only when the remote state indicates a component is missing or out of date.
- Component update diagnostics in the CL Prompter output channel are now clearer during remote checks. The check result now reports `state=UpToDate` instead of `status=Installed` when a component is already present and no rebuild is needed.
- Removed deprecated `ComponentState` type usage in the component checker implementation and switched to the secure status type shape.

## [1.0.58] - 2026-10-11

### What's Fixed
- The `OBJ_ATTR` table function was improved.
- The SQL result-set columns for `DATE` fields were not right-aligned. This has been corrected.

## [1.0.56] - 2026-10-09

### What's Fixed

- When resizing a result-set column for SQL run via Command Entry, if the mouse leaves the VS Code editor window, mouse movements continue to be tracked so it can be released "off screen" even when outside that window.
- Added a new `OBJ_ATTR` UDTF to obtain object or file/member attributes. This is for the Code for IBM i extension and is included here for completeness only.
- The CL Prompter now supports using the arrow keys in parameter input fields to move between predefined parameter options.

## [1.0.55] - 2026-10-05

### What's New

- Command Entry UI improvements.
- Command Entry code snippets UI improvements.
- New SQL job timers appear when running to indicate the job and how long it has been running.
- They auto-vanish when finished, so you may see a quick flash for fast commands.

## [1.0.54] - 2026-10-03

### What's New
- Added a new `JOB_LIBL` SQL function (referred to as a "component" in Code for IBM i terminology). This library-list UDTF returns the library list similar to the system-supplied `LIBRARY_LIST_INFO` view, but it accepts a 3-part qualified job identifier so CL Prompter and Command Entry can retrieve the correct library list for the target job.
- For the small number of IBM i shops that do not install the C and C++ compilers, future components may be written in RPG IV instead of C/C++ when practical. Installing the C/C++ compilers is still recommended because they are included at no extra cost, unless company security policy prohibits them.
- Centralized the component update process before pushing new components to the host server.
- Aligned the implementation with the Code for IBM i component architecture.

## [1.0.53] - 2026-10-01

### What's New
- Added a generic, extensible registration hook for the CL Prompter so other integrations can supply a custom command-prompt handler without hard-coding extension IDs. The built-in CL Prompter continues to work normally, and the extension retains a safe fallback when no custom handler is registered.
- Added a consistent interface to invoke the CL Prompter from anywhere via the Code for IBM i extension API layer.
- All SQL UDTF names used by this extension have been renamed consistently. We now incorporate an embedded underscore (`_`) character in the name to help make the names more consistent and unique.
- All SQL UDTFs have had a version bump to ensure they are re-uploaded and created on your host IBM i server.
- Command Entry now allows users to use Shift+Enter to go to a new line. Linefeeds are translated to blanks when the statement is assembled.

## [1.0.52] - 2026-09-30

### What's Improved
- CL commands run from Command Entry that enter MSGW (inquiry message wait) can now be handled directly in the extension.
- MSGW checks can be run on demand from the job ID context menu, or automatically while any command is running.
- Added new automatic MSGW check settings:
  - `clPrompter.cmdEntryAutoMsgwCheckEnabled` (default: true)
  - `clPrompter.cmdEntryAutoMsgwCheckSeconds` (default: 30)
  - When the interval is 0 or less, automatic checks are disabled.
- Added a new helper SQL function, `JOB_ATTR()`, implemented as an RPG IV SQL UDTF. It returns current job status plus the inquiry message key and message queue information used for MSGW handling.
- MSGW prompt context is now richer by resolving the inquiry message from `MESSAGE_QUEUE_INFO`, so reply prompts include message ID and message text.
- Command Entry output is cleaner during normal use by suppressing routine non-actionable diagnostics, while detailed traces remain available through `clPrompter.cmdEntryDebugLogging`.
- CL Prompter handling was improved to reduce failures when a command does not exist or when the user lacks sufficient authority.
- CL Command message log has some minor UI enhancements.

## [1.0.49] - 2026-09-28

### What's Improved
- The Command Entry input panel and the SQL Job Settings configuration panel text areas override VSCODE's default copy/cut/paste behavior for the "cut" operations to make it feel more natural.
- The SQL Job Settings panel now includes a LOB threshold setting, defaulting to 32767 bytes, so larger LOBs can be fetched in pieces to reduce peak memory use and potentially reduce host server processing.

### What's Fixed
- Saving Command Entry connection settings now clears the dirty-state flag so Exit no longer keeps asking about unsaved changes after a successful Save.

### What's Changed
- The layout of the Connection Settings (for Command Entry) have bee redsigned and made much more intuitive and better organized.
- On fresh VS Code startup, Command Entry no longer force-highlights and expands the most recent historical log entry; once a new command runs in-session, the newest entry is again kept expanded and highlighted as before.

## [1.0.48] - 2026-09-26

### What's New
- The Cmd Entry Code Snippets editor is now available. Right-click any snippet entry to edit it. Shipped snippets are refreshed when a new release is installed, so save your customized version with a different name, or save it to a Group named `User`, because those are not overlaid during extension updates.
- The CHGLIBL and CHGCURLIB commands no longer appear in Command Entry until after returning from the prompter.
- The command prompter launched from Command Entry now respects the CL Formatting settings the user has already established. Settings such as converting the command name or parameter keywords to upper or lower case are now honored.
- All functions now use the verification signature test required for CodeFori extensions.
- The FIELD_LIST UDTF is now included, although it is not currently used by this extension.
- Reminder: the C/C++ compilers must be installed to compile the shipped/included SQL functions initially.


## [1.0.47] - 2026-09-25

### What's New
- Command entry now processing the CHGLIBL and CHGCURLIB commands by pre-filing them, when prompted with the current library list and current library. This occurs if no parameters are specified for the LIBL and/or CURLIB parameter.


## [1.0.46] - 2026-09-25

### What's Fixed
- Generic command lookup (for example, if you type something like `rtv*` into Command entry) now ignores the F4=Prompt key if the command is a generic name.
- Startup is now more streamlined.
- SQL job support (i.e. Mapepire job management) has been improved to use Pool Jobs in some situations.
- The Command Entry job connection settings (not the codefori connection) panel layout has been improved.

## [1.0.45] - 2026-09-22

### What's Improved
- Command Entry Connection Settings now presents Mapepire mode status more clearly at the top of the panel:
  - `Mapepire Server mode detected.`
  - `Mapepire single-user mode detected.`
- You can now dynamically switch between a Private SQL job for command entry use and the C4i shared SQL job, regardless of Mapepire mode. If the `Shared C4I SQL Job` is selected, then Command Entry commands are routed through that shared C4i job.
- Mapepire single-user mode no longer limts Command Entry from using its own private SQL job to run CL commands and SQL statements. You can now select `Private SQL Job` for CL Command Entry even when `single-user mode` is detected. Note that in most cases a 2nd JVM may be started in this scenario, while that private job is initializing.

- Connection identity details now appear directly beneath the panel header status area for faster orientation.
- SQL Job Topology wording was refined to reduce ambiguity:
  - `Shared SQL Job` is now labeled `Shared C4i SQL job`.
  - `Cmd Entry Private Job` is now labeled `Cmd Entry SQL Job`.
  - `SQL Pool Job` is now labeled `Cmd Entry SQL Pool Job(s)`.
- SQL Job Topology is now collapsible (collapsed by default), making the settings page easier to use when many SQL pool jobs are listed.
- Shared/Private SQL job selector visuals were refined.
- SQL job topology joblog id can be clicked on to open the job's joblog.

### What's Fixed
- Reduced noisy Command Entry diagnostic output by removing non-essential mode-switch, wildcard-lookup, and other SQL-job-display trace logging.

### What's New
- A new Command Entry setting `cmdEntryAutoSwitchOnStartup` can be use to cause the CL Command Entry panel to appear (reveal itself) after it is initialized. Normally the Panel row stays on whatever panel tab you are currently viewing, such as Terminal or Debug Console. When `clPrompter.cmdEntryAutoSwitchOnStartup` is `true` Command Entry is revealed after it is rendered. This is shipped as `false` by default.

## [1.0.44] - 2026-09-21

### What's New
- Command Entry now includes a `Cancel Request` menu option for long-running commands or SQL statements. This submits a call to the `CANCEL_SQL` stored procedure using the job ID of the active private SQL job. In most cases, the request is canceled as expected. If control is not returned within 120 seconds, a prompt asks whether to continue waiting or to end the cancel request.
- Status messages now appear in different colors based on their purpose and intent. Most remain unchanged from previous behavior.
- Some log entries and message text were updated or clarified.

Note: The new `Cancel Request` feature is available only when:
- Mapepire is running in Server Mode
- Private SQL Job is enabled for the Command Entry panel

Users who continue to use Mapeire in so called "single-user" mode, or choose to have Command Entry use the original shared `Code for IBM i` job, do not have access to this new `cancel request` feature.

## [1.0.43] - 2026-09-20

### What's Fixed
- Restored the SQL Results Copy/Save toolbar icons by ensuring required codicon assets are included in packaged builds.

## [1.0.42] - 2026-09-20

### What's New
- The Command Entry toolbar has been redesigned and split between the Command Entry panel title bar and the original toolbar to reduce clutter and make actions easier to access.
- When SQL is run in Command Entry, result-set data can now be copied to the clipboard or pasted into the Command Entry input area. This is useful when a result contains an executable SQL statement. For example, the updated spooled file list now includes a new column with an SQL statement for reading a spooled file entry. By right-clicking the cell and selecting Copy to Command Entry, that SQL statement is copied to the Command Entry input panel and can be run immediately, making it easier to find and view a spooled file. Note: we still use the legacy, slower IBM `SYSTOOLS.SPOOLED_FILE_DATA` approach for viewing spooled files. Providing alternate options for this feature is a future objective.
- The Code Snippets tree view no longer auto-collapses or auto-expands.
  - Clicking the title no longer triggers collapse/expand.
  - Clicking the reveal triangle still does.
  - Snippet ordering is now more intuitive.
- New copy/save buttons appear above the SQL resulset data (on the right) to allow you to copy the results to the clipboard or save it as a file.
  - Serveral copy/save format choices are supports, including delimited, JSON, and MD (markdown) formats.
  - On the currently downloaded portion of the resulset is saved or copied. So if the entire set is desired, use the Load All button to get everything for those larger resultSets.
- New Command Entry SQL Job startup script and log is available so you can run specific SQL or CL commands when initially connecting Command Entry to the host SQL job.
  - Note this only runs for the dedicated/private SQL Job setting, and does not run when you use the shared SQL job option.
  - Startup script entries use a semicolon-terminated statement model, with explicit `SQL:` and `CL:` prefixes supported for clarity. The default is `CL:` when not specified, expect when the statement is `SET`, `VALUES` or `SELECT` in that case `SQL:` is assumed.
- Added `true autocommit` to command entry SQL Job settings configuration panel.
- Restructured command entry SQL job settings configuration panel.
- Updated helptext

### What's Fixed
- Performance fixes and improvements.
- Reduced development/debug logging.
- The Command Entry Code Snippets tree no longer auto-expands when the title is clicked.
- Refined localization safety in Command Entry so user-facing labels and notices remain translatable while IBM i command syntax, SQL statements, and object names such as `*LIBL`, `*NONE`, and `QGPL` stay literal and operationally correct.

## [1.0.39] - 2026-09-17

### What's Fixed
- Bug fixes and enhancements to the Cmd Entry Code Snippets tree.
- Bug fixes and ehhancements to logging Code Snippets only when an error occurs.
- Command Entry SQL Job connection panel now includes library list curlib.

## [1.0.37] - 2026-09-16

### What's Improved
- Command Entry got a clearer connection settings experience and better handling for shared vs private SQL job behavior.
- Initial SCHEMA and PATH settings are now easier to apply and persist more consistently for the active SQL job.
- Command Entry menu and status messaging were refined for clearer job-state and action feedback.
- SQL log and history management were cleaned up to reduce confusion and make clearing actions more predictable.

### What's Fixed
- Fixed the Apply Now flow so SCHEMA and PATH overrides work reliably together without conflicting behavior.
- Tightened session context validation so invalid schema/path inputs are caught before they are applied.
- Improved the default startup and reconnect flow around the active private SQL job so behavior is more consistent.

## [1.0.36] - 2026-09-15

### What's Improved
- Command Entry startup visibility was refined so it no longer appears on cold startup when no IBM i connection is in use, while still appearing promptly once an IBM i connection is established.
- Help text for Command Entry was refreshed for grammar, clarity, and current behavior.

### What's Fixed
- Restored dedicated/private SQL job auto-initialization on connection so distinct job mode works correctly after reconnect and startup transitions.
- Corrected shared-job status marker behavior so the trailing `*` appears correctly when Command Entry is using the shared Code for IBM i SQL job.
- Added a dedicated `Clear SQL Log Entries` action for Command Log entries, separate from SQL history clearing.
- Removed the obsolete `X` clear button from the multiline Command Entry input.
- Updated Command Entry menu wording and localization coverage, including `Clear All Log Messages` and other menu labels.
- Updated Command Entry input placeholder text to `Enter CL command or SQL statement`.

## [1.0.35] - 2026-09-14

### What's Improved
- Command Entry resultset paging via the `>` and `<` buttons now works the way you would expect.
- the time to run the sql statement on Command Entry is returned.
- The buttons, including the reveal SQL have been made more user friendly.


## [1.0.34] - 2026-09-14

### What's Improved
- Command Entry SQL result retrieval through the Mapepire interface was refined for better accuracy and efficiency, including improved continuation-aware result handling.
- Added foundational alignment for an upcoming Code for IBM i Connection Settings enhancement so SQL run from Command Entry and Code Snippets can surface better result-set column headings.
- Users can no click-to-sort or click-to-resize columns in SQL results run from Command Entry or Code Snippets.

### What's Fixed
- Fixed dependency validation between parameters by normalizing IBM i hex blank literals used in `DEP` comparisons (for example `X'40...'`). This prevents false "one required but not both" errors when only one value is specified.
- Improved PMTCTL conditional prompting responsiveness by re-evaluating prompt-control visibility during typing and value changes, not only on blur. Parameters controlled by PMTCTL now appear or hide immediately as controlling values are edited.
- Corrected prompter comment-field behavior so comments are shown only in intended prompting contexts and remain hidden by default in all other contexts.

## [1.0.33] - 2026-09-13

### What's New
- Command Entry now supports command selection from wildcard input, including generic command names `dsp*` or the IBM i style `GO CMD...`.
- Wildcard command lookup (`WRK*`, `DSP*`, or `GO CMD...`) resolves command names using `QSYS2.OBJECT_STATISTICS` in the active routed SQL job context. This applies to wildcard selection only; normal CL command execution routing is unchanged.

### What's Fixed
- Dismissing the command picker now restores focus to the command entry input.
- `GO CMDWRK*` behaves like `GO CMDWRK` by normalizing (ignoring) the trailing asterisk before lookup.
- After an SQL statement is run, the keyboard focus returns to the Command Entry input textarea.
- Activating or re-focusing the CL Command Entry panel now places keyboard focus in the Command Entry input textarea.

## [1.0.31] - 2026-09-11

### What's Improved
- SQL result paging in the Command Entry result viewer is now more stable and predictable during repeated next/previous page navigation.
- The SQL result viewer now keeps table headers visible while scrolling and improves general readability of large result sets.
- NULL values in SQL results are easier to see with a subtle background highlight.
- Code Snippet toolbar actions were simplified for safer use: Add/Edit/Delete are grouped under a More Actions menu, so run actions are less likely to be clicked by mistake.

### What's Fixed
- SQL statements entered in Command Entry now handle row paging more reliably across different query shapes.
- SQL statement checking before execution is more tolerant in environments where prepare-only checks are restricted.

## [1.0.30] - 2026-09-10

### What's Fixed
- Minor syntax fixes and improvements to the shipped Code Snippets
- Rendering table (result set view for SQL statements) is improved.

## [1.0.28] - 2026-09-10

### What's Fixed
- nls updates and improvements.
- Added French to nls support.
- Added Italian to nls support.
- Made the phrasing of the `private sql job` to be more consistent.

## [1.0.27] - 2026-09-09

### What's New
- Shipped Code Snippets are now refreshed on first use after an extension update. This means that the built-in snippets are refreshed without disturbing user-created snippets.
- Added VS Code NLS support for the CL Prompter text that ships with the extension, so the built-in labels, prompts, and messages now live in locale files instead of being hard-coded in the source.
- The default English text is now kept in a single bundle, which makes it easier to swap in translated text later without changing the command logic.

## [1.0.26] - 2026-09-09

### What's New
- Readme.md documentation updates for the Command Entry panel.
- New colors for CL and SQL statement logging
- New setting option names for most `cmdEntry` settings. Therefore your custom changes may revert after updating
- CL commands recording to the Command History now has an option that allows you to turn that feature off
- SQL and Code Snippets recording to the history and log now have options for controlling that recording behavior
- Clearing Command Entry Log at startup is not connection-centric.

## [1.0.25] - 2026-09-08

### What's New

- **Shared SQL Job (definition)**: "Shared SQL Job" means Command Entry uses the same existing SQL job that Code for IBM i is already using on the host, instead of starting its own private SQL job.
- **Private SQL Job (definition)**: "Private SQL Job" means Command Entry uses its own host SQL job and not the one Code for IBM i is using. In this mode of operations, users can run CL commands independent of the Code for IBM i job so things like CHGLIBL, ADDLIBLE, OVRDBF etc, can be run without impacting the original Code for IBM i job. It also means the `Reconnect to server` menu option is enabled and is similar to that option in IBM ACS--it reinitalizes the current job or starts a new one if the current job cannot be easily reinitialized.
- **Connection-scoped SQL job mode**: Command Entry now saves **Use Shared SQL Job** vs **Use Private SQL Job** per IBM i connection and retains that choice on future reconnects.
- **Simpler mode switching from menu**: The easiest switching path is now the Command Entry `...` menu options:
  - `Use Shared SQL Job`
  - `Use Private SQL Job`
- **Shared-SQL Job mode** visual cue in status: The status SQL job ID now shows a trailing `*` when Command Entry is using the shared SQL job.

### What's Fixed

- **Private mode switch persistence failure**: Fixed a method-binding issue that could fail with `Cannot read properties of undefined (reading 'getConnectionSettings')` when switching SQL job mode.
- **Mode-switch job ID refresh**: Switching between shared/private now updates the displayed SQL job ID immediately, matching the same refresh path used after command execution.
- **Fallback behavior clarification and enforcement**: When Mapepire Server Mode is disabled, Command Entry correctly uses only the shared SQL job even if private mode was previously selected.
- **Command Entry logging prefix consistency**: Standardized Command Entry logs to the single prefix style `[Cmd Entry]`. Note that CL Prompter continues to use `[CLPROMPTER]` log entries.

## [1.0.24] - 2026-09-07
- Corrected a connection timing issue when in Mapapire is in non-Server mode and the "Shared SQL Job" setting for Command Entry is unchecked. It now ignores that setting in non-server mode and shares the vscode-ibmi sql job only.

### What's Fixed

## [1.0.23] - 2026-09-05

### What's Fixed

- Fixed an issue where prompting commands with complex nested lists (ELEM within ELEM), such as RTVDTAARA, could lose nested ELEM values.
- Refined dependency validation messages between parameters to make them clearer and easier to understand.
- Improved detection of unchanged parameters that use default values, which reduces erroneous validation messages.
- Added support for CL symbolic concatenation operators (`||`, `|>`, and `|<`) in addition to the word-based forms. Logical operator support was also expanded. The following now prompts and formats correctly:
```cl
 SNDPGMMSG  MSGID(CPF9898) MSGF(QCPFMSG) +
                          MSGDTA('Job' |> &JOBNAME |> 'was not +
                          found in any job queue.') MSGTYPE(*COMP)
```

## [1.0.22] - 2026-09-04

### What's New

- **SETTINGS Enhancements** the CL Prompter settings for the Command Entry panel are now named consistently with more clear setting names and related settings are grouped together.
- **SQL Job Default Changed** previously CL Command Entry shared the same IBM i host SQL Job as the Code for IBM i extension and allowed the end-user to change it so that it will use its own SQL Job, separate from the CODE for IBM i SQL Job. This default behavior has changed in this release. CL Command Entry now uses its own SQL Job by default. Users switch it back to sharing the same IBM i host SQL Job as the CODE for IBM i extension in Settings.
- The SQL Job's joblog output (displayed by double-clicking on the job name in the Command Entry panel) is now more condensed an usable.
- The CL Command Log (which appears below the input area) no longer uses a Border decoration except that first/last CL command. This provides a more compact log and makes viewing it easer.
- Running some SQL commands no longer requires the `SQL:` prefix. The `SELECT`, `VALUES` and `WITH` (SQL CTE) statements do not require the `SQL:` prefix. If you have custom CL Commands with one of those 3 names, you can still run them by using the prefix `CL:` followed by the CL command. This forces the Command Entry panel to treate those SQL command names as CL commands. For example: `CL: SELECT OPTION(*PRINT)` For SQL statements such as: `INSERT`, `UPDATE`, `MERGE` or `WITH` the `SQL:` prefix is always required. Without that prefix, Command Entry assumes any other command names are CL commands.
- Previously run CL command may no be more easily retrieved using the Arrow UP/Down keys, or using F9=Previous or F8=Next function keys.
- You can now easily expand or contract the Command Entry Log messages, using the context menu button `...` or by pressing F10.
- SQL Statements are, but default, not logged into the Command Entry log. To log them like any CL command, change the setting of the `cmdEntryLogSqlStatementsToCommandLog` setting.

### What's New

#### Executeable Code Snippets
A new toolbar button `{ }` shows you a list of pre-written (mostly) SQL statements that the CL Command Entry can run and show you the results. For example, you can easily look at your library list by clicking on `Job->Info->Library List` that appears in the drop down.

## [1.0.21] - 2026-09-03

### What's New

#### Early Experience
- **Early experience: CL Command Entry now supports SQL results**: You can now run both CL commands and SQL statements from the CL Command Entry panel and see SQL results directly in a view panel. For SQL, you can type `sql:` before the statement (example: `sql: select * from qiws.qcustcdt`). You can also just start with `SELECT` or `VALUES` and CL Prompter treats it as SQL automatically. Other SQL statements require that `SQL:` prefix.

#### CL Command Entry
- **Simpler Command Entry menu**: The `...` menu on the toolbar was cleaned up so common tasks are easier to find:
  - View or clear CL command history
    - Remove All history log entries, all SQL statements, or all CL commands from history.
  - Show more or less message detail (similar to the F10 toggle on 5250 Command Entry)
  - Reconnect Server Job (ends the current dedicated SQL job and starts a new one)
  - Cancel a running SQL request
- **Message logging is easier to control**: You can now choose how much message detail you want to see directly from the menu. This helps keep normal output cleaner while still letting you view deeper details when troubleshooting.
- **SQL row-limit settings (optional)**: You can control how many rows are returned for SQL entered in Command Entry (`sql: ...`).
  - `clPrompter.commandEntrySqlFetchLimitEnabled`: turn row limiting on/off
  - `clPrompter.commandEntrySqlFetchLimitRows`: set the maximum rows to return
  - If row limiting is off, it behaves like `*NOMAX` (return all rows)
- **Optional dedicated SQL job for Command Entry**: Command Entry can run CL and SQL in its own CLPROMPTER-managed SQL job instead of always sharing the main `Code for IBM i` job.
  - **Requires Server mode, with automatic fallback**: If Mapepire Server mode is available, dedicated mode is used. If not, Command Entry automatically uses the shared SQL job.
  - **Less contention with other work**: Command Entry activity is less likely to be delayed by other extension operations.
  - **More reliable large SQL results**: Large result sets are read in page-sized chunks, which helps avoid host single-request limits.
  - **Menu actions for dedicated mode**: When dedicated mode is active, the `...` menu includes Reconnect Server Job and Cancel SQL for Server Job.

### What's Fixed

#### SQL Result Panel
- **AUTO paging stability with variable row heights**: Paging movement in AUTO mode is now anchored to row/viewport behavior so large and wrapped rows do not drift or skip pages as often during repeated navigation.
- **AUTO button-state reliability**: First/Prev/Next/Last controls now enable/disable based on actual top/bottom scroll boundaries in AUTO mode.
- **Sorting/resizing/panel interaction polish**: SQL grid interactions were hardened so row navigation, column sorting, and sizing flows are more predictable during active paging sessions.

#### SQL Result Metadata and UX
- **Column heading metadata enrichment**: SQL result headers now resolve display headings and hover details more reliably by combining Query-result metadata with Db2 catalog enrichment.
- **Catalog enrichment source upgraded to `QSYS2.SYSCOLUMNS2`**: Column metadata fallback now reads from `SYSCOLUMNS2` and includes richer attributes for future capabilities.
- **Tooltip detail improvements**: Hover text now presents SQL-style type signatures (including numeric precision/scale spacing), column text descriptions, DDS type, and identity-column indicators when available.
- **Header rendering polish**: Stacked heading labels are now bottom-aligned and tooltip behavior is stabilized across heading-only and name-only display cases.

#### SQL Snippet Execution
- **WITH-statement recognition fixed for snippet routing**: Snippets starting with `WITH` are now consistently recognized as SQL and routed down the SQL execution path.
- **LATERAL paging-wrapper bypass**: Queries containing `LATERAL` are no longer forced through wrapper paging that could fail for valid correlated patterns; they now execute directly.

#### Logging
- **Reduced default output noise**: High-volume Command Entry diagnostics (snippet internals, route snapshots, keep-alive and Mapepire dumps) are now quiet by default.
- **New optional debug diagnostic switch**: Added `clPrompter.cmdEntryDebugLogging` to re-enable detailed tracing only when troubleshooting.

## [1.0.19] - 2026-08-25 -- Security Release

### What's New

#### CL Command Entry
- **A List of Prohibited Commands is Added**: The integrated Command Entry panel now restricts running a very small number of IBM i CL commands. Command Entry may no longer run `PWODWNSYS`, `ENDSYS`, or `ENDTCPSVR`. If these commands are detected, the function issues message CPF1038 as well as SQLSTATE 57014. Other commands may be added to this list, if they are determined to be a security risk.

### What's Fixed
- **Hover (Tooltip) Text** now appears faster and more consistently.
- **Clear command input upon start up** a bug was introduced that prevented CLPROMPTER from being able to clear the input field on the CL Command Entry panel when a Connection is first established. This has been fixed.

## [1.0.18] - 2026-08-23

### What's New

#### CL Command Entry Enhancements
- **Dedicated CL History button**: Added a subtle ellipsis button to open the command history picker directly.
- **Expanded command input**: The CL command textbox is longer by default and still resizable.
- **LIFO command history behavior**: Command recall now surfaces the most recently used commands first.
- **UX/UI polish**: Refined the command entry layout, hover text, and history controls for a cleaner VS Code-like feel.
- **Launch Control**: The CL Command Entry panel can now be launched at startup, after an IBM i connection, or on demand.
- **CMD_RUN**: A new SQL UDTF was introduced in the prior release but was not mentioned. `CMD_RUN` is uploaded to the connected IBM i server host and compiled into your Code for IBM i (`vscode-ibmi`) extension's "temp" library. This function is used by the CL Command Entry panel to run CL commands and obtain its resulting messages.

### What's Fixed

- **CL Prompter validation behavior**: Pressing Enter or clicking the Enter button now validates the prompted command before returning it. Previously, if an invalid parameter value was entered and the user pressed Enter without leaving that input field, the command was returned with the invalid value. This has been fixed.
- **F3 and F12 return paths**: F12 returns the current command string without blocking on validation errors, and F3 cancels and reverts to the original command string. This matches the behavior of the IBM i 5250 CL Command Entry display.
- **Status feedback**: Added temporary status message feedback in the status bar for F12, F3, ESC, and Cancel.

## [1.0.17] - 2026-08-22

### What's New

- **New CL Command Entry Panel**: Adds a dedicated VS Code Webview View panel (`clprompter.commandEntryView`) for running CL commands.
- **Integrated execution workflow in the CL Command Entry panel**:
  - Run CL commands through `CMD_RUN` UDTF using the existing Code for IBM i SQL runner.
  - Choose execution mode directly in the view: `*RUN` (Normal) or `*LIMIT` (Limited user).
  - Review ordered IBM i message output (message ID, severity, message type, message text, second-level message text).
  - Track elapsed execution time and outcome (`success`, `warning`, `error`) per run.
  - Interactive commands, such as `WRKOBJ`, `WRKACTJOB`, or `DSPLIBL OUTPUT(*)` do *not* show their interactive screen. It should be used for batch-style CL commands.
- **Execution log and command recall**:
  - Persistent CL Command history (stored in extension global state) for reuse across sessions.
  - Keyboard recall-history. `ArrowUp` / `ArrowDown` can be used to retrieve prior, next CL Command.
  - Click-to-recall. By clicking on an old CL command, it is copied to the input box for re-use.
  - Double-click-to-copy. By double-clicking on an old CL Command, it is copied to the Clipboard.
  - Clear button removes or clears the job log messages from the panel.
- **CL Command Entry startup visibility setting**: Added `clPrompter.showCommandEntryInPanelAtStartup` so users can choose whether this CL Command Entry is visible automatically when the extension starts.
- **Explicit VSCODE Command Palette controls for this view**: New `CLPROMPTER: Open CL Command Entry` and `CLPROMPTER: Close CL Command Entry` commands allow Users to explicitly show/hide the CL Command Entry panel on demand.
- **Prompting**: In the CL Command Entry view, users can type a CL command and invoke prompting with either classic `F4=Prompt` or the on-screen **Prompt** button. After the CL Prompter returns the completed command string to the input field, the command is staged and is **not** run automatically; execution occurs only when the user presses **Run** or `Enter`. Note that this differs from traditional IBM i 5250 Command Entry prompting behavior.

## [1.0.16] - 2026-06-20

### What's Changed

- **Diagnostic logging cleanup across runtime TypeScript**: High-volume development tracing logs were muted in the prompter/runtime code paths and routed through disabled-by-default debug wrappers (`debugLog`) where retained for future troubleshooting. This significantly reduces Extension Host log noise during normal use.
- **Targeted SQL/background trace gating**: Repetitive `external runSQL` and `warmXmlCache` informational logs are now gated behind disabled debug flags so they can be re-enabled only when needed for diagnostics.
- **Activation message retained for IBM i extension-family consistency**: The startup message `CL Prompter extension activated` is preserved.

### What's Fixed

- **Intermittent empty-parameter prompter on open/reopen**: Fixed an initialization-order race by ensuring `formData` is posted before `setLabel` in the `loadForm` message path. This prevents occasional cases where the label/comment fields appeared but command parameters did not render.
- **Save-location token backward compatibility**: Save-location expansion now supports both symbolic and legacy token formats, case-insensitively:
  - `*TMPDIR`, `*USERHOME`, `*WORKSPACE`
  - `${tmpdir}`, `${userHome}`, `${workspaceFolder}`
  This preserves existing user settings while supporting current documented values.

## [1.0.15] - 2026-06-15

### What's Fixed

- **Special value persistence in long parameters**: Fixed issue where special values (e.g., `*NONE`) selected from the dropdown for long parameters (>80 chars) that were not also required parameters (i.e, MIN(0)) were not being persisted back to the source code. The dropdown-to-textarea transfer now properly triggers change events to mark the field as touched, ensuring the value is included when rebuilding the command. Fixes [#13](https://github.com/bobcozzi/clprompter/issues/13).

- **SNGVAL handling in multi-instance parameters**: Fixed issue where SNGVAL (single value) defaults were incorrectly replicated when adding new instances via the + button for parameters with Max > 1. SNGVAL values are exclusive — if specified, they must be the only value. Now:
  - When adding new instances (idx > 0) for multi-instance parameters, SNGVAL defaults are no longer copied
  - ELEM-level SNGVAL values are properly recognized and enforced (if ELEM0 has a SNGVAL selected, other ELEMs are ignored)
  - Parent-level and ELEM-level SNGVAL semantics are both correctly implemented
  - **Input validation prevents manual entry** of SNGVAL values in secondary instances — if a user types a SNGVAL value (e.g., `*SAME`) into a secondary entry (idx > 0), whether in the text field or selected from the dropdown, the prompter displays an error message
  - **Exclusivity validation for first instance**: If a SNGVAL value (e.g., `*SAME`) is entered in the first instance while secondary instances contain values, an inline error message appears. Pressing Enter once displays the error; pressing Enter again removes the secondary instances and submits the command with only the SNGVAL value (emulating 5250 terminal behavior)
  - SNGVAL values are filtered from dropdown lists for secondary instances
  - Validation integrates with existing restricted value validation (Rstd) to provide consistent error handling

  Example: CHGLIBL's LIBL parameter has default `*SAME` as a SNGVAL. First instance can default to `*SAME`, but clicking + to add more library names starts with empty fields. The dropdown for secondary instances will not show `*SAME` as an option. If the user manually types `*SAME` into a secondary field and tabs away, they'll see an error: `*SAME must be only value for parameter`. If the user enters `*SAME` in the first field while other library names exist in secondary fields, they'll see an error on the first Enter; pressing Enter again removes the extra entries and submits with only `*SAME`.

## [1.0.12] - 2026-05-28

### What's Changed

- **Diagnostic save-location settings simplified**: The separate `...LocationPreset` settings have been removed for command XML, prompter HTML, and helptext diagnostics. Each diagnostic type now uses a single location setting (`clPrompter.savedCmdXMLFileLocation`, `clPrompter.savedPrompterHTMLFileLocation`, `clPrompter.savedCmdHelpTextFileLocation`) that accepts `${tmpdir}`, `${userHome}`, `${workspaceFolder}`, or an absolute path.

## [1.0.11] - 2026-05-24

### What's Changed

- **Debug helptext HTML save**: An optional "Save Parameter Helptext" setting has been added to save the generated helptext to a local PC file as `<cmdName>_<parmName>_Helptext.html`. This save happens only when `clPrompter.saveCmdHelpTexttoFile` is enabled (`true`). The output location defaults to the user's home directory, with the optional `${tmpdir}` also available or any user-specified location is also supported by setting it in the `clPrompter.savedCmdHelpTextFileLocation` setting.

## [1.0.10] - 2026-05-23

### What's Changed

- **Marketplace packaging hardening**: The VSIX packaging rules were tightened to exclude embedded archives (`.tgz`, `.zip`, `.gz`), PDF files, and non-runtime artifacts that can trigger Marketplace virus-scan false positives. A publish preflight check was also added to fail packaging if risky archive/binary artifacts are detected in the VSIX payload.
- **Documentation updates**: README was clarified for UDTF lifecycle behavior (install only when missing or when shipped version is newer) and to note that CL syntax checking has now been moved to the IBM `vscode-clle` extension and is now used directly by the IBM CLLE extension for CL syntax checking.

## [1.0.9] - 2026-05-22

### What's Changed

- No functional runtime changes. Version increment and repackaging to retry Microsoft Marketplace publish after a false-positive virus-scan rejection.

## [1.0.8] - 2026-05-22

### What's Fixed

- Minor bug fixes and prompter performance improvements.

## [1.0.7] - 2026-05-21

### What's Fixed

- **GUI Performance Improvements**: The prompter UI now renders more efficiently and avoids the occasional redrawing of artifacts on commands with many parameters, such as `SBMJOB` and `RUNiQRY`.
- **VS Code Marketplace AV false positive**: The embedded C++ source strings for the `CMD_HELP` and `CMD_XML` UDTFs are base64-encoded in the extension bundle. The raw C++ source (containing `#include`, `#pragma`, and IBM i system API references) could trigger Marketplace virus scanning. The source is decoded at runtime before upload to IBM i, with no functional behavior change.

## [1.0.5] - 2026-05-21

### What's New

- **Eliminated initial CL prompt lag via new `CMD_XML` UDTF**: Command definition XML is now retrieved using a new `CMD_XML` SQL table function that runs entirely on IBM i via the existing Mapepire SQL job. The previous approach called the `QCDRCMDD` API, wrote the result to a temp IFS file, then read that file back over a second round-trip — adding 5–20 seconds on the very first prompt. The UDTF returns the full XML in a single SQL result row, making initial prompts feel instantaneous.
- **Automatic `CMD_XML` UDTF installation**: On first connection, clPrompter automatically uploads, compiles, and installs the `CMD_XML` UDTF alongside the existing `CMD_HELP` UDTF. Version checking and reinstallation on update follow the same pattern as `CMD_HELP` — no manual setup required.
- **Consolidated UDTF lifecycle management**: The internal IBM i component classes for `CMD_HELP` and `CMD_XML` are now managed by a single shared base class (`UDTFChecker`) in `hostFunctions.ts`. The shared 6-step compile/install pipeline (upload C++ source, `CRTLIB`, `CRTCPPMOD`, `CRTPGM`, upload SQL DDL, `RUNSQLSTM`) is defined once; adding a new UDTF in the future requires only a small concrete subclass. The old per-UDTF checker file has been removed.
- **QCDRCMDD path retained as fallback**: The original `QCDRCMDD` + IFS file read path is preserved for environments where the Mapepire SQL runner is unavailable (`sqlRunnerAvailable()` returns false). In practice, all normal connected sessions use the fast UDTF path.

### Known Issue / Workaround

- **`vscode-clle` hover documentation blocks blocks other host request/SQL jobs**: The [vscode-clle](https://marketplace.visualstudio.com/items?itemName=IBM.vscode-clle) extension's *Display Command Documentation* feature runs IBM i's `GENCMDDOC` command whenever you hover over a CL command name in a source member. `GENCMDDOC` is routed through the shared Mapepire SQL job and takes 7 to 40+ seconds to complete. Because clPrompter's `CMD_XML` UDTF uses the same shared SQL job, any `GENCMDDOC` run that overlaps with a prompt request will block clPrompter for the full duration of that run — reproducing the appearance of a "slow first prompt" problem even though the UDTF itself is fast.

  **Temporary workaround**: Open VS Code Settings (`Cmd+,`), search for **`vscode-clle.general.displayCommandDocumentation`**, and set it to **`false`**. This prevents `GENCMDDOC` from ever running and eliminates the conflict entirely. Hover-based command help in `.clle`/`.cl` source files will no longer appear, but clPrompter's `?` parameter help (which uses the fast `CMD_HELP` UDTF) is unaffected.

  A proper fix — replacing vscode-clle's `GENCMDDOC` path with the clPrompter `CMD_HELP` UDTF — is planned as a separate pull request to the vscode-clle repository.

## [1.0.4] - 2026-05-20

### What's New

- **Improved performance of CL Parameter Help**: CL parameter help is now retrieved via a new SQL-based `CMD_HELP` UDTF that runs entirely on IBM i without starting a JVM. This replaces the previous `GENCMDDOC`-based path, which required spawning a Java Virtual Machine on every invocation and could take 5–20 seconds. The new UDTF reads help text directly from panel groups using APIs, returning results in milliseconds once installed.
- **Automatic UDTF installation**: On first connection to IBM i, clPrompter automatically uploads, compiles, and installs the `CMD_HELP` UDTF into the configured support library. Subsequent connections verify the installed version and skip reinstallation when already current. No manual setup is required.
- **New `clPrompter.udtfSupportLibrary` setting**: The default value `*TEMPLIB` causes clPrompter to install and locate its UDTFs in Code for IBM i's temporary library for your connection, which works for most users without any configuration change. You can also specify `SQLTOOLS`, `SYSTOOLS`, or any other library name.
- **`clPrompter.parmHelpText` setting**: Choose between the new `CMD_HELP UDTF` (faster and recommended) and the legacy `GENCMDDOC` method (slow, JVM-based) for retrieving CL parameter help when the `?` button is clicked in the prompter. Users who are not permitted to upload and build an SQL UDTF may need to switch this setting to `GENCMDDOC`.

- **Pre-fetch user-specified CL command prompter**: There is now a settings that contains a list of several common CL commands that are pre-fretched when a CL source member is open. This only occurs once per session. All other CL command prompts are fetched on demand, and are cached for the duration of the session.

## [1.0.1] - 2026-05-19

### What's New

- **Parameter help panel**: Clicking the `?` button next to any parameter now opens an inline help overlay showing the full IBM-formatted parameter documentation, sourced directly from the IBM i via `GENCMDDOC`. The help panel should be similar to what you get on the green screen or the online IBM Documentations pages for the commands (it is the same source content). A close button can be used to close the help panel, but clicking anywhere on the screen also removes it.
- **CSS tooltip on `?` buttons**: The help buttons now show a clean `"Help for <PARM>"` tooltip on hover using a CSS `::after` pseudo-element, replacing the unreliable native browser `title` attribute that VS Code webviews only show once per session.
- **Loading indicator while retrieving help**: A non-blocking toast notification with a spinner appears at the bottom of the prompter immediately when `?` is clicked, giving feedback during the IBM i round-trip to `GENCMDDOC`. The toast dismisses automatically when the help panel opens, or after 15 seconds as a safety fallback.
- **Background pre-fetch of parameter help**: When the prompter panel finishes rendering, `GENCMDDOC` is invoked in the background for the current command. By the time the user clicks `?`, the documentation is already cached by `vscode-clle`, making subsequent help requests for the same command instant.
- Once a command's help has be retrieved, it is cached. Future help requests should appear nearly immediately in the current session. The initial performance lag is due to GENCMDDOC always starting a JVM every time it is run--it uses ACTGRP(*NEW) for some reason.

---

## [1.0.0] - 2026-05-18

### Release Candidate 1 (RC1)

- **First release candidate** — CL Prompter graduates from Preview to its first production-ready release. The `preview` flag has been removed from the extension manifest and the Preview designation has been removed from the README.
- No functional changes from `0.0.63`; this release is version-number and metadata only.

---

## [0.0.63] - 2026-05-18

### What's New

- **"View all parameters" button disabled when no PMTCTL conditions exist**: The *View all parameters* toggle button is now greyed out (disabled) when the prompted command contains no conditional parameters (`PMTCTL` statements). The button remains visible on screen but a `disabled option` cursor and reduced opacity make it clear the feature is not applicable. A tooltip explains: *"No conditional parameters (PMTCTL) in this command"*. Commands that do have `PMTCTL` conditions continue to work exactly as before.

---

## [0.0.61] - 2026-05-17

### What's New

- **Per-file prompter panels**: Each source member now gets its own independent prompter panel. Prompting a command in file A and then prompting a command in file B opens two fully distinct prompter panels rather than reusing a single shared panel. Panels are keyed by source file URI; now when you prompt a command and go back to the source view without completing or cancelling the prompt panel, and then prompt a different command, the panel is refreshed with the new command's prompt — updating the existing prompt panel.
- **`&` field expansion on regular prompt inputs**: Typing `&` alone in any regular prompt input field and tabbing away or pressing Enter expands the field width. This mirrors the IBM i green-screen CL prompter's `&` expand behavior — configuration settings for maximum expansion size and increment size are available in the extension settings. Textarea fields (long-text parameters such as the CMD parameter of the SBMJOB command) already have a drag-to-resize handle and do not require the `&` to expand feature.

- **`Case=MIXED` / `Case=MONO` attribute support**: The prompter and formatter now honour the `Case` attribute from Command Definition XML. Parameters marked `Case=MIXED` preserve the user's entered capitalization exactly as typed — the value is never uppercased when the command is returned to the source editor. Parameters marked `Case=MONO` (the default for most parameters) continue to allow case conversion per the existing formatter case settings.

- **`DspInput=NO` attribute support**: Parameters whose XML carries `DspInput="NO"` are now rendered as password fields (`type="password"`), masking the entered value. This also prevents the field from being promoted to a multi-line textarea regardless of its declared length, consistent with IBM i green-screen behaviour for non-display inputs.

- **`InlPmtLen` attribute support**: The `InlPmtLen` attribute from Command Definition XML is now used to set each input field's initial display width. When present, it takes precedence over the storage `Len` for sizing purposes — for example, a field with `Len="128"` but `InlPmtLen="PWD"` (or `InlPmtLen="*PWD"`) renders at a compact 10-character width rather than the full storage length. `InlPmtLen="*CALC"` or an absent attribute defers to `Len`.


- **"Fetching definition" progress notification**: A VS Code progress panel is displayed when fetching a command's prompter definition. The notification dismisses automatically when the fetch completes. Subsequent prompts for the same command use a new in-memory cache.

### What's Fixed

- **Wrong prompter panel shown when switching source files**: The `webviewReady` message handler had a closure bug — it captured `xml`, `cmdName`, `cmdLabel`, and `cmdComment` from the constructor scope. After `setXML` updated those fields and reloaded the webview, the handler sent the original (first) command's XML to the new webview. Fixed by reading `this._xml`, `this._cmdName`, `this._cmdLabel`, and `this._cmdComment` at the time the message fires.

- **`setXML` now fully reinitializes panel state for the new command**: When reusing an existing panel for a different command, `_parmMetas`, `_parmMap`, and `_presentParms` are now rebuilt from the incoming XML — preventing stale parameter metadata from the previous command from leaking into the new prompt.

---

## [0.0.60] - 2026-05-14

### What's Fixed

- **`parseElemValues()` quote-state logic corrected**: Single quotes inside double-quoted strings (and vice versa) no longer toggle the opposing quote state. Independent `inSQ` / `inDQ` boolean flags are now used, consistent with IBM i CL quoting rules. Previously a value like `'it\'s'` inside a `CMD(...)` could confuse the parser and produce wrong split points.

- **`isFieldSpecified()` now compares against per-input defaults**: Each input element's `dataset.default` is set at render time and compared against the live value, replacing the old approach of checking only the first input in a multi-instance group. This fixes cases where editing a non-ELEM0 field (e.g. ELEM1 of a two-part ELEM parameter) was incorrectly reported as "not specified". CBInput-based inputs now also receive `dataset.default` at render time so the same comparison works for dropdown fields.

- **PMTCTL no longer silently hides a parameter that holds a non-default value**: `applyPmtCtlVisibility()` skips the `pmtctl-hidden` class when `isFieldSpecified()` reports that the row already contains user-entered data. Previously, changing a controlling parameter could hide a filled-in field without warning; now the field stays visible so the user can see and resolve the conflict explicitly.

- **`formatCLCmd()` is now fault-tolerant**: Both the `parseCL()` call and the `formatCLCommand_v2()` call are now wrapped in `try/catch`. If either throws, the function logs the error and returns the command in its original unformatted form rather than propagating an exception to the caller.

### What's New

- **Custom tooltips on multi-instance `+` / `—` buttons**: The native `title` attribute tooltip (which VS Code WebViews suppress or delay) has been replaced with a lightweight DOM tooltip (`showBtnTooltip` / `hideBtnTooltip`). The tooltip appears centered below the button on `mouseenter` and is viewport-clamped so it never clips at the window edge.

### Code Quality

- **Duplicate token-splitter functions removed**: `clp_splitTopLevelTokens()` in `parseCL.ts`, `parseCLCmd()` and the `splitTopLevelParenGroups()` duplicate in `parseCL.ts` have been deleted. All call sites now route through the single canonical `parseElemValues()` exported from `promptHelpers.ts`. `rewriteLeadingPositionals` import removed from `extension.ts` (no longer called there).

- **JSDoc preservation notices added** to `resolvePositionalsToKeywords()` and `rewriteLeadingPositionals()` in `tokenizeCL.ts`, documenting why they are retained despite not being called in the current code path.

---

## [0.0.59] - 2026-05-01

### What's New

- **Nested CL command formatting**: The CL formatter now recognizes when a parameter value is itself a CL command (e.g. `SBMJOB CMD(DSPJOBLOG OUTPUT(*PRINT) JOBQ(QBATCH))`) and formats it as a proper command — inner keyword/value pairs break at the continuation column using the same line-wrap rules as the outer command's parameters. This applies both when a nested command is returned from the CL Prompter and during a standalone CL formatter command is used on existing source.

---

## [0.0.58] - 2026-04-25

### What's fixed

- **Parameters with `Max > 1`, `Rstd="YES"`, and no `Dft` attribute** in the XML (e.g. `OBJTYPE` on `CRTDUPOBJ`) were incorrectly pre-filled with the first entry in their allowed-values list. Because `SngVal` appears before `SpcVal` in the XML, `*ALL` was always selected as the initial value, making the field appear populated even though the user had not entered anything.

- **Multi-value restricted parameters no longer report "Required" after a valid value is entered**: `isFieldSpecified` was checking for a `.parm-multi-group` container (present on all multi-instance parameters) as a proxy for ELEM-type parameters. This caused `OBJTYPE`, `FILEATR`, and any other `Max > 1` simple-list parameter to be treated as ELEM-like and always return `false`, so submit was always blocked with a "Required" error regardless of what the user typed. The check now only applies to parameters that have actual `_INST0_ELEM0`-named sub-inputs — the definitive marker of a true ELEM parameter.

- **PMTCTL-controlled parameters (e.g. `DATA`, `CST`, `TRG`, `FILEID`, `ACCCTL` on `CRTDUPOBJ`) now appear correctly when `*FILE` or `*ALL` is entered in `OBJTYPE`**: The two bugs above prevented the PMTCTL condition from ever being met on initial form load and blocked the blur-triggered visibility re-evaluation from working. With the pre-fill and `isFieldSpecified` fixes in place, the PMTCTL engine — which already re-evaluates on every field blur — now correctly shows or hides these parameters in response to the `OBJTYPE` value the user actually enters.

- **Dropdown arrow button misaligned / clipped on parameters revealed by "View all parameters"**: Parameters hidden at form-load time (those tagged `PmtCtl="PMTRQS"`, such as `PRINT`, `RCDFMT`, and `TORCD` on `CPYF`) had their combobox arrow button height calculated while the row was hidden (`display: none`). Because `offsetHeight` is `0` for hidden elements, the button received an explicit `height: 0px` inline style from a `requestAnimationFrame` callback and stayed that way after the row was revealed. The `requestAnimationFrame` measurement has been removed and the container's flex alignment changed from `flex-start` to `stretch`, so the button height is now determined purely by CSS and always matches the input field regardless of when the row becomes visible.

---

## [0.0.57] - 2026-04-24

### What's New

- **Warmup on extension activation**: The Mapepire/JVM warm-up now also runs immediately when the extension activates while an IBM i connection is already open. Previously the warm-up only fired on the `connected` event, so reloading the extension (e.g. after installing a new build) while already connected would skip it, leaving the first F4 press to cold-start the batch job (~20+ seceond lag).

### What's Fixed

- **Invalid command no longer opens the prompter panel**: When F4 is pressed on a command that does not exist on the IBM i system, the extension now aborts before opening the Prompter panel. A warning message is shown (`Cannot prompt 'CMDNAME': [CPF9801] Object not found`) and the source line is "touched" to trigger the IBM-CLLE syntax checker so the IBM i diagnostic also appears as a squiggle in the editor.

---

## [0.0.56] - 2026-04-23

### Added

- **Eliminated separate IBM i service job for command definitions**: CL Prompter previously fetched command definition XML by running an IBM i command through a dedicated service job, which required its own warm-up before the first prompt of a session. CL Prompter now fetches command definitions through the same JVM connection that Code for IBM i already has open, sharing its warm service job rather than starting and maintaining a separate one. The session warm-up introduced in v0.0.55 is still present but is now a lightweight SQL ping/backup rather than an ILE command call.

- **Required parameter enforcement**: Parameters whose `<Parm Min="1">` attribute is set are now enforced at submit time.
  - A red `*` asterisk is appended to the parameter label at render time so required fields are immediately visible without submitting.
  - On submit, any required parameter left empty shows an inline red `Required` message to the right of its input field — consistent with the existing range/rel/rstd validation style.
  - For parameters with a dropdown (CBInput), the `Required` message appears to the right of the dropdown arrow rather than between the text box and the button.
  - The inline error clears automatically as soon as the user begins typing in the field.
  - Submit is blocked until all required parameters carry a value.
  - Child-level `Min` attributes on `<Qual>` or `<Elem>` sub-elements are intentionally ignored; only the top-level `<Parm Min>` is enforced (the PARM-level requirement takes priority).

### Fixes

- **DEP constraint not evaluated when no field was touched**: Submitting a form without touching any parameter (e.g. pressing Enter immediately on `DLYJOB`) could bypass `Dep` constraints even when the constraint required at least one of the involved parameters to be specified.
  - `evaluateDepConstraint` now accepts an `atSubmit` flag. When called from `onSubmit()`, the touched-field guard is bypassed so all constraints are evaluated unconditionally.
  - Live (on-blur) validation behaviour is unchanged — constraints still only fire when the user has touched an involved field, preventing false positives on initial form load.

- **`isFieldSpecified` incorrectly excluded plain scalar parameters with no `Dft` attribute**: Parameters like `DLY` on `DLYJOB` (numeric, no `Dft` in the XML) were treated as "not specified" even after the user entered a value, because the `defaultVal === undefined` branch returned `false` unconditionally.
  - The branch now only applies to ELEM/QUAL parameters (those with a `.parm-multi-group` in the DOM). Plain scalars with any non-empty value are correctly treated as specified.

## [0.0.55] - 2026-04-20

### Added

- **PMTCTL (Prompt Control) support**: The prompter now honours `<PmtCtl>` / `<PmtCtlParm>` definitions embedded in IBM i Command Definition XML.
  - Parameters that carry a `PmtCtl` condition are shown or hidden in real time as dependent field values change, exactly as IBM i's own green-screen prompter behaves.
  - Supported conditions: `SPCFD` (user specified a value), `PARM` (field equals/contains a value), logical relations `AND` / `OR` across multiple groups.
  - Visibility is re-evaluated live on every field change and on initial form load, so the form always reflects the current state without a round-trip to the host.

- **DEP / DEPPARM cross-parameter constraint validation**: The prompter now evaluates `<Dep>` dependency constraints defined in Command Definition XML.
  - All relational operators are supported: `EQ`, `NE`, `GT`, `LT`, `GE`, `LE`, `NL` (not less-than), `NG` (not greater-than).
  - `NbrTrueRel` / `NbrTrue` counting logic determines how many `<DepParm>` conditions must be true for the constraint to apply.
  - Violations are surfaced as a readable error banner above the Submit button, listing which parameters conflict and why.
  - Constraint hints (e.g. `> 0`, `1 to 100`, `<> *NONE`) are shown inline beside inputs.
  - `SPCFD` semantics are implemented: a field is only considered "specified" when its value genuinely differs from the `Dft` attribute in the command XML — pre-filled defaults are never treated as user input.

- **Command Definition XML cache**: Eliminated the dominant performance bottleneck — the 15–21 second delay experienced when prompting a command for the first time in a VS Code session.

  **Background for the VS Code for IBM i team:**
  When CL Prompter needs to display a command's parameter form, it calls the IBM i API `QCDRCMDD` (via `CALL QCDRCMDD PARM(...)`) using Code for IBM i's `connection.runCommand()` with `environment: 'ile'`. On the first call of a VS Code session, **Mapepire** (the IBM i database and command middleware used by Code for IBM i) must start a new ILE service job on the IBM i host. Starting that service job requires Mapepire to launch a fresh JVM — and **JVM cold-start on IBM i is well-known to take 15–25+ seconds**. Once the JVM and service job are warm, Mapepire reuses that JVM on subsequent calls, which complete in milliseconds. The lag is therefore entirely a Mapepire/JVM cold-start artifact, not a fault of Code for IBM i or CL Prompter itself.

  **What CL Prompter now does:**
  - The XML returned by `QCDRCMDD` is stored in a module-level `Map<string, string>` keyed by the qualified command name (e.g. `CPYF`, `MYLIB_MYCMD`).
  - On any subsequent prompt of the same command — whether in the same source file or a different one — the cached XML is returned immediately, with zero IBM i round-trips and zero IFS reads.
  - The cache lives for the lifetime of the VS Code extension host process (i.e. until VS Code is closed or the extension is reloaded).
  - On disconnect from IBM i, the entire cache is cleared automatically so that stale definitions from one system are never reused after reconnecting to a different IBM i.
  - `clearCMDXMLCache(cmdKey?)` is exported for programmatic invalidation of one entry or the whole cache.

  **Measured results (CPYF, 14 parameters, XML length ≈ 7,800 bytes):**
  | Operation                          | Before cache  | After cache (first prompt) | After cache (repeat prompt) |
  | ---------------------------------- | ------------- | -------------------------- | --------------------------- |
  | `CALL QCDRCMDD` (IBM i)            | ~21,000ms     | ~21,000ms                  | **0ms**                     |
  | IFS read via `openTextDocument`    | ~490ms        | ~490ms                     | **0ms**                     |
  | `buildAllMaps` (XML parse, 5 maps) | ~9ms          | ~9ms                       | ~9ms                        |
  | Webview render (14 parms)          | ~9ms          | ~9ms                       | ~9ms                        |
  | **Total**                          | **~21,500ms** | **~21,500ms**              | **~18ms**                   |

- **Session warm-up on connect**: A configurable ILE command is fired silently in the background when Code for IBM i establishes a connection, giving Mapepire's JVM service job a head-start before the user prompts their first command.
  - Setting: `clPrompter.sessionWarmupCommand` (default `"DSPLIBL"`). Set to blank string to disable.
  - Uses Code for IBM i's `instance.subscribe(context, 'connected', ...)` API so the subscription is automatically cleaned up when CL Prompter deactivates.
  - Note: whether the warm-up job is the same job that ultimately handles `QCDRCMDD` depends on Mapepire's internal connection pooling. The XML cache is the authoritative fix; the warm-up is a best-effort reduction of first-prompt latency.

- **Single XML parse pass (`buildAllMaps`)**: Previously, each time the prompter loaded a command form, the command XML was parsed five separate times — once for each data structure (allowed values, dep constraints, value-to-map translations, default values, PMTCTL map). Refactored `extractor.ts` to expose `buildAllMaps(xmlContent)`, which parses the XML exactly once and returns all five maps in a single call. The per-prompt XML parse overhead dropped from ~45ms to ~9ms.

### Fixes

- **SRCSEQ (and similar PMTRQS ELEM parameters) incorrectly visible**: Fixed parameters that use `PMTRQS` with child `<Elem>` defaults but no `Dft` attribute at the `<Parm>` level appearing in the prompter when they should be hidden. `isFieldSpecified()` now treats `undefined` (no Parm-level Dft) as "not specified" rather than falling through to a truthy `return true`.

- **TypeScript compiler warnings resolved**:
  - Removed unused `import * as fs` and `import * as path` from `prompter.ts` (a browser/webview file — Node modules are not available in that context).
  - Upgraded `tsconfig.json` from deprecated `"module": "commonjs"` / `"moduleResolution": "node"` pair to `"module": "node16"` / `"moduleResolution": "node16"`.
  - Removed deprecated `"downlevelIteration": true` (redundant since `"target": "es2020"` has native iterator support).

## [0.0.54] - 2026-04-06
### Fixes
- **ELEM(QUAL) parameter values not returned**: Fixed `BNDSRVPGM` and similar parameters whose first `<Elem>` is of type `QUAL` being silently dropped on submit.
  - The empty-check for an ELEM instance used the selector `_ELEM0` but a QUAL-type first elem's input is named `_ELEM0_QUAL0` — so the instance was always seen as empty and skipped.
  - Two additional selectors in the default-value scan loops were missing the `_INST${instIdx}` segment (`_ELEM${i}_QUAL${j}` → `_INST${instIdx}_ELEM${i}_QUAL${j}`), causing QUAL-within-ELEM values to always read as empty.
- **SPCFD false-positive constraint violations**: Fixed spurious `"Dependency constraint violated"` errors (e.g. `RNS9332` on `CRTBNDRPG`) caused by treating parameters with defaults as "specified".
  - IBM i `SPCFD` means the user explicitly changed the value away from the default. Fields that still hold their `Dft` attribute value are now correctly treated as "not specified".
  - Added `buildDefaultValMap()` in `extractor.ts` and `isFieldSpecified()` in `prompter.ts`; both SPCFD evaluation branches updated.
- **`NbrTrueRel=NE` error message**: Added missing `NE` case to `buildDepErrorMessage()` — previously fell through to the default, producing a nonsensical message.
- **Cross-parameter constraint hint operator inverted**: When `NbrTrueRel=EQ NbrTrue=0`, the `_DEPREL_` hint metadata now emits the inverted operator so the UI shows (e.g.) `<> GRPPRF` instead of the misleading `= GRPPRF`.
- **`<>` replaces `≠` for "not equal" hints**: Replaced the hard-to-read `≠` Unicode character with the clearer `<>` in all constraint hints and error messages.

## [0.0.53] - 2026-03-25
### Changes
- **Rebranding**: Extension renamed to "CL Prompter and Formatter for IBM i" to reflect both major capabilities
  - Updated display name and description in package.json
  - Revised README.md to give equal prominence to both CL prompting and CL formatting features
  - Added dedicated "Getting Started" sections for both prompting and formatting workflows
  - Organized features into separate "CL Prompter Features" and "CL Formatter Features" sections


## [0.0.52] - 2026-03-21
### Fixes
- **Positional parameter binding**: Implemented positional (unnamed) parameter binding when prompting with positional parameters.
  - IBM i binds positional values by `<Parm>` arrival sequence but I had not yet implemented position-binding/prompting.
  - `PosNbr` is now used as a display-only attribute to control prompter sequence — it is no longer used for prompter binding.
  - Example: `DCL &WORK *CHAR 10` — STG was added to DCL after LEN/VALUE but given `PosNbr=3` to appear between TYPE and LEN in the prompter; the bare value `10` now correctly maps to LEN (3rd in arrival order) instead of STG.
  - Added `getPositionalKwdsFromXMLByArrival()` function that returns parameters in XML arrival order for positional binding, keeping `getPositionalKwdsFromXML()` (PosNbr-sorted) for display ordering
### Changes
- **Diagnostic log removed**: Removed leftover `PROMPTER-V2.JS IS EXECUTING!` diagnostic console message from `prompter.ts`

## [0.0.51] - 2026-03-09
### Changes
- **Licensing**: Added MIT License headers to all source files
  - Updated license.txt with full MIT License text
  - Copyright (c) 2026 R. Cozzi, Jr.
  - Added license headers to all .ts source files in src/ folder
  - Test files excluded from published extension package

## [0.0.50] - 2026-02-21
### Fixes
- **CALL PARM parameter rendering**: Fixed CALL command PARM parameter only showing first value instead of all values
  - V7R4+ PARM has nested ELEM structure with Type/Length/Decimal specifications
  - Added `fieldset.appendChild(elemDiv)` to render nested ELEM sub-elements properly
  - Fixed CSS layout for nested elements to display on separate lines
  - Fixed value preservation for unchanged nested ELEM values
- **Tokenizer bounds checking**: Fixed "invalid string length" runtime error when prompting commands with positional parameters
  - Added bounds checks (`i < input.length`) to the tokenizeCL.ts file which Prevents infinite loops when reaching end of input string
### Changes
- **Settings renamed for clarity**: Renamed case conversion settings to better describe their purpose
  - `convertToUpperCase` → `convertParmValueToUpperCase`: Only affects &variables, *operators, and %functions in parameters
  - `formatCase` → `convertCmdAndParmNameCase`: Affects command names and parameter keyword names (CHGVAR/chgvar, VAR/var)
- **Architecture simplification**: Unified case conversion logic in formatter pipeline
  - Removed duplicate case conversion from `buildCLCommand()` function
  - Added case conversion to `formatCLCmd()` unified formatter
  - Exported `translateCase()` helper function from formatCL.ts
  - Proper separation: `buildCLCommand` builds raw command, `formatCLCmd` applies formatting

## [0.0.49] - 2026-02-21
### What's Fixed
- **Public API: Export correction**: Fixed `activate()` function to properly return API exports for external extensions
  - Added `return { CLPrompter, CLPrompterCallback }` statement that was missing
  - External extensions can now correctly access the API via `vscode.extensions.getExtension().exports`
  - Issue reported by Alan in #6 - dynamic import pattern doesn't work, but extension API pattern does
### Added
- **API Documentation**: Updated CLPROMPTER_API.md with correct usage patterns
  - Documented both Optional Enhancement and Required Dependency integration approaches
  - Replaced incorrect dynamic import examples with proper `vscode.extensions.getExtension()` pattern
  - Added comprehensive examples showing fallback patterns for graceful degradation
- **API Verification Test**: Added `testAPICall.ts` to verify API exports are correct
  - Checks source code for proper imports and return statement
  - Run with `npm run test:api` to validate API structure
  - Documentation in API_TESTS.md
### What's Changed
- **Build Configuration**: Updated tsconfig.json to exclude test, run, and debug files from builds
  - Added exclusions for `src/test*.ts`, `src/run*.ts`, and `src/debug*.ts` patterns
  - Development/testing files no longer compiled into extension package

## [0.0.48] - 2026-02-20
### Added
- **Public API for external extensions**: Exposed `CLPrompter()` function that external extensions can import and use programmatically
  - No editor document required - works entirely through the webview panel
  - Returns Promise<string | null> with updated command or null if cancelled
  - Supports both optional (runtime check) and required (extensionDependencies) patterns
  - Added comprehensive API documentation in CLPROMPTER_API.md
  - Added test commands (Shift+F4) for API validation
  - Example use case: RDi-style compile prompting without opening text editors

## [0.0.47] - 2026-02-07
### What's Fixed
- **Prompter: Focus indicator for combined parameters**: Fixed focus indicator not following focus from dropdown to textarea in parameters with both controls
  - Applied textarea-cbinput-container split pattern to all parameter rendering functions
  - Fixed renderQualParm, renderElemParm (multiple locations) to create separate form-groups for dropdown and textarea
  - Fixed delayed blur handler to prevent premature indicator removal
- **Prompter: Focus indicator positioning**: Optimized spacing between indicator and input fields
  - Reduced indicator margin, label padding, and grid gap for tighter layout
  - Changed label overflow from hidden to visible to prevent indicator clipping
- **Prompter: Textarea alignment**: Fixed cmdComment and all textareas to use top alignment instead of center alignment for consistent appearance

## [0.0.46] - 2026-02-06
### What's Fixed
- **Formatter: Nested command paren preservation**: Fixed nested commands losing closing parentheses during formatting
  - Example: `SBMJOB CMD(DSPJOB JOB(x) DUPJOBOPT(y))` now correctly preserves both closing parens
  - Enhanced token layout formatter to check wrapped flag on individual array items
- **Formatter: Comment preservation**: Fixed trailing comments being removed during command formatting
  - Added `extractCommentFromCommand()` function to extract comments before tokenization
  - Integrated comment extraction into `formatCLCmd()` workflow
  - Comments now properly preserved and reformatted with IBM i-style spacing
- **Formatter: Blank line preservation**: Fixed blank lines being deleted in file-level formatting
  - Corrected falsy check in `formatCL.ts` to properly detect empty lines
  - Empty lines now preserved in source file formatting
- **Formatter: Continuation comment handling**: Fixed comments lost after multi-line string literals with continuations
  - Added quote state tracking across continuation lines in `extractor.ts`
  - Multi-line strings with trailing comments now correctly preserve both elements
- **Formatter: Margin overflow prevention**: Fixed continuation character causing lines to exceed right margin
  - Added logic to check if adding ` +` would exceed margin before appending
  - Breaks line earlier if continuation would cause overflow
- **Formatter: IBM i-style comment placement**: Comments now start on same line when space permits (matching IBM i behavior)
  - First checks if full comment fits on current line without wrapping
  - Only adds continuation and wraps if comment is too long
  - Word-wraps long comments across multiple lines respecting margins
  - Example: `PRTDEV(*USRPRF) /* comment */` keeps comment on same line instead of breaking unnecessarily
- **Prompter: Label width collapse**: Fixed "Label:" and "Comment:" fields becoming 2 characters wide for commands with no parameters
  - Added minimum width constraint of 10ch to `optimizeLabelWidth()`
  - Static fields now properly sized even when parameter form is empty

## [0.0.45] - 2026-02-04
### What's Fixed
- **ELEM group parentheses preservation**: Fixed formatting to preserve parentheses around multi-instance ELEM parameters
  - Fixed EXTRA, LOG, SETVAR and other ELEM parameters losing parentheses during formatting
  - Example: `EXTRA((*BEFORE 'text') (*AFTER 'text'))` now formats correctly
  - Fixed prompter path double-wrapping issue in buildCLCommand
  - Fixed formatter path array condition ordering in formatValue
- **CMD/CMDSTR parameter formatting**: Fixed SBMJOB and similar commands from adding extra parentheses layers
  - Each format/prompt cycle was adding an extra `()` wrapper
  - Now preserves original parentheses structure from tokens
- **Line wrapping improvements**: Enhanced atomic value detection for better line breaking
  - Wrapped expressions added to atomic values set to prevent mid-expression breaks
  - Sorted atomic values by length (longest first) for proper matching
  - Special handling for wrapped ELEM expressions with quoted strings

## [0.0.43] - 2026-02-04
### What's Fixed
- **Enter key in textareas**: Restored proper textarea behavior where Enter submits form
  - v0.0.42 broke this by removing ALL Enter key handling
  - Now specifically handles Enter in textareas to submit form (matching IBM i behavior)
  - Shift+Enter still allows newlines in textareas for rare multiline cases
  - Regular input fields use native form submit (no duplicate submissions)

## [0.0.42] - 2026-02-04 [YANKED - Broke textarea Enter behavior]
### What's Fixed
- **CRITICAL HOTFIX: Duplicate form submission bug in v0.0.41**: Removed Enter key handler that was causing duplicate submissions
  - v0.0.41 introduced a new bug where `form.requestSubmit()` triggered duplicate `onSubmit()` calls
  - Now relies solely on form's native submit behavior when Enter is pressed
  - Pressing Enter in any input field naturally triggers form submission (single call)
  - Escape/F3 keys still properly cancel the prompter

### Technical Details
- The issue: Document-level Enter key handler called `form.requestSubmit()`, which triggered the form's submit event handler, resulting in `onSubmit()` being called twice per Enter press
- The fix: Removed manual Enter key handling completely - browsers handle Enter → form submit natively

## [0.0.41] - 2026-02-04 [YANKED - DO NOT USE]
### What's Fixed
- **Critical: Form Submission Memory Leak**: Fixed duplicate event handler that caused extension to crash with "JavaScript heap out of memory" error
  - Removed duplicate `onSubmit()` call from Enter key handler that created recursive submissions
  - Enter key now properly triggers single form submission via `form.requestSubmit()`
  - Prevents memory exhaustion from exponential event handler calls
- **Enter Key Behavior**: Fixed Enter key to submit form from all field types including textareas
  - Enter key submits the form (matching IBM i behavior)
  - Shift+Enter allows line breaks in textareas when needed (rare use case)
- **Tab Navigation**: Fixed multi-instance +/- buttons incorrectly appearing in tab order
  - Add/remove parameter buttons now excluded from keyboard navigation (tabIndex=-1)
  - Tab key only moves between actual input fields

### Technical Improvements
- Added message handler disposables to cleanup array for proper resource management
- Improved event listener lifecycle management to prevent memory leaks
- Enhanced keyboard event handling with proper delegation patterns

## [0.0.40] - 2026-02-03
### Added
- **Visual Focus Indicator**: Arrow (▶) appears at the right edge of field labels to clearly show which input has focus
- **Tab Navigation**: TAB key now moves sequentially between input fields for efficient keyboard navigation
- **Diagnostic Settings**: New settings for saving command XML and prompter HTML to assist with troubleshooting:
  - `clPrompter.saveCmdXMLtoFile` - Save command definition XML (default: false)
  - `clPrompter.savedCmdXMLFileLocation` - Configure where XML files are saved
  - `clPrompter.savePrompterHTMLtoFile` - Save prompter HTML for diagnostics (default: false)
  - `clPrompter.savedPrompterHTMLFileLocation` - Configure where HTML files are saved
  - All location settings support variables: `${tmpdir}`, `${userHome}`, `${workspaceFolder}`
  - Nested prompting is now supported. Commands like SBMJOB that have a CMD parameter can have the command in that parameter prompted as well. This is called `nested prompting`.

### What's Changed
- **Improved Comment Handling**: Trailing comments on CL commands are now properly preserved and formatted
  - Multi-line comments are correctly indented on continuation lines
  - Comment indentation fixed to use proper column positioning (contCol-1 for 0-based indexing)
- **Enhanced ELEM Parameter Formatting**: ELEM parameters (LOG, EXTRA, etc.) now stay together on one line when possible
  - Fixed detection of ELEM parameters stored as expression objects
  - Added atomic value protection to prevent internal line breaks
  - Improved preemptive wrapping logic for better readability
- **Renamed Settings** (for clarity):
  - `enableDebugXml` → `saveCmdXMLtoFile`
  - `debugXmlPath` → `savedCmdXMLFileLocation`

### What's Fixed
- **Initial Focus State**: Focus indicator now appears correctly on the first field (cmdLabel) when prompter opens
- **Tab Order**: cbInput dropdown buttons no longer interfere with tab navigation (tabIndex=-1)
- **Comment Indentation**: Fixed extra space issue in continuation lines of multi-line comments
- **ELEM Parameter Breaking**: Resolved issue where ELEM parameters were wrapping internally despite being marked atomic
  - Corrected token extraction from expression objects
  - Added formatValue-level protection against chunking
  - Improved fullParamText construction for accurate matching

### Technical Improvements
- Refactored focus indicator implementation with blur/refocus cycle for correct initial state
- Now prompt all command parameter variations.
- Enhanced tab order configuration with proper tabindex management for all input elements
- Improved atomic value detection for complex parameter types
- Added comprehensive token filtering and joining for expression object parameters

## [0.0.13] - 2025-07-06
### What's Changed
- All hardcoded color styles was removed from JavaScript; all visual styling is now handled in CSS using VS Code theme variables.
- Added `.nested-elem-group` CSS class to `style.css` for theme-aware background, border, and foreground, matching `.elem-group` and `.qual-group`.
- Updated `main.js` to only set the class for nested ELEM fieldsets, with no inline style properties.

### What's Fixed
- Ensured nested ELEM group appearance is consistent and accessible in all VS Code theme modes (light, dark, high-contrast).

### Notes
- You can now further refine the `.nested-elem-group` style in `style.css` for spacing or contrast as needed. All color and border logic is now theme-driven.

### Added
- New `kwdColorAutoAdjust` setting: allows users to control whether the keyword highlight color is auto-adjusted for contrast between different VS Code themes or strictly uses their custom user-specified color (specified on the existing `kwdColor` setting).
- `F3=Cancel` is now enabled during prompting, giving end-users a more natural "muscle memory" way of cancelling out of the prompter.

## [0.0.12] - 2025-07-05
### Added
- Initial CHANGELOG.md file.

### What's Changed
- Major refactor of the webview JavaScript:
  - Migrated all inline scripts from `prompter.html` into a single ES module entry point (`main.js`).
  - All helper logic is now modularized and imported via ES modules (`tooltips.js`, `promptHelpers.js`).
  - All function calls to helpers/tooltips are now properly qualified with their module namespace.
  - Removed duplicate and incomplete function definitions (notably `setElementValue`).
  - Added missing utility functions (e.g., `isContainerType`).
  - Fixed all references to `currentTooltip` and other helper state to use the correct module namespace.
  - Fixed typo: replaced all `toolTips` with `tooltips` for correct module usage.
- Updated `prompter.html` to only load `main.js` as a module, removing all inline scripts.

### What's Fixed
- Resolved runtime errors due to missing or unqualified helper/module references.
- Fixed ReferenceError for `toolTips` (now `tooltips`).
- Fixed ReferenceError for `isContainerType` and `setElementValue`.
- Fixed issues with tooltip display and hiding after modularization.

### Notes
- This version is not yet considered stable for public use. See README for details.

---

## [0.0.11] - 2024-??-??
- Previous versions (see earlier commit history for details).

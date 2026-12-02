/*
 * MIT License
 *
 * Copyright (c) 2026 R. Cozzi, Jr.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import * as vscode from 'vscode';
import { DOMParser } from '@xmldom/xmldom';
import * as os from 'os';


import { CodeForIBMi } from "@halcyontech/vscode-ibmi-types";
type CodeForIBMiWithCommandPrompter = CodeForIBMi & {
    registerCommandPrompter?: (prompter: (commandToPrompt: string) => Promise<string | undefined> | string | undefined) => vscode.Disposable;
};
export let code4i: CodeForIBMiWithCommandPrompter;
import { Extension, extensions } from "vscode";
import {
    ChkAuthChecker,
    CmdCheckChecker,
    CmdHelpChecker,
    CmdRunChecker,
    CmdXmlChecker,
    DltObjChecker,
    JobAttrChecker,
    JobLiblChecker,
    LastSplfChecker,
    ObjAttrChecker,
    getUDTFLibrary
} from './components/hostFunctions';
import { HostComponentInstallPolicy } from './components/installPolicy';

import {
    initializePrompter,
    CLPrompter,
    CLPrompterCallback,
    CLPrompterOptions,
    CLPrompterResult,
    registerCLPrompterHandler,
    promptWithRegisteredCLPrompter,
    unregisterCLPrompterHandler
} from './clPrompter';
import { CommandEntryViewProvider } from './commandEntryView';
import { registerCodeSnippetManagerView } from './commandEntrySnippetView';
import { CommandEntryJobManager } from './commandEntryJobManager';
import { CommandEntryService } from './commandEntryService';
import { createMultiSqlJobApi } from './commandEntryMultiSqlJob';

import { ParmMeta, ParmMetaMap } from './types';
import {
    extractAllowedValsAndTypes,
    quoteIfNeeded,
    buildCLCommand,
    formatCLSource,
    FormatOptions
} from "./formatCL";

import {
    extractParmMetas,
    parseCLParms
} from './parseCL';

import * as fs from 'fs';
import * as path from 'path';
import { buildAPI2PartName, buildQualName } from './QlgPathName';
import { collectCLCmd, buildAllowedValsMap, buildDepConstraints, buildValToMapToMap, buildDefaultValMap, buildPmtCtlMap, buildAllMaps } from './extractor';
import { getCMDXML, clearCMDXMLCache, warmXmlCache, getCmdHelpViaUDTF } from './getcmdxml';
import { registerRunInCommandEntry } from './runInCommandEntry';

import {
    tokenizeCL,
    extractCommentFromCommand,
    safeExtractKwdArg,
    rewriteLeadingPositionalsByList
} from './tokenizeCL';
import { appendClPrompterOutputLine, clearClPrompterOutputChannel, setClPrompterOutputChannel } from './clPrompterOutput';

let baseExtension: Extension<CodeForIBMiWithCommandPrompter> | undefined;
let sharedCommandEntryService: CommandEntryService | undefined;
let sharedCommandEntryJobManager: CommandEntryJobManager | undefined;
let sharedCommandEntryViewProvider: CommandEntryViewProvider | undefined;
const LAST_SEEN_VSCODE_VERSION_KEY = 'clprompter.lastSeenVsCodeVersion';
const SKIP_HISTORY_CLEAR_ON_NEXT_READY_KEY = 'clprompter.skipHistoryClearOnNextReady';
type CommandEntryRunMode = '*RUN' | '*LIMIT' | '*CHECK';

/**
 * Helptext cache populated by the PASE-based prefetch.
 * Key: uppercase command name (e.g. "CPYF"). Value: raw GENCMDDOC HTML.
 * Checked before falling back to vscode-clle's getCLDoc so that pre-fetched
 * commands never touch the Mapepire connection when the ? button is clicked.
 * Cleared on IBM i disconnect so stale docs from one system never appear on another.
 */
const clpDocCache = new Map<string, string>();

/** Per-keyword UDTF help cache. Key: "CMDNAME.KWD" (uppercase). Value: raw HTML from CMD_HELP UDTF.
 * Cleared on IBM i disconnect so stale results from one system never appear on another.
 */
const clpHelpCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// runSQL diagnostic: track external SQL competing for the shared Mapepire job
// ---------------------------------------------------------------------------

/** Holds the SQL text and wall-clock start time of any non-clPrompter runSQL
 *  currently in flight on the shared Mapepire SQLJob.  Exported so getCMDXML
 *  and warmXmlCache can enrich their "busy" log lines with what is competing. */
let _pendingExternalSQL: { sql: string; t0: number } | undefined;

let extensionObjectSequence = 0;
const extensionObjectIds = new WeakMap<object, number>();

function isCommandEntryDebugLoggingEnabled(): boolean {
    const config = vscode.workspace.getConfiguration('clPrompter');
    return config.get<boolean>('cmdEntryDebugLogging', false);
}

function getKeepAliveSettings(): { enabled: boolean; intervalMs: number } {
    const config = vscode.workspace.getConfiguration('clPrompter');
    const enabled = config.get<boolean>('cmdEntryKeepAliveEnabled', true);
    const intervalSeconds = config.get<number>('cmdEntryKeepAliveIntervalSeconds', 60);
    const normalizedSeconds = Number.isFinite(intervalSeconds) ? intervalSeconds : 60;
    return {
        enabled,
        intervalMs: Math.max(10, normalizedSeconds) * 1000
    };
}

function getExtensionObjectId(value: unknown): number | undefined {
    if (!value || typeof value !== 'object') {
        return undefined;
    }

    const objectRef = value as object;
    let id = extensionObjectIds.get(objectRef);
    if (!id) {
        extensionObjectSequence += 1;
        id = extensionObjectSequence;
        extensionObjectIds.set(objectRef, id);
    }
    return id;
}

const EXTERNAL_RUNSQL_DEBUG_LOGS = false;
function debugLog(message: string): void {
    if (EXTERNAL_RUNSQL_DEBUG_LOGS) {
        console.log(message);
    }
}

const TITLE_MENU_DEBUG_LOGS = true;
function logCommandEntryTitleMenuState(): void {
    if (!TITLE_MENU_DEBUG_LOGS) {
        return;
    }

    console.log('[clPrompter][titleMenu] Command Entry title menu config:', {
        view: 'clprompter.commandEntryView.main',
        submenuId: 'clprompter.commandEntry.menu',
        submenuTitle: '...',
        helpCommand: 'clprompter.commandEntry.title.openHelp',
        settingsCommand: 'clprompter.commandEntry.title.openSettings',
        iconMode: 'none',
        group: 'navigation@3',
        note: 'This log confirms the manifest is loaded; blank rendering is a VS Code host issue if this appears.'
    });
}

const ENABLE_F4_ACTION = 'Enable F4 Prompt';
const OPEN_F4_SETTING_ACTION = 'Open F4 Setting';

async function enableF4PromptSetting(): Promise<void> {
    const config = vscode.workspace.getConfiguration('clPrompter');
    const setting = config.inspect<boolean>('enableF4Key');

    // Prefer updating the scope where the false value is currently defined.
    if (setting?.workspaceFolderValue === false) {
        await config.update('enableF4Key', true, vscode.ConfigurationTarget.WorkspaceFolder);
        return;
    }
    if (setting?.workspaceValue === false) {
        await config.update('enableF4Key', true, vscode.ConfigurationTarget.Workspace);
        return;
    }

    await config.update('enableF4Key', true, vscode.ConfigurationTarget.Global);
}

async function showF4DisabledPrompt(source: 'startup' | 'invoke'): Promise<void> {
    const settingId = 'clPrompter.enableF4Key';
    const message = source === 'startup'
        ? vscode.l10n.t('CL Prompter F4 prompting is currently disabled.')
        : vscode.l10n.t('F4 prompting is currently disabled.');

    const choice = await vscode.window.showWarningMessage(
        message,
        ENABLE_F4_ACTION,
        OPEN_F4_SETTING_ACTION
    );

    if (choice === ENABLE_F4_ACTION) {
        await enableF4PromptSetting();
        vscode.window.showInformationMessage(vscode.l10n.t('CL Prompter F4 prompting has been enabled.'));
        return;
    }

    if (choice === OPEN_F4_SETTING_ACTION) {
        await vscode.commands.executeCommand('workbench.action.openSettings', settingId);
    }
}

/** Returns the currently in-flight external SQL on the shared Mapepire SQLJob,
 *  or undefined if nothing external is running right now. */
export function getPendingExternalSQL(): { sql: string; t0: number } | undefined {
    return _pendingExternalSQL;
}

/** Monkey-patch connection.runSQL() so every call from any extension is logged
 *  and the most-recent external call is tracked in _pendingExternalSQL.
 *  Guards against double-patching with a flag on the connection object. */
function patchRunSQL(connection: any): void {
    if (connection._clPrompterPatched) { return; }
    connection._clPrompterPatched = true;
    const original = connection.runSQL.bind(connection);
    connection.runSQL = async function (sqlOrArr: string | string[], ...rest: any[]): Promise<any> {
        const sql = Array.isArray(sqlOrArr) ? sqlOrArr.join('; ') : String(sqlOrArr);
        // Skip our own SQL to avoid recursive noise in the log
        const isOurs = /CMD_XML|CMD_HELP|sysroutines|LONG_COMMENT|VALUES\s+1\b|VALUES\s+CURRENT_SERVER/i.test(sql);
        if (isOurs) {
            return original(sqlOrArr, ...rest);
        }
        const entry = { sql, t0: Date.now() };
        _pendingExternalSQL = entry;
        try {
            return await original(sqlOrArr, ...rest);
        } finally {
            if (_pendingExternalSQL === entry) { _pendingExternalSQL = undefined; }
            debugLog(`[clPrompter] external runSQL: ${Date.now() - entry.t0}ms — ${sql.substring(0, 200)}`);
        }
    };
}

/**
 * Extracts the raw HTML for a single parameter section from a GENCMDDOC HTML document.
 * GENCMDDOC wraps each parameter in: <div><a name="CMDNAME.PARM">...</a>...</div>
 * Returns null if the section cannot be found.
 */
function extractParamHtml(html: string, cmdName: string, kwd: string): string | null {
    const htmlUpper = html.toUpperCase();
    const target = `NAME="${cmdName.toUpperCase()}.${kwd.toUpperCase()}"`;
    const anchorPos = htmlUpper.indexOf(target);
    if (anchorPos === -1) { return null; }

    // Walk back to find the opening <div that is the parent of the anchor
    const divStart = htmlUpper.lastIndexOf('<DIV', anchorPos);
    if (divStart === -1) { return null; }

    // Count nested <div> tags to find the matching </div>
    let depth = 1;
    let pos = divStart + 4;
    while (depth > 0 && pos < html.length) {
        const nextOpen = htmlUpper.indexOf('<DIV', pos);
        const nextClose = htmlUpper.indexOf('</DIV', pos);
        if (nextClose === -1) { break; }
        if (nextOpen !== -1 && nextOpen < nextClose) {
            depth++;
            pos = nextOpen + 4;
        } else {
            depth--;
            pos = nextClose + 6; // skip past </div>
        }
    }

    return html.substring(divStart, pos);
}

function getPreferredWorkspaceFolderPath(): string {
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri) {
        const activeFolder = vscode.workspace.getWorkspaceFolder(activeUri);
        if (activeFolder) {
            return activeFolder.uri.fsPath;
        }
    }

    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || os.tmpdir();
}

function expandSaveLocation(rawLocation: string): string {
    const workspacePath = getPreferredWorkspaceFolderPath();
    return rawLocation
        .replace(/\*TMPDIR\b/gi, os.tmpdir())
        .replace(/\$\{tmpdir\}/gi, os.tmpdir())
        .replace(/\*USERHOME\b/gi, os.homedir())
        .replace(/\$\{userhome\}/gi, os.homedir())
        .replace(/\*WORKSPACE\b/gi, workspacePath)
        .replace(/\$\{workspacefolder\}/gi, workspacePath);
}

function resolveSaveLocation(
    config: vscode.WorkspaceConfiguration,
    locationKey: string,
    defaultSymbolicLocation: '*TMPDIR' | '*USERHOME' | '*WORKSPACE'
): string {
    const rawLocation = config.get<string>(locationKey, defaultSymbolicLocation) || defaultSymbolicLocation;

    return expandSaveLocation(rawLocation);
}

// This function saves the retrieved HTML to a local file for debug purposes.
// It is normally not called or the calls to it are commented out.
// Calling save all help text files, when retrieved, to the local PC as `clp_cmdHelpText_<cmdName>_<parmName>.html`
async function saveHelpTextDebugFile(cmdName: string, parmName: string, helpHtml: string): Promise<string | null> {
    try {
        const config = vscode.workspace.getConfiguration('clPrompter');
        if (!config.get<boolean>('saveCmdHelpTextToFile', false)) {
            return null;
        }

        const helpTextLocation = resolveSaveLocation(
            config,
            'saveCmdHelpTextFileLocation',
            '*USERHOME'
        );

        const safeCmdName = cmdName.toUpperCase().replace(/[^A-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'CMD';
        const safeParmName = parmName.toUpperCase().replace(/[^A-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'PARM';
        const fileName = `clp_cmdHelpText_${safeCmdName}_${safeParmName}.html`;
        await fs.promises.mkdir(helpTextLocation, { recursive: true });
        const filePath = path.join(helpTextLocation, fileName);
        await fs.promises.writeFile(filePath, helpHtml, 'utf8');
        console.log(`[clPrompter] Saved helptext debug file: ${filePath}`);
        return filePath;
    } catch (err) {
        console.warn('[clPrompter] Could not save helptext file:', err instanceof Error ? err.message : String(err));
        return null;
    }
}

export async function activate(context: vscode.ExtensionContext) {
    const closeOrphanedEmptyEditorGroups = async (): Promise<void> => {
        const tabGroupsApi = (vscode.window as any)?.tabGroups;
        if (!tabGroupsApi || !Array.isArray(tabGroupsApi.all) || typeof tabGroupsApi.close !== 'function') {
            return;
        }

        const emptyGroups = (tabGroupsApi.all as any[]).filter(group => {
            const tabs = Array.isArray(group?.tabs) ? group.tabs : [];
            return !group?.isActive && tabs.length === 0;
        });

        for (const group of emptyGroups) {
            try {
                await tabGroupsApi.close(group);
            } catch {
                // Best-effort cleanup only.
            }
        }
    };

    const scheduleStartupEditorGroupCleanup = (): void => {
        // Run once immediately, then a few short delayed passes while editor restore settles.
        void closeOrphanedEmptyEditorGroups();
        const delays = [80, 220, 500, 900, 1500];
        for (const delayMs of delays) {
            const timer = setTimeout(() => {
                void closeOrphanedEmptyEditorGroups();
            }, delayMs);
            context.subscriptions.push({ dispose: () => clearTimeout(timer) });
        }
    };

    const setCommandEntryPanelAvailable = async (available: boolean): Promise<void> => {
        await vscode.commands.executeCommand('setContext', 'clprompter.commandEntryPanelAvailable', available);
    };

    const revealCommandEntryContainer = async (): Promise<void> => {
        await vscode.commands.executeCommand('workbench.view.extension.clprompterCommandEntryMain');
    };

    scheduleStartupEditorGroupCleanup();
    await context.workspaceState.update('clprompter.commandEntryTouchedThisSession', false);
    const previousVsCodeVersion = context.globalState.get<string | undefined>(LAST_SEEN_VSCODE_VERSION_KEY);
    const currentVsCodeVersion = vscode.version;
    const vscodeWasUpdated = typeof previousVsCodeVersion === 'string' && previousVsCodeVersion !== currentVsCodeVersion;
    if (vscodeWasUpdated) {
        await context.globalState.update(SKIP_HISTORY_CLEAR_ON_NEXT_READY_KEY, true);
    }
    await context.globalState.update(LAST_SEEN_VSCODE_VERSION_KEY, currentVsCodeVersion);
    await vscode.commands.executeCommand('setContext', 'clprompter.ibmiLoaded', false);
    await vscode.commands.executeCommand('setContext', 'clprompter.connected', false);
    let currentCommandEntryRunMode: CommandEntryRunMode = '*RUN';

    const syncRunModeMenuContexts = async (mode: CommandEntryRunMode): Promise<void> => {
        currentCommandEntryRunMode = mode;
        await vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.runMode.run', mode === '*RUN');
        await vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.runMode.limit', mode === '*LIMIT');
        await vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.runMode.check', mode === '*CHECK');
    };

    const syncCommandEntryMenuToggleContexts = async (): Promise<void> => {
        const config = vscode.workspace.getConfiguration('clPrompter');
        const logSqlStatements = config.get<boolean>('cmdEntryRecordSqlStmtsToLog', false);
        const useSharedSqlJob = config.get<boolean | undefined>('cmdEntrySQLUseSharedJob')
            ?? config.get<boolean | undefined>('cmdEntryUseSharedSQLJob')
            ?? true;

        await vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.logSqlStatements', logSqlStatements);
        await vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.usePrivateSqlJob', !useSharedSqlJob);
        await syncRunModeMenuContexts(currentCommandEntryRunMode);
    };

    await syncCommandEntryMenuToggleContexts();
    await setCommandEntryPanelAvailable(false);

    const isCommandEntryDisplayEnabled = (): boolean => {
        const config = vscode.workspace.getConfiguration('clPrompter');
        return config.get<boolean>('cmdEntryDisplay', true);
    };

    const isCommandEntryAutoSwitchOnStartupEnabled = (): boolean => {
        const config = vscode.workspace.getConfiguration('clPrompter');
        return config.get<boolean>('cmdEntryAutoSwitchOnStartup', false);
    };

    let commandEntryAutoSwitchHandled = false;

    const applyCommandEntryStartupVisibility = async (): Promise<void> => {
        const displayEnabled = isCommandEntryDisplayEnabled();
        const hasConnection = !!code4i?.instance?.getConnection();
        const touchedThisSession = context.workspaceState.get<boolean>('clprompter.commandEntryTouchedThisSession', false);

        // Mode A: auto-display when enabled and connected.
        // Mode B: when disabled, display only after explicit user open command.
        const shouldShowPanel = displayEnabled ? hasConnection : touchedThisSession;
        await setCommandEntryPanelAvailable(shouldShowPanel);

        if (!commandEntryAutoSwitchHandled && shouldShowPanel && isCommandEntryAutoSwitchOnStartupEnabled()) {
            commandEntryAutoSwitchHandled = true;
            await revealCommandEntryContainer();
        }
    };

    const prioritizeCommandEntryPanelOnConnect = async (): Promise<void> => {
        const displayEnabled = isCommandEntryDisplayEnabled();
        const hasConnection = !!code4i?.instance?.getConnection();
        const touchedThisSession = context.workspaceState.get<boolean>('clprompter.commandEntryTouchedThisSession', false);

        const shouldShowPanel = displayEnabled ? hasConnection : touchedThisSession;

        // Show the Command Entry panel first so the main UX appears ASAP after connect.
        await setCommandEntryPanelAvailable(shouldShowPanel);

        const timer = setTimeout(() => {
            void applyCommandEntryStartupVisibility();
        }, 120);
        context.subscriptions.push({ dispose: () => clearTimeout(timer) });
    };

    const commandEntryOutput = vscode.window.createOutputChannel('CLPROMPTER');
    setClPrompterOutputChannel(commandEntryOutput);
    context.subscriptions.push({ dispose: clearClPrompterOutputChannel });

    const safeOutputAppendLine = (message: string): void => {
        try {
            commandEntryOutput.appendLine(message);
        } catch (error) {
            // During extension-host shutdown/deactivation the channel may already be closed.
            const text = error instanceof Error ? error.message : String(error);
            if (!/channel has been closed/i.test(text)) {
                console.warn(`[clPrompter] Output append failed: ${text}`);
            }
        }
    };

    const commandEntryDebugLog = (message: string): void => {
        if (isCommandEntryDebugLoggingEnabled()) {
            safeOutputAppendLine(message);
        }
    };

    const setConnectedContext = async (connected: boolean, reason: string): Promise<void> => {
        await vscode.commands.executeCommand('setContext', 'clprompter.connected', connected);
        commandEntryDebugLog(`[Cmd Entry][Context] clprompter.connected=${connected} reason=${reason}`);
    };

    const setIbmiLoadedContext = async (loaded: boolean, reason: string): Promise<void> => {
        await vscode.commands.executeCommand('setContext', 'clprompter.ibmiLoaded', loaded);
        commandEntryDebugLog(`[Cmd Entry][Context] clprompter.ibmiLoaded=${loaded} reason=${reason}`);
    };

    const sharedJobManager = new CommandEntryJobManager(commandEntryOutput, context);
    const sharedCommandService = new CommandEntryService(sharedJobManager, context);
    sharedCommandEntryJobManager = sharedJobManager;
    sharedCommandEntryService = sharedCommandService;
    const multiSqlJob = createMultiSqlJobApi(
        () => code4i?.instance?.getConnection(),
        sharedJobManager,
        sharedCommandService,
        commandEntryOutput
    );
    const commandEntry = new CommandEntryViewProvider(
        context,
        () => code4i?.instance?.getConnection(),
        {
            output: commandEntryOutput,
            jobManager: sharedJobManager,
            service: sharedCommandService
        }
    );
    sharedCommandEntryViewProvider = commandEntry;

    const redactConfigValue = (key: string, value: unknown): unknown => {
        if (/pass|secret|token|apikey|api_key|pwd|credential/i.test(key)) {
            return '<redacted>';
        }
        return value;
    };

    const logMapepireConnectionDump = (conn: any, reason: string): void => {
        if (!isCommandEntryDebugLoggingEnabled()) {
            return;
        }
        if (!conn) {
            commandEntryDebugLog(`[Cmd Entry][MapepireDump] ${reason} no active connection`);
            return;
        }

        const config = conn.getConfig?.() ?? {};
        const configKeys = Object.keys(config)
            .filter(key => key.toLowerCase().includes('mapepire'))
            .sort();
        const configPairs = configKeys.map(key => `${key}=${JSON.stringify(redactConfigValue(key, config[key]))}`);

        const sharedJobId = String(conn.getSqlJobId?.() ?? '<none>');
        const sharedJobStatus = String(conn.sqlJob?.getStatus?.() ?? '<unknown>');
        const sqlRunnerAvailable = Boolean(conn.sqlRunnerAvailable?.());
        const host = String(conn.currentHost ?? '<unknown-host>');
        const user = String(conn.currentUser ?? '<unknown-user>');
        const connectionName = String(conn.currentConnectionName ?? '<unknown-connection>');

        commandEntryDebugLog(
            `[Cmd Entry][MapepireDump] ${reason} connection=${connectionName} user=${user} host=${host} sqlRunnerAvailable=${sqlRunnerAvailable} sharedJobStatus=${sharedJobStatus} sharedJobId=${sharedJobId}`
        );
        commandEntryDebugLog(
            `[Cmd Entry][MapepireDump] ${reason} config ${configPairs.length > 0 ? configPairs.join(', ') : '<no mapepire keys in connection config>'}`
        );
    };

    logCommandEntryTitleMenuState();

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(CommandEntryViewProvider.viewType, commandEntry, {
            webviewOptions: {
                retainContextWhenHidden: true
            }
        }),
        registerCodeSnippetManagerView(context, commandEntry, commandEntryDebugLog),
        { dispose: () => { void commandEntry.dispose(); } },
        vscode.commands.registerCommand('clprompter.openCommandEntry', async () => {
            await context.workspaceState.update('clprompter.commandEntryTouchedThisSession', true);
            await applyCommandEntryStartupVisibility();
            void commandEntry.handleConnectionAvailable(code4i?.instance?.getConnection(), { autoInitializeDedicatedJob: true });
            await revealCommandEntryContainer();
            commandEntry.focus();
        }),
        vscode.commands.registerCommand('clprompter.closeCommandEntry', async () => {
            await context.workspaceState.update('clprompter.commandEntryTouchedThisSession', false);
            await setCommandEntryPanelAvailable(false);
            await vscode.commands.executeCommand('workbench.action.closePanel');
        }),
        vscode.commands.registerCommand('clprompter.runCommandEntry', () => commandEntry.requestRun()),
        vscode.commands.registerCommand('clprompter.promptCommandEntry', () => commandEntry.requestPrompt()),
        vscode.commands.registerCommand('clprompter.cancelCommandEntry', () => commandEntry.requestCancel()),
        vscode.commands.registerCommand('clprompter.startNewCommandEntryJob', () => commandEntry.requestStartNewJob()),
        vscode.commands.registerCommand('clprompter.useSharedCommandEntrySqlJob', () => {
            void vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.usePrivateSqlJob', false);
            commandEntry.requestUseSharedSqlJob();
        }),
        vscode.commands.registerCommand('clprompter.usePrivateCommandEntrySqlJob', () => {
            void vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.usePrivateSqlJob', true);
            commandEntry.requestUsePrivateSqlJob();
        }),
        ...(() => { registerRunInCommandEntry(context, commandEntry); return []; })(),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.viewHistory', () => commandEntry.requestViewHistory()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.toggleMessageDetails', () => commandEntry.requestToggleMessageDetails()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.toggleSqlLog', () => {
            const config = vscode.workspace.getConfiguration('clPrompter');
            const next = !config.get<boolean>('cmdEntryRecordSqlStmtsToLog', false);
            void vscode.commands.executeCommand('setContext', 'clprompter.commandEntry.logSqlStatements', next);
            commandEntry.requestToggleSqlStatementsToCommandLog();
        }),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.toggleSqlLogChecked', () =>
            vscode.commands.executeCommand('clprompter.commandEntry.menu.toggleSqlLog')),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.clearHistoryAndMessages', () => commandEntry.requestClearHistoryAndMessages()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.clearSqlHistoryAndMessages', () => commandEntry.requestClearSqlHistoryAndMessages()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.clearSqlLogMessages', () => commandEntry.requestClearSqlLogMessages()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.displayActiveJoblog', () => commandEntry.requestDisplayJoblogForActiveSqlJob()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.openConnectionSettings', () => commandEntry.requestOpenConnectionSettings()),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.setRunModeRun', () => {
            void syncRunModeMenuContexts('*RUN');
            commandEntry.requestSetRunMode('*RUN');
        }),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.setRunModeRunChecked', () =>
            vscode.commands.executeCommand('clprompter.commandEntry.menu.setRunModeRun')),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.setRunModeLimit', () => {
            void syncRunModeMenuContexts('*LIMIT');
            commandEntry.requestSetRunMode('*LIMIT');
        }),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.setRunModeLimitChecked', () =>
            vscode.commands.executeCommand('clprompter.commandEntry.menu.setRunModeLimit')),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.setRunModeCheck', () => {
            void syncRunModeMenuContexts('*CHECK');
            commandEntry.requestSetRunMode('*CHECK');
        }),
        vscode.commands.registerCommand('clprompter.commandEntry.menu.setRunModeCheckChecked', () =>
            vscode.commands.executeCommand('clprompter.commandEntry.menu.setRunModeCheck')),
        vscode.commands.registerCommand('clprompter.commandEntry.title.openHelp', () => commandEntry.requestOpenHelp()),
        vscode.commands.registerCommand('clprompter.commandEntry.title.openSettings', () => commandEntry.requestOpenSettings()),
        vscode.commands.registerCommand('clprompter.commandEntry.title.openMoreActions', () => commandEntry.requestOpenConnectionSettings()),
        vscode.commands.registerCommand('clprompter.clearCommandEntry', () => commandEntry.clear()),
        vscode.commands.registerCommand('clprompter.exportCodeSnippets', () => commandEntry.requestExportCodeSnippets()),
        vscode.commands.registerCommand('clprompter.importCodeSnippets', () => commandEntry.requestImportCodeSnippets())
    );

    await applyCommandEntryStartupVisibility();

    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        const refreshMenuToggleContexts = event.affectsConfiguration('clPrompter.cmdEntryRecordSqlStmtsToLog')
            || event.affectsConfiguration('clPrompter.cmdEntrySQLUseSharedJob')
            || event.affectsConfiguration('clPrompter.cmdEntryUseSharedSQLJob');

        if (refreshMenuToggleContexts) {
            void syncCommandEntryMenuToggleContexts();
        }

        if (event.affectsConfiguration('clPrompter.cmdEntryDisplay')) {
            void applyCommandEntryStartupVisibility();
        }
    }));

    baseExtension = extensions.getExtension<CodeForIBMi>("halcyontechltd.code-for-ibmi");
    if (baseExtension) {
        if (!baseExtension.isActive) {
            await baseExtension.activate();
        }
        await setIbmiLoadedContext(true, 'code-for-ibmi-activated');
        code4i = baseExtension.exports;
        let commandEntryConnectionHydrated = false;

        const hydrateCommandEntryFromConnection = async (reason: string, attempt?: number): Promise<boolean> => {
            if (commandEntryConnectionHydrated) {
                return true;
            }

            const connection = code4i?.instance?.getConnection();
            if (!connection) {
                return false;
            }

            commandEntryConnectionHydrated = true;
            if (reason === 'startup-connection-recheck') {
                const attemptText = typeof attempt === 'number' ? ` attempt=${attempt}` : '';
                safeOutputAppendLine(`[Cmd Entry][Startup] Delayed IBM i connection detected on startup recheck${attemptText}; applied Command Entry visibility.`);
            }
            await setConnectedContext(true, reason);
            await prioritizeCommandEntryPanelOnConnect();
            void commandEntry.handleConnectionAvailable(connection, { autoInitializeDedicatedJob: true });
            return true;
        };

        const scheduleStartupConnectionHydration = (): void => {
            const maxAttempts = 32;
            let attempts = 0;
            const timer = setInterval(() => {
                attempts += 1;
                void (async () => {
                    const hydrated = await hydrateCommandEntryFromConnection('startup-connection-recheck', attempts);
                    if (hydrated || attempts >= maxAttempts) {
                        clearInterval(timer);
                    }
                })();
            }, 500);
            context.subscriptions.push({ dispose: () => clearInterval(timer) });
        };

        const safeRegisterCode4iComponent = (label: string, component: unknown): void => {
            try {
                code4i.componentRegistry.registerComponent(context, component as any);
            } catch (error) {
                console.error(`[clPrompter] registerComponent failed (${label}):`, error);
            }
        };

        const safeSubscribeCode4iEvent = (
            eventName: 'connected' | 'disconnected',
            subscriptionId: string,
            callback: () => void
        ): void => {
            try {
                code4i.instance.subscribe(context, eventName, subscriptionId, callback);
            } catch (error) {
                console.error(`[clPrompter] subscribe failed event=${eventName} id=${subscriptionId}:`, error);
            }
        };

        const hostInstallPolicy = new HostComponentInstallPolicy(context.globalState, context.extension.packageJSON.version);
        const cmdHelpChecker = new CmdHelpChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('CmdHelpChecker', cmdHelpChecker);
        const cmdXmlChecker = new CmdXmlChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('CmdXmlChecker', cmdXmlChecker);
        const cmdRunChecker = new CmdRunChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('CmdRunChecker', cmdRunChecker);
        const jobAttrChecker = new JobAttrChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('JobAttrChecker', jobAttrChecker);
        const jobLiblChecker = new JobLiblChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('JobLiblChecker', jobLiblChecker);
        const chkAuthChecker = new ChkAuthChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('ChkAuthChecker', chkAuthChecker);
        const cmdCheckChecker = new CmdCheckChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('CmdCheckChecker', cmdCheckChecker);
        const dltObjChecker = new DltObjChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('DltObjChecker', dltObjChecker);
        const lastSplfChecker = new LastSplfChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('LastSplfChecker', lastSplfChecker);
        const objAttrChecker = new ObjAttrChecker(hostInstallPolicy);
        safeRegisterCode4iComponent('ObjAttrChecker', objAttrChecker);

        const hostComponents = [cmdHelpChecker, cmdXmlChecker, cmdRunChecker, jobAttrChecker,
            jobLiblChecker, chkAuthChecker, cmdCheckChecker, dltObjChecker, lastSplfChecker, objAttrChecker];
        context.subscriptions.push(vscode.commands.registerCommand('clprompter.retryHostComponentInstallation', async () => {
            const connection = code4i?.instance?.getConnection();
            if (!connection) {
                vscode.window.showWarningMessage(vscode.l10n.t('Connect to an IBM i host before retrying host component installation.'));
                return;
            }
            try {
                await hostInstallPolicy.reset(hostComponents.map(component => component.getInstallAttemptKey(connection)));
                await vscode.window.withProgress({
                    location: vscode.ProgressLocation.Notification,
                    title: vscode.l10n.t('Checking CL Prompter host components in {0}', getUDTFLibrary(connection)),
                    cancellable: false
                }, async () => {
                    const results = await Promise.allSettled(hostComponents.map(component => component.retryInstallation(connection)));
                    const failed = results.flatMap((result, index) => {
                        const component = hostComponents[index];
                        const status = result.status === 'fulfilled' ? result.value.status : 'Error';
                        safeOutputAppendLine(`[clPrompter] Host component retry: ${component.PGM_NAME} in ${getUDTFLibrary(connection)}: ${status}`);
                        return status === 'Installed' ? [] : [component.PGM_NAME];
                    });
                    if (failed.length > 0) {
                        vscode.window.showWarningMessage(vscode.l10n.t(
                            'Host component installation failed for: {0}. Check compiler availability, permissions, and the CL Prompter output. Automatic retries are disabled until the next extension update or a manual retry.',
                            failed.join(', ')));
                    } else {
                        vscode.window.showInformationMessage(vscode.l10n.t('CL Prompter host components are up to date in {0}.', getUDTFLibrary(connection)));
                    }
                });
            } catch (error) {
                vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
            }
        }));

        // If the extension activates while a connection is already live (e.g. lazy
        // activation), the ComponentManager won't have called our component for the
        // current session. Run the check manually here so it still installs.
        // Guard prevents a concurrent run when the ComponentManager is already running it.
        let cmdHelpCheckRunning = false;
        const runCmdHelpCheck = async () => {
            if (cmdHelpCheckRunning) { return; }
            cmdHelpCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await cmdHelpChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await cmdHelpChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] CmdHelpChecker manual check failed: ${e}`);
            } finally {
                cmdHelpCheckRunning = false;
            }
        };

        let cmdXmlCheckRunning = false;
        const runCmdXmlCheck = async () => {
            if (cmdXmlCheckRunning) { return; }
            cmdXmlCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await cmdXmlChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await cmdXmlChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] CmdXmlChecker manual check failed: ${e}`);
            } finally {
                cmdXmlCheckRunning = false;
            }
        };

        let cmdRunCheckRunning = false;
        const runCmdRunCheck = async () => {
            if (cmdRunCheckRunning) { return; }
            cmdRunCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await cmdRunChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await cmdRunChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] CmdRunChecker manual check failed: ${e}`);
            } finally {
                cmdRunCheckRunning = false;
            }
        };

        let jobAttrCheckRunning = false;
        const runJobAttrCheck = async () => {
            if (jobAttrCheckRunning) { return; }
            jobAttrCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await jobAttrChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await jobAttrChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] JobAttrChecker manual check failed: ${e}`);
            } finally {
                jobAttrCheckRunning = false;
            }
        };

        let chkAuthCheckRunning = false;
        let jobLiblCheckRunning = false;
        const runJobLiblCheck = async () => {
            if (jobLiblCheckRunning) { return; }
            jobLiblCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await jobLiblChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await jobLiblChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] JobLiblChecker manual check failed: ${e}`);
            } finally {
                jobLiblCheckRunning = false;
            }
        };

        const runChkAuthCheck = async () => {
            if (chkAuthCheckRunning) { return; }
            chkAuthCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await chkAuthChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await chkAuthChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] ChkAuthChecker manual check failed: ${e}`);
            } finally {
                chkAuthCheckRunning = false;
            }
        };

        let cmdCheckCheckRunning = false;
        const runCmdCheckCheck = async () => {
            if (cmdCheckCheckRunning) { return; }
            cmdCheckCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await cmdCheckChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await cmdCheckChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] CmdCheckChecker manual check failed: ${e}`);
            } finally {
                cmdCheckCheckRunning = false;
            }
        };

        let dltObjCheckRunning = false;
        const runDltObjCheck = async () => {
            if (dltObjCheckRunning) { return; }
            dltObjCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await dltObjChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await dltObjChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] DltObjChecker manual check failed: ${e}`);
            } finally {
                dltObjCheckRunning = false;
            }
        };

        let lastSplfCheckRunning = false;
        const runLastSplfCheck = async () => {
            if (lastSplfCheckRunning) { return; }
            lastSplfCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await lastSplfChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await lastSplfChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] LastSplfChecker manual check failed: ${e}`);
            } finally {
                lastSplfCheckRunning = false;
            }
        };

        let objAttrCheckRunning = false;
        const runObjAttrCheck = async () => {
            if (objAttrCheckRunning) { return; }
            objAttrCheckRunning = true;
            try {
                const conn = code4i?.instance?.getConnection();
                if (!conn) { return; }
                const state = await objAttrChecker.getRemoteState(conn, '');
                if (state.status !== 'Installed') {
                    await objAttrChecker.update(conn, '');
                }
            } catch (e) {
                console.error(`[clPrompter] ObjAttrChecker manual check failed: ${e}`);
            } finally {
                objAttrCheckRunning = false;
            }
        };

        // Subscribe to IBM i connection events.
        // On disconnect: clear the XML cache so stale definitions from the previous
        // IBM i system are never reused after reconnecting to a different system.

        // Keep-alive: send a lightweight SQL ping to the Mapepire SQL job on a regular
        // interval so IBM i doesn't recycle the service job during idle periods.
        // Users can disable or retime it via clPrompter.cmdEntryKeepAliveEnabled / cmdEntryKeepAliveIntervalSeconds.
        // Without this, opening a second source member after a short pause causes a
        // ~17-20s cold-start while the JVM/JDBC connection is re-established.
        let keepAliveInterval: ReturnType<typeof setInterval> | undefined;

        const startKeepAlive = () => {
            if (keepAliveInterval) { clearInterval(keepAliveInterval); }
            const keepAliveSettings = getKeepAliveSettings();
            if (!keepAliveSettings.enabled) {
                commandEntryDebugLog('[Cmd Entry][KeepAlive] disabled by clPrompter.cmdEntryKeepAliveEnabled=false');
                return;
            }

            keepAliveInterval = setInterval(async () => {
                const conn = code4i?.instance?.getConnection();
                if (!conn || !conn.sqlRunnerAvailable()) { return; }

                // Skip the ping if the SQLJob is already busy — another query is in-flight,
                // which itself proves the connection is alive.  No need to queue behind it.
                const jobStatus: string | undefined = (conn as any).sqlJob?.getStatus?.();
                if (jobStatus === 'busy') {
                    return;
                }
                try {
                    // A lightweight SQL ping is sufficient — CMD_XML uses ACTGRP(*CALLER)
                    // so it lives in the Mapepire job's activation group and needs no
                    // separate warming.  We only need to keep the SQLJob itself alive so
                    // IBM i doesn't recycle the service job during idle periods.
                    await conn.runSQL(`VALUES 1`);
                    commandEntry.refreshSqlJobId(conn as any);
                } catch (err: any) {
                    // The keep-alive failed.  The most common cause is that the Mapepire
                    // SQLJob died (IBM i recycled the service job after an idle period).
                    // When that happens, sshSqlJob.end() sets channel=undefined and
                    // status=ENDED, but IBMi.sqlJob still points at the dead object and
                    // sqlRunnerAvailable() still returns true — so we land here.
                    //
                    // PoC WORKAROUND (pending upstream fix in Code for IBM i):
                    //   IBMi.getComponent() is public; Mapepire.newJob() is public.
                    //   The only missing piece is a public IBMi.restartSqlJob() method.
                    //   Until that exists we use a type-cast to reach the private field.
                    //
                    // RECOMMENDED Code for IBM i API addition:
                    //   public async restartSqlJob(): Promise<void> {
                    //     const mapepire = await this.getComponent<Mapepire>(Mapepire.ID);
                    //     if (mapepire) { this.sqlJob = await mapepire.newJob(this); }
                    //   }
                    //
                    // ALSO RECOMMENDED: sqlRunnerAvailable() should check job status:
                    //   return this.sqlJob !== undefined
                    //       && this.sqlJob.getStatus() !== JobStatus.ENDED;
                    const deadJobMsg = ['not yet setup', 'ended', 'not started'];
                    const isDeadJob = deadJobMsg.some(s => err?.message?.toLowerCase().includes(s));
                    commandEntryOutput.appendLine(`[Cmd Entry][KeepAlive] ping failed message=${err?.message ?? String(err)} deadJobDetected=${isDeadJob}`);
                    commandEntry.refreshSqlJobId(conn as any);
                    if (!isDeadJob) { return; } // unrelated error — leave it

                    // Do not manually create/restart SQL jobs here. Let Code for IBM i own
                    // shared SQL job lifecycle so status-bar state stays authoritative.
                    console.warn('[clPrompter] keep-alive: SQLJob appears dead; manual restart is disabled.');
                    commandEntryOutput.appendLine('[Cmd Entry][KeepAlive] shared SQL job appears dead; manual restart is disabled (owned by Code for IBM i).');
                }
            }, keepAliveSettings.intervalMs);
        };

        const stopKeepAlive = () => {
            if (keepAliveInterval) {
                clearInterval(keepAliveInterval);
                keepAliveInterval = undefined;
            }
        };

        context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('clPrompter.cmdEntryKeepAliveEnabled')
                || event.affectsConfiguration('clPrompter.cmdEntryKeepAliveIntervalSeconds')) {
                startKeepAlive();
            }
        }));

        /**
         * Pre-loads the command XML definition (CMD_XML UDTF → _xmlCache) for every
         * command in the prefetchCommands setting.
         *
         * XML warm uses Mapepire (fast, ~500 ms each) with no progress toast.
         * All commands run in parallel — total wall-clock time ≈ one command.
         */
        const prefetch = (): void => {
            const config = vscode.workspace.getConfiguration('clPrompter');
            const raw: string = config.get('prefetchCommands', '');
            if (!raw.trim()) { return; }

            const cmds = raw.split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
            if (cmds.length === 0) { return; }

            (async () => {
                const conn = code4i?.instance?.getConnection();
                if (!conn) {
                    return;
                }

                try {
                    // Run all XML warms in parallel — each uses its own SSH exec channel so
                    // there is no serialization penalty. Total wall-clock time ≈ one command.
                    await Promise.allSettled(cmds.map(cmd => warmXmlCache(cmd)));
                } catch (err) {
                    console.log(`[clPrompter] prefetch failed: ${String(err)}`);
                }
            })();
        };

        safeSubscribeCode4iEvent('connected', 'clPrompter-connected-context', () => {
            commandEntryConnectionHydrated = true;
            void setConnectedContext(true, 'ibmi-connected-event');
            void prioritizeCommandEntryPanelOnConnect();
            void commandEntry.handleConnectionAvailable(code4i?.instance?.getConnection(), { autoInitializeDedicatedJob: true });
        });
        safeSubscribeCode4iEvent('connected', 'clPrompter-mapepire-dump', () => {
            const conn = code4i?.instance?.getConnection();
            logMapepireConnectionDump(conn as any, 'connected-event');
        });
        safeSubscribeCode4iEvent('connected', 'clPrompter-command-entry-startup-mode', () => {
            void prioritizeCommandEntryPanelOnConnect();
        });
        safeSubscribeCode4iEvent('connected', 'clPrompter-keepalive-start', startKeepAlive);
        safeSubscribeCode4iEvent('connected', 'clPrompter-prefetch', prefetch);
        // Patch runSQL on every new connection so we can log what external SQL is
        // competing for the shared Mapepire job when we detect a "busy" SQLJob.
        safeSubscribeCode4iEvent('connected', 'clPrompter-patch-runsql', () => {
            const conn = code4i?.instance?.getConnection();
            if (conn) { patchRunSQL(conn as any); }
        });
        // NOTE: no 'connected' subscriber for runCmdHelpCheck — the ComponentManager
        // handles new connections automatically (it calls getRemoteState/update on all
        // registered components at connect time). The manual call below handles only
        // the case where the extension activates into an already-live session.
        safeSubscribeCode4iEvent('disconnected', 'clPrompter-connected-context', () => {
            commandEntryConnectionHydrated = false;
            void setConnectedContext(false, 'ibmi-disconnected-event');
        });
        safeSubscribeCode4iEvent('disconnected', 'clPrompter-command-entry-cleanup', () => {
            void (async () => {
                try {
                    await sharedCommandService.closeSqlSession();
                    await sharedJobManager.dispose();
                    commandEntry.refreshSqlJobId();
                    safeOutputAppendLine('[Cmd Entry] Disconnected: private SQL job and SQL session state cleaned up.');
                } catch (error) {
                    safeOutputAppendLine(`[Cmd Entry] Disconnected cleanup warning: ${error instanceof Error ? error.message : String(error)}`);
                }
            })();
        });
        safeSubscribeCode4iEvent('disconnected', 'clPrompter-keepalive-stop', stopKeepAlive);

        // Start immediately if already connected when the extension activates.
        if (code4i.instance.getConnection()) {
            const initialConnection = code4i.instance.getConnection() as any;
            commandEntryConnectionHydrated = true;
            void setConnectedContext(true, 'activate-existing-connection');
            void commandEntry.handleConnectionAvailable(initialConnection, { autoInitializeDedicatedJob: true });
            void applyCommandEntryStartupVisibility();
            patchRunSQL(initialConnection);
            logMapepireConnectionDump(initialConnection, 'activate-existing-connection');
            startKeepAlive();
            // Run UDTF checks in parallel, then prefetch — serialized relative
            // to prefetch so upload/compile steps don't race for SSH channels.
            Promise.allSettled([
                runCmdHelpCheck(),
                runCmdXmlCheck(),
                runCmdRunCheck(),
                runJobAttrCheck(),
                runJobLiblCheck(),
                runChkAuthCheck(),
                runCmdCheckCheck(),
                runDltObjCheck(),
                runLastSplfCheck(),
                runObjAttrCheck()
            ]).finally(() => prefetch());
        } else {
            scheduleStartupConnectionHydration();
        }

        // Ensure the interval is cleared when the extension is deactivated.
        context.subscriptions.push({ dispose: stopKeepAlive });

        safeSubscribeCode4iEvent('disconnected', 'clPrompter-cache-clear', () => {
            clearCMDXMLCache();
            clpDocCache.clear();
            clpHelpCache.clear();
        });
    } else {
        await setIbmiLoadedContext(false, 'code-for-ibmi-not-found');
        await setConnectedContext(false, 'code-for-ibmi-not-found');
        vscode.window.showErrorMessage(vscode.l10n.t('Code for IBM i extension is not installed or not found.'));
    }
    try {
        console.log('CL Prompter extension activated');
        safeOutputAppendLine('[clPrompter] Status: activated');

        const startupConfig = vscode.workspace.getConfiguration('clPrompter');
        if (!startupConfig.get<boolean>('enableF4Key', true)) {
            void showF4DisabledPrompt('startup');
        }

        context.subscriptions.push(
            vscode.commands.registerCommand('clPrompter.clPrompter', async () => {
                const config = vscode.workspace.getConfiguration('clPrompter');
                if (!config.get('enableF4Key')) {
                    await showF4DisabledPrompt('invoke');
                    return;
                }
                await ClPromptPanel.createOrShow(context.extensionUri);
            })
        );

        // Register Format CL Current Command
        context.subscriptions.push(
            vscode.commands.registerCommand('clPrompter.formatCurrentCommand', async () => {
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    vscode.window.showInformationMessage(vscode.l10n.t('No active editor'));
                    return;
                }

                const document = editor.document;

                // Only activate for supported languages
                const supportedLangs = ['clle', 'clp', 'cl', 'cmd', 'bnd'];
                if (!supportedLangs.includes(document.languageId)) {
                    vscode.window.showInformationMessage(vscode.l10n.t('CL Prompter: Not a supported IBM i source type.'));
                    return;
                }

                // Extract the current command range
                const commandInfo = collectCLCmd(editor);
                if (!commandInfo || !commandInfo.command) {
                    vscode.window.showInformationMessage(vscode.l10n.t('No CL command found at cursor'));
                    return;
                }

                // Get format options from configuration
                const config = vscode.workspace.getConfiguration('clPrompter');
                const formatOptions: FormatOptions = {
                    cvtcase: config.get('convertCmdAndParmNameCase', '*UPPER') as '*UPPER' | '*LOWER' | '*NONE',
                    indrmks: config.get('formatIndentComments', '*YES') as '*NO' | '*YES',
                    labelpos: config.get('formatLabelPosition', 2),
                    bgncol: config.get('formatCmdPosition', 14),
                    indcol: config.get('formatKwdPosition', 25),
                    indcont: config.get('formatContinuePosition', 27)
                };

                // Get the lines for the command
                const allLines: string[] = [];
                for (let i = commandInfo.startLine; i <= commandInfo.endLine; i++) {
                    allLines.push(document.lineAt(i).text);
                }

                // Format the command
                const formatted = formatCLSource(allLines, formatOptions, 0);

                // Replace in the editor
                await editor.edit(editBuilder => {
                    const range = new vscode.Range(
                        commandInfo.startLine, 0,
                        commandInfo.endLine, document.lineAt(commandInfo.endLine).text.length
                    );
                    editBuilder.replace(range, formatted.join('\n'));
                });

                vscode.window.showInformationMessage(vscode.l10n.t('CL command formatted'));
            })
        );

        // Register Format CL Selection
        context.subscriptions.push(
            vscode.commands.registerCommand('clPrompter.formatSelection', async () => {
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    vscode.window.showInformationMessage(vscode.l10n.t('No active editor'));
                    return;
                }

                const document = editor.document;

                // Only activate for supported languages
                const supportedLangs = ['clle', 'clp', 'cl', 'cmd', 'bnd'];
                if (!supportedLangs.includes(document.languageId)) {
                    vscode.window.showInformationMessage(vscode.l10n.t('CL Prompter: Not a supported IBM i source type.'));
                    return;
                }

                const selection = editor.selection;

                // Get format options from configuration
                const config = vscode.workspace.getConfiguration('clPrompter');
                const formatOptions: FormatOptions = {
                    cvtcase: config.get('convertCmdAndParmNameCase', '*UPPER') as '*UPPER' | '*LOWER' | '*NONE',
                    indrmks: config.get('formatIndentComments', '*YES') as '*NO' | '*YES',
                    labelpos: config.get('formatLabelPosition', 2),
                    bgncol: config.get('formatCmdPosition', 14),
                    indcol: config.get('formatKwdPosition', 25),
                    indcont: config.get('formatContinuePosition', 27)
                };

                // Determine the line range to format. With an active selection, format the
                // selected lines. With no selection (caret only), format the CL command
                // under the caret (resolved via collectCLCmd, including continuations).
                let startLine: number;
                let endLine: number;
                if (selection.isEmpty) {
                    const commandInfo = collectCLCmd(editor);
                    if (!commandInfo || !commandInfo.command) {
                        vscode.window.showInformationMessage(vscode.l10n.t('No CL command found at cursor'));
                        return;
                    }
                    startLine = commandInfo.startLine;
                    endLine = commandInfo.endLine;
                } else {
                    startLine = selection.start.line;
                    endLine = selection.end.line;
                }

                // Collect the target lines. Expand to full lines so every statement
                // touching the range is included.
                const selectedLines: string[] = [];
                for (let i = startLine; i <= endLine; i++) {
                    selectedLines.push(document.lineAt(i).text);
                }

                // formatCLSource walks each statement within the array via
                // collectCLCmdFromLine (statement start/end + continuations), so all
                // CL commands that fall within the selection are formatted in turn.
                const formatted = formatCLSource(selectedLines, formatOptions, 0);

                await editor.edit(editBuilder => {
                    const range = new vscode.Range(
                        startLine, 0,
                        endLine, document.lineAt(endLine).text.length
                    );
                    editBuilder.replace(range, formatted.join('\n'));
                });

                vscode.window.showInformationMessage(vscode.l10n.t('CL selection formatted'));
            })
        );

        // Register Format CL Entire File
        context.subscriptions.push(
            vscode.commands.registerCommand('clPrompter.formatEntireFile', async () => {
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    vscode.window.showInformationMessage(vscode.l10n.t('No active editor'));
                    return;
                }

                const document = editor.document;

                // Only activate for supported languages
                const supportedLangs = ['clle', 'clp', 'cl', 'bnd'];
                if (!supportedLangs.includes(document.languageId)) {
                    vscode.window.showInformationMessage(vscode.l10n.t('CL Prompter: Not a supported IBM i source type.'));
                    return;
                }

                // Get format options from configuration
                const config = vscode.workspace.getConfiguration('clPrompter');
                const formatOptions: FormatOptions = {
                    cvtcase: config.get('convertCmdAndParmNameCase', '*UPPER') as '*UPPER' | '*LOWER' | '*NONE',
                    indrmks: config.get('formatIndentComments', '*YES') as '*NO' | '*YES',
                    labelpos: config.get('formatLabelPosition', 2),
                    bgncol: config.get('formatCmdPosition', 14),
                    indcol: config.get('formatKwdPosition', 25),
                    indcont: config.get('formatContinuePosition', 27)
                };

                // Get all lines
                const allLines: string[] = [];
                for (let i = 0; i < document.lineCount; i++) {
                    allLines.push(document.lineAt(i).text);
                }

                // Format the entire file
                const formatted = formatCLSource(allLines, formatOptions, 0);

                // Replace entire document
                await editor.edit(editBuilder => {
                    const range = new vscode.Range(
                        0, 0,
                        document.lineCount - 1, document.lineAt(document.lineCount - 1).text.length
                    );
                    editBuilder.replace(range, formatted.join('\n'));
                });

                vscode.window.showInformationMessage(vscode.l10n.t('CL file formatted'));
            })
        );


    } catch (error) {
        console.error('[clPrompter] Activation error:', error);
        vscode.window.showErrorMessage(vscode.l10n.t('Activation failed: {error}', { error: String(error) }));
    }

    // Initialize the standalone CLPrompter API for external extensions
    // This must be done after ClPromptPanel is defined.
    // Keep the registration additive and non-breaking: a consumer may supply its own
    // handler or let the built-in UI act as the default fallback.
    initializePrompter(ClPromptPanel, context.extensionUri);
    registerCLPrompterHandler(async (command: string, options?: CLPrompterOptions) => {
        return await CLPrompter(context.extensionUri, command, options);
    }, context.extensionUri);

    const commandPrompterRegistration = code4i?.registerCommandPrompter?.(async commandToPrompt => {
        const result = await CLPrompter(commandToPrompt);
        return result.action === 'submit' ? result.command : undefined;
    });
    if (commandPrompterRegistration) {
        context.subscriptions.push(commandPrompterRegistration);
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('clPrompter.registerPromptHandler', (handler?: ((command: string, options?: CLPrompterOptions) => Promise<CLPrompterResult> | CLPrompterResult) | undefined) => {
            registerCLPrompterHandler(handler, context.extensionUri);
            return true;
        }),
        vscode.commands.registerCommand('clPrompter.unregisterPromptHandler', () => {
            unregisterCLPrompterHandler();
            return true;
        }),
        vscode.commands.registerCommand('clPrompter.promptWithRegisteredHandler', async (command: string, options?: CLPrompterOptions) => {
            return await promptWithRegisteredCLPrompter(command, options);
        })
    );

    // Return API for external extensions
    return {
        CLPrompter,
        CLPrompterCallback,
        multiSqlJob,
        registerCLPrompterHandler,
        unregisterCLPrompterHandler,
        promptWithRegisteredCLPrompter
    };
}


export class ClPromptPanel {
    /** Map from source-file URI string → open prompter panel (one per file). */
    public static panels = new Map<string, ClPromptPanel>();
    private readonly _panel: vscode.WebviewPanel;
    private readonly _extensionUri: vscode.Uri;
    private _panelKey: string = '';
    private _disposables: vscode.Disposable[] = [];
    private _editor: vscode.TextEditor | undefined;
    private _selection: vscode.Selection | undefined;
    private _documentUri: vscode.Uri | undefined;

    // ✅ Added method to reset webview state
    public resetWebviewState() {
        // ✅ Check if panel exists and use try-catch for webview access
        if (this._panel) {
            try {
                this._panel.webview.postMessage({ type: 'reset' });
            } catch (error) {
                console.warn('[clPrompter] Could not send reset message - webview may be disposed:', error);
            }
        } else {
            console.warn('[clPrompter] Cannot reset webview state - panel is null');
        }
    }

    /**
     * Called when the user finishes with the prompter (submit or cancel).
     * For nested prompters, disposes the panel (they are ephemeral).
     * For main prompters, keeps the panel alive but resets its webview state so
     * it can be reused instantly on the next prompt without creating a new webview panel.
     */
    private onUserClose(): void {
        this._panel.dispose();
    }

    /**
     * Creates a nested prompter for CMD/CMDSTR parameters
     * Returns a promise that resolves with the completed command string (unformatted)
     */
    public static async promptNestedCommand(extensionUri: vscode.Uri, commandString: string, parentPanel: ClPromptPanel): Promise<string | null> {
        return new Promise<string | null>(async (resolve) => {
            // Use the parent panel's view column to overlay in the same location
            const column = parentPanel._panel.viewColumn ?? vscode.ViewColumn.One;

            let cmdName = extractCmdName(commandString);
            const cmdLabel = extractCmdLabel(commandString);

            // Handle label-only lines in nested context
            if (!cmdName && cmdLabel) {
                resolve(cmdLabel + ':');
                return;
            }

            if (!cmdName) {
                cmdName = (await askUserForCMDToPrompt(commandString)).toString();
            }
            if (!cmdName || cmdName.trim() === '') {
                resolve(null);
                return;
            }

            const xml = await getCMDXML(cmdName);

            // Extract command prompt from XML for panel title
            let cmdPrompt = '';
            try {
                const parser = new DOMParser();
                const xmlDoc = parser.parseFromString(xml, 'application/xml');
                const cmdNodes = xmlDoc.getElementsByTagName('Cmd');
                if (cmdNodes.length > 0) {
                    cmdPrompt = cmdNodes[0].getAttribute('Prompt') || '';
                }
            } catch (err) {
                console.error('[clPrompter] Failed to parse XML for command prompt:', err);
            }

            const panel = vscode.window.createWebviewPanel(
                'clPrompterNested',
                `${cmdName} Prompt (nested)`,
                column,
                {
                    enableScripts: true,
                    retainContextWhenHidden: true,
                    localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')]
                }
            );

            const nestedPanel = new ClPromptPanel(
                panel, extensionUri, cmdName, cmdLabel, xml, undefined, undefined, commandString, undefined, true, resolve, false);

            // Ensure promise resolves if panel is disposed without submitting
            panel.onDidDispose(() => {
                // If not already resolved, resolve with null
                try {
                    resolve(null);
                } catch (e) {
                    // Promise already resolved, ignore
                }

                // Reveal and restore the parent panel when nested panel closes
                parentPanel._panel.reveal(column, false);
            });
        });
    }

    // ✅ Update createOrShow method around line 85
    public static async createOrShow(extensionUri: vscode.Uri): Promise<void> {
        const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;

        let fullCmd = '';
        let commandRange: { startLine: number; endLine: number } | undefined;
        let cmdComment: string | undefined;

        const editor = vscode.window.activeTextEditor;
        if (editor) {
            // ✅ Use extractFullCLCmd for the command string
            const cmdResult = collectCLCmd(editor);
            fullCmd = cmdResult.command;
            commandRange = { startLine: cmdResult.startLine, endLine: cmdResult.endLine };
            cmdComment = cmdResult.comment;

        }

        let cmdName = extractCmdName(fullCmd);
        const cmdLabel = extractCmdLabel(fullCmd);

        // ✅ Create selection that spans the entire command range (needed for all code paths)
        const selection = editor && commandRange
            ? new vscode.Selection(
                commandRange.startLine, 0,
                commandRange.endLine, editor.document.lineAt(commandRange.endLine).text.length
            )
            : undefined;

        // Key each panel by source-file URI so each file gets its own distinct panel.
        const panelKey = editor?.document.uri.toString() ?? 'no-file';

        // Handle label-only lines (e.g., "ENDPGM:")
        if (!cmdName && cmdLabel) {
            // Label-only line - create a minimal prompter with just Label and Comment fields
            const existingPanel = ClPromptPanel.panels.get(panelKey);
            if (existingPanel) {
                await existingPanel.setXML('', '', editor, selection, '', fullCmd, cmdLabel, cmdComment);
                existingPanel._panel.reveal(column);
                return;
            }
            const panel = vscode.window.createWebviewPanel(
                'clPrompter',
                `Label: ${cmdLabel}`,
                vscode.ViewColumn.One,
                {
                    enableScripts: true,
                    retainContextWhenHidden: true,
                    localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')]
                }
            );
            const showComments = !!editor && editor.document.languageId === 'cl';
            const instance = new ClPromptPanel(
                panel, extensionUri, '', cmdLabel, '', editor, selection, fullCmd, cmdComment, false, undefined, showComments);
            instance._panelKey = panelKey;
            ClPromptPanel.panels.set(panelKey, instance);
            return;
        }

        if (!cmdName) {
            cmdName = (await askUserForCMDToPrompt(fullCmd)).toString();
        }
        if (!cmdName || cmdName.trim() == '') {
            return;
        }

        // Bring the existing panel to front FIRST (while still showing old content),
        // then reset to hide the old content. Calling reveal() AFTER postMessage(reset)
        // causes a race: the compositor paints the old form (opacity:1) before the IPC
        // reset message is processed by the webview renderer, producing a visible flash
        // of the old command's parameters (e.g. APPTITLE/USRTITLE/RPTTITLE on RUNIQRY).
        // Revealing first means the user sees old form → blank → new form in order.
        ClPromptPanel.panels.get(panelKey)?._panel.reveal(column);
        ClPromptPanel.panels.get(panelKey)?.resetWebviewState();
        const xml = await getCMDXML(cmdName);

        // Write XML to clp_cmdDefn_<cmdName>.xml file for debugging (if enabled)
        const config = vscode.workspace.getConfiguration('clPrompter');
        const saveCmdXMLToFile = config.get<boolean>('saveCmdXMLToFile', false);

        if (saveCmdXMLToFile && editor && editor.document.uri.fsPath) {
            const xmlDir = resolveSaveLocation(
                config,
                'saveCmdXMLFileLocation',
                '*TMPDIR'
            );

            const cleanCmdName = String(cmdName || 'CMD').toUpperCase().replace(/[^A-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'CMD';
            const xmlFilePath = path.join(xmlDir, `clp_cmdDefn_${cleanCmdName}.xml`);

            try {
                fs.writeFileSync(xmlFilePath, xml, { encoding: 'utf8' });
            } catch (err) {
                console.error(`[clPrompter] ✗ Failed to write XML file: ${err}`);
            }
        } else {
            const scheme = editor?.document.uri.scheme || 'unknown';
            console.warn(`[clPrompter] No file path available (scheme: ${scheme}), skipping XML file write`);
        }

        // Extract command prompt from XML for panel title
        let cmdPrompt = '';
        try {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(xml, 'application/xml');
            const cmdNodes = xmlDoc.getElementsByTagName('Cmd');
            if (cmdNodes.length > 0) {
                cmdPrompt = cmdNodes[0].getAttribute('Prompt') || '';
            }
        } catch (err) {
            console.error('[clPrompter] Failed to parse XML for command prompt:', err);
        }

        // If cmdPrompt is empty the Cmd element has no Prompt attribute —
        // QCDRCMDD returned a placeholder because the command doesn't exist.
        // getCMDXML already showed the warning; just abort without opening a panel.
        if (!cmdPrompt) {
            // Touch the source line so the IBM-CLLE syntax checker fires and surfaces
            // the IBM i diagnostic alongside our popup warning.
            if (editor && commandRange) {
                const line = editor.document.lineAt(commandRange.startLine);
                await editor.edit(editBuilder => {
                    editBuilder.replace(line.range, line.text);
                });
            }
            return;
        }

        if (ClPromptPanel.panels.has(panelKey)) {
            const existingPanel = ClPromptPanel.panels.get(panelKey)!;
            await existingPanel.setXML(cmdName, xml, editor, selection, cmdPrompt, fullCmd, cmdLabel, cmdComment);
            // reveal() already called above before resetWebviewState() to prevent flash
        } else {
            const showComments = !!editor && editor.document.languageId === 'cl';
            const panel = vscode.window.createWebviewPanel(
                'clPrompter',
                cmdName ? `${cmdName} Prompt` : 'CL Prompt',
                column,
                {
                    enableScripts: true,
                    retainContextWhenHidden: true,
                    localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')]
                }
            );
            const instance = new ClPromptPanel(
                panel, extensionUri, cmdName, cmdLabel, xml, editor, selection, fullCmd, cmdComment, false, undefined, showComments);
            instance._panelKey = panelKey;
            ClPromptPanel.panels.set(panelKey, instance);
        }
    }

    private _cmdName: string;
    private _cmdLabel: string;
    private _cmdComment: string | undefined;
    private _xml: string;
    private _parmMetas: ParmMeta[] = [];
    private _parmMap: any = [];
    private _presentParms: Set<string> = new Set();
    private _sentFormData = false;
    private _isNested: boolean = false;
    private _showComments: boolean = false;
    private _nestedResolver?: (value: string | null) => void;

    private logCommentToggle(stage: string, showComments: boolean, details: Record<string, unknown> = {}): void {
        const level = showComments ? 'ON' : 'OFF';
        const payload = { stage, level, showComments, ...details };
        if (showComments) {
            console.warn('[clPrompter][CommentToggle][ON]', payload);
        } else {
            console.log('[clPrompter][CommentToggle][OFF]', payload);
        }
    }

    private postMessageWithCommentToggleLog(webview: vscode.Webview, stage: string, message: Record<string, unknown>): void {
        const showComments = message.showComments;
        if (typeof showComments === 'boolean') {
            this.logCommentToggle(stage, showComments, {
                msgType: message.type,
                cmdName: this._cmdName,
                cmdLabel: this._cmdLabel,
                isNested: this._isNested,
                commentLength: this._cmdComment?.length ?? 0
            });
        }
        webview.postMessage(message);
    }

    constructor(
        panel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
        cmdName: string,
        cmdLabel: string,
        xml: string,
        editor?: vscode.TextEditor,
        selection?: vscode.Selection,
        fullCmd?: string,
        cmdComment?: string,
        isNested?: boolean,
        nestedResolver?: (value: string | null) => void,
        showComments?: boolean
    ) {
        this._panel = panel;
        this._extensionUri = extensionUri;
        this._cmdName = cmdName;
        this._cmdLabel = cmdLabel;
        this._cmdComment = cmdComment;
        this._xml = xml;
        this._editor = editor;
        this._selection = selection;
        this._isNested = isNested || false;
        this._nestedResolver = nestedResolver;
        this._showComments = typeof showComments === 'boolean' ? showComments : false;

        // In constructor and setXML:
        this._documentUri = editor?.document.uri;
        this._selection = selection;

        // For label-only lines (no command), skip parameter extraction from XML
        if (fullCmd && cmdName && cmdName.trim() !== '') {
            // 1) Extract metas then filter/sort by XML (skip Constant/NULL)
            this._parmMetas = extractParmMetas(xml);

            const throwawayKwds = getThrowawayKwdsFromXML(xml);
            // posOrder: sorted by PosNbr — used for prompter display ordering of _parmMetas
            const posOrder = getPositionalKwdsFromXML(xml);
            // posOrderByArrival: XML arrival order — used for binding positional values
            // IBM i matches unnamed (positional) parameters by the order PARM statements
            // appear in the command source, NOT by PosNbr.  PosNbr is display-only.
            const posOrderByArrival = getPositionalKwdsFromXMLByArrival(xml);
            const posIndex = new Map<string, number>();
            posOrder.forEach((k, i) => posIndex.set(k, i));

            // Filter metas by throwaways from XML
            this._parmMetas = this._parmMetas.filter(m => !throwawayKwds.has(String((m as any).Kwd || '').toUpperCase()));

            // Stable sort metas: positional first (by PosNbr/posOrder), then keep original order
            this._parmMetas = this._parmMetas
                .map((m, idx) => ({ m, idx, p: posIndex.get(String((m as any).Kwd || '').toUpperCase()) }))
                .sort((a, b) => {
                    const aHas = Number.isFinite(a.p as number);
                    const bHas = Number.isFinite(b.p as number);
                    if (aHas && bHas) return (a.p as number) - (b.p as number);
                    if (aHas && !bHas) return -1;
                    if (!aHas && bHas) return 1;
                    return a.idx - b.idx;
                })
                .map(x => x.m);

            // 2) MaxPos
            const maxPos = getMaxPos(xml);

            // 3) Rewrite leading positionals by XML arrival order, then parse.
            // Pass a keyword→Type map so *CMD/*CMDSTR positional parameters
            // (e.g. IF's THEN, MONMSG's EXEC) gobble the entire nested command.
            const parmTypeMap = buildParmTypeMap(this._parmMetas);
            const cmdWithKeywords =
                (maxPos ?? 0) > 0 && posOrderByArrival.length > 0
                    ? rewriteLeadingPositionalsByList(fullCmd, posOrderByArrival, maxPos, parmTypeMap)
                    : fullCmd;

            try {
                this._parmMap = parseCLParms(cmdWithKeywords, this._parmMetas);
            } catch (e) {
                console.warn('[clPrompter] parseCLParms failed on rewritten:', e);
                this._parmMap = {};
            }

            // 4) Drop Constant/NULL keys from the parsed map (safety), then order by metas
            if (Object.keys(this._parmMap).length) {
                const filtered: Record<string, any> = {};
                for (const [k, v] of Object.entries(this._parmMap)) {
                    if (!throwawayKwds.has(k.toUpperCase())) filtered[k] = v;
                }
                this._parmMap = orderParmMapByMetas(this._parmMetas, filtered);
            }

            // 5) Present parms
            this._presentParms = new Set(Object.keys(this._parmMap));
        }

        this._disposables.push(
            panel.webview.onDidReceiveMessage(message => {
                if (message.type === 'webviewReady') {
                    if (this._sentFormData) {
                        // webviewReady while _sentFormData=true means the webview JS context
                        // was reloaded (VS Code reclaimed memory or internal renderer restart).
                        // Reset _sentFormData and fall through to resend formData so the panel
                        // is populated instead of left blank.
                        this._sentFormData = false;
                    }

                    // For label-only lines (no command), skip XML processing and just send label/comment
                    if (!this._cmdName || this._cmdName.trim() === '') {
                        this.postMessageWithCommentToggleLog(panel.webview, 'host.labelOnly.setLabel.postMessage', { type: "setLabel", label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
                        this._sentFormData = true;
                        return;
                    }

                    // Extract command prompt from XML
                    let cmdPrompt = '';
                    try {
                        const parser = new DOMParser();
                        const xmlDoc = parser.parseFromString(this._xml, 'application/xml');
                        const cmdNodes = xmlDoc.getElementsByTagName('Cmd');
                        if (cmdNodes.length > 0) {
                            const cmdNode = cmdNodes[0];
                            cmdPrompt = cmdNode.getAttribute('Prompt') || '';
                        }
                    } catch (err) {
                        console.error('[clPrompter] webviewReady: Failed to parse XML for command prompt:', err);
                    }

                    const cmdMaxPos = getMaxPos(this._xml);
                    const { allowedValsMap, depConstraints, valToMapToMap, defaultValMap, pmtCtlMap } = buildAllMaps(this._xml);
                    const config = vscode.workspace.getConfiguration('clPrompter');
                    const keywordColor = config.get('kwdColor');
                    const valueColor = config.get('kwdValueColor');
                    const autoAdjust = config.get('kwdColorAutoAdjust');
                    const convertParmValueToUpperCase = config.get('convertParmValueToUpperCase', true);
                    const parmExpansionMax = config.get('parmExpansionMax', 5000);
                    const parmExpansionSize = config.get('parmExpansionSize', 16);
                    const prompterL10n = {
                        'validation.clVariableNotAllowed': vscode.l10n.t('CL variable not allowed for this parameter'),
                        'validation.restrictedValueNotAllowed': vscode.l10n.t("Value '{value}' for parameter {parmName} not allowed.")
                    };

                    this.postMessageWithCommentToggleLog(panel.webview, 'host.formData.postMessage', {
                        type: 'formData',
                        xml: this._xml,
                        allowedValsMap,
                        depConstraints,
                        valToMapToMap,
                        defaultValMap,
                        pmtCtlMap,
                        cmdName: this._cmdName,
                        cmdPrompt: cmdPrompt,
                        cmdMaxPos,
                        paramMap: this._parmMap,
                        parmMap: this._parmMap,
                        parmMetas: this._parmMetas,
                        config: { keywordColor, valueColor, autoAdjust, convertParmValueToUpperCase, parmExpansionMax, parmExpansionSize },
                        l10n: prompterL10n,
                        showComments: this._showComments
                    });
                    this.postMessageWithCommentToggleLog(panel.webview, 'host.setLabel.postMessage', { type: "setLabel", label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
                    this._sentFormData = true;
                }
            })
        );

        this._panel.webview.html = this.getHtmlForPrompter(this._panel.webview, this._cmdName, this._xml);

        // Listen for when the panel becomes visible again (e.g., after nested prompt closes)
        this._panel.onDidChangeViewState(
            e => {
                if (e.webviewPanel.visible && !this._isNested) {
                    // The webview might have lost its state, so we trigger a refresh
                    // by checking if it needs reinitialization
                    this._panel.webview.postMessage({ type: 'ping' });
                }
            },
            null,
            this._disposables
        );

        // ✅ Fix around line 245 in constructor
        this._panel.onDidDispose(() => {

            // ✅ DON'T call this.dispose() here - it creates recursion
            // ✅ Just clean up the static reference and disposables
            if (this._panelKey) { ClPromptPanel.panels.delete(this._panelKey); }

            while (this._disposables.length) {
                const disposable = this._disposables.pop();
                if (disposable) {
                    disposable.dispose();
                }
            }
        }, null, this._disposables);

        // ...inside the ClPromptPanel class constructor...
        this._panel.webview.onDidReceiveMessage(
            async message => {
                switch (message.type) {
                    case 'tabOrderDebug': {
                        const reason = typeof message.reason === 'string' ? message.reason : 'unknown';
                        const visibleCount = Number.isFinite(message.visibleCount) ? Number(message.visibleCount) : 0;
                        const sequence = typeof message.sequence === 'string' ? message.sequence : '';
                        appendClPrompterOutputLine(`[clPrompter][tabOrder] reason=${reason} visibleCount=${visibleCount} sequence=${sequence}`);
                        break;
                    }
                    case 'validationDebug': {
                        const event = typeof message.event === 'string' ? message.event : 'validationDebug';
                        const details = message.details && typeof message.details === 'object' ? message.details : {};
                        appendClPrompterOutputLine(`[clPrompter][validationDebug] ${event} ${JSON.stringify(details)}`);
                        break;
                    }
                    case 'previewCommand': {
                        try {
                            const values = message.values && typeof message.values === 'object' ? message.values : {};
                            const { allowedValsMap, parmTypeMap } = extractAllowedValsAndTypes(this._xml);
                            const defaults = extractDefaultsFromXML(this._xml);
                            const config = vscode.workspace.getConfiguration('clPrompter');
                            const convertParmValueToUpperCase = config.get('convertParmValueToUpperCase', true);

                            let previewCommand = buildCLCommand(
                                this._cmdName,
                                values,
                                defaults,
                                allowedValsMap,
                                parmTypeMap,
                                this._parmMetas,
                                this._presentParms,
                                undefined,
                                convertParmValueToUpperCase
                            );

                            // Mirror submit-path comment handling so preview tracks caller return text.
                            const submittedComment = values['comment'] as string | undefined;
                            const normalizedComment = submittedComment ? submittedComment.replace(/\r\n|\n|\r/g, ' ') : submittedComment;
                            const finalComment = normalizedComment || (this._cmdComment ? this._cmdComment.replace(/\r\n|\n|\r/g, ' ') : this._cmdComment);
                            if (finalComment && finalComment.trim()) {
                                previewCommand += ' ' + finalComment.trim();
                            }

                            const extractedPreview = extractCommentFromCommand(previewCommand);
                            this._panel.webview.postMessage({
                                type: 'commandPreview',
                                command: extractedPreview.command.trim()
                            });
                        } catch {
                            this._panel.webview.postMessage({ type: 'commandPreview', command: '' });
                        }
                        break;
                    }
                    case 'submit': {
                        appendClPrompterOutputLine(`[clPrompter][submit] mode=${message.submitMode ?? 'enter'} cmd=${this._cmdName ?? '<none>'} parmCount=${Object.keys(message.values ?? {}).length}`);
                        if (message.submitMode === 'f12') {
                            vscode.window.setStatusBarMessage('CL Command prompting ended with F12=Cancel', 3000);
                        }

                        // Handle label-only lines (no command)
                        if (!this._cmdName || this._cmdName.trim() === '') {

                            // Extract comment from values if present (normalize newlines to spaces)
                            const submittedComment = message.values['comment'] as string | undefined;
                            const normalizedComment = submittedComment ? submittedComment.replace(/\r\n|\n|\r/g, ' ') : submittedComment;
                            const finalComment = normalizedComment || (this._cmdComment ? this._cmdComment.replace(/\r\n|\n|\r/g, ' ') : this._cmdComment);

                            // Format label-only line directly (bypass tokenizer/parser)
                            const config = vscode.workspace.getConfiguration('clPrompter');
                            const labelPosition = config.get<number>('formatLabelPosition', 2);
                            const labelPad = ' '.repeat(Math.max(0, labelPosition - 1));

                            let formatted = `${labelPad}${this._cmdLabel}:`;
                            if (finalComment && finalComment.trim()) {
                                formatted += ' ' + finalComment.trim();
                            }

                            // If this is a nested prompter, resolve with formatted label
                            if (this._isNested && this._nestedResolver) {
                                this._nestedResolver(formatted);
                                this.onUserClose();
                                break;
                            }

                            // Insert the formatted label back into the document
                            if (this._documentUri && this._selection) {
                                vscode.workspace.openTextDocument(this._documentUri).then(doc => {
                                    vscode.window.showTextDocument(doc, { preview: false, preserveFocus: true }).then(editor => {
                                        const eol = doc.eol === vscode.EndOfLine.LF ? '\n' : '\r\n';
                                        const formattedWithEOL = formatted.split(/\r?\n/).join(eol);
                                        editor.edit(editBuilder => {
                                            editBuilder.replace(this._selection!, formattedWithEOL);
                                        }).then(success => {
                                            if (!success) {
                                                vscode.window.showWarningMessage(vscode.l10n.t('Failed to insert label. Try again.'));
                                            }
                                            // Transfer focus back to editor before closing
                                            vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false }).then(() => {
                                                this.onUserClose();
                                            });
                                        });
                                    });
                                });
                            } else {
                                vscode.window.showWarningMessage(
                                    vscode.l10n.t('Could not insert label: original editor is no longer open.')
                                );
                                vscode.env.clipboard.writeText(formatted);
                                vscode.window.showInformationMessage(vscode.l10n.t('Label copied to clipboard.'));
                                this.onUserClose();
                            }
                            break;
                        }

                        const { allowedValsMap, parmTypeMap } = extractAllowedValsAndTypes(this._xml);

                        const defaults = extractDefaultsFromXML(this._xml);

                        // Extract comment from values if present (normalize newlines to spaces)
                        const submittedComment = message.values['comment'] as string | undefined;
                        const normalizedComment = submittedComment ? submittedComment.replace(/\r\n|\n|\r/g, ' ') : submittedComment;

                        // Get the case conversion setting for parameter values
                        const config = vscode.workspace.getConfiguration('clPrompter');
                        const convertParmValueToUpperCase = config.get('convertParmValueToUpperCase', true);

                        let cmd = buildCLCommand(
                            this._cmdName,
                            message.values,
                            defaults,
                            allowedValsMap,
                            parmTypeMap,
                            this._parmMetas,
                            this._presentParms,
                            undefined,
                            convertParmValueToUpperCase
                        );

                        // Append comment if present (use normalized comment)
                        const finalComment = normalizedComment || (this._cmdComment ? this._cmdComment.replace(/\r\n|\n|\r/g, ' ') : this._cmdComment);
                        if (finalComment && finalComment.trim()) {
                            cmd += ' ' + finalComment.trim();
                        }

                        // Extract trailing comment with quote-aware logic so comment-like
                        // text inside quoted literals is not mistaken for a real comment.
                        let trailingComment: string | undefined;
                        const extracted = extractCommentFromCommand(cmd);
                        cmd = extracted.command.trim();
                        trailingComment = extracted.comment;

                        // Extract label and param string for formatting
                        const label = extractCmdLabel(cmd);
                        const cmdName = extractCmdName(cmd);
                        // Remove label and command name from the start to get the parm string
                        let parmStr = cmd;
                        if (label && label.length > 0) {
                            parmStr = parmStr.substring(label.length + 1).trim();
                        }
                        if (cmdName && parmStr.startsWith(cmdName)) {
                            parmStr = parmStr.substring(cmdName.length).trim();
                        }

                        // If this is a nested prompter, resolve with unformatted command and close
                        if (this._isNested && this._nestedResolver) {
                            this._nestedResolver(cmd);
                            this.onUserClose();
                            break;
                        }

                        // Format the command - the formatter now preserves CMD/CMDSTR parameter spacing
                        // eslint-disable-next-line @typescript-eslint/no-var-requires
                        const { formatCLCmd } = require('./tokenizeCL');
                        const formatted = formatCLCmd(label, cmdName, parmStr, trailingComment);

                        // Use the active document's EOL
                        if (this._documentUri && this._selection) {
                            vscode.workspace.openTextDocument(this._documentUri).then(doc => {
                                vscode.window.showTextDocument(doc, { preview: false, preserveFocus: true }).then(editor => {
                                    const eol = doc.eol === vscode.EndOfLine.LF ? '\n' : '\r\n';
                                    const formattedWithEOL = formatted.split(/\r?\n/).join(eol);
                                    editor.edit(editBuilder => {
                                        editBuilder.replace(this._selection!, formattedWithEOL);
                                    }).then(success => {
                                        if (!success) {
                                            vscode.window.showWarningMessage(vscode.l10n.t('Failed to insert CL command. Try again.'));
                                        }
                                        // Transfer focus back to editor before disposing
                                        vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false }).then(() => {
                                            this.onUserClose();
                                        });
                                    });
                                });
                            });
                        } else {
                            vscode.window.showWarningMessage(
                                vscode.l10n.t('Could not insert command: original editor is no longer open.')
                            );
                            vscode.env.clipboard.writeText(formatted);
                            vscode.window.showInformationMessage(vscode.l10n.t('CL command copied to clipboard.'));
                            this.onUserClose();
                        }
                        break;
                    }
                    case 'cancel': {
                        if (message.cancelMode === 'f3') {
                            vscode.window.setStatusBarMessage(vscode.l10n.t('CL Command prompting ended with F3=Cancel'), 3000);
                        } else if (message.cancelMode === 'escape') {
                            vscode.window.setStatusBarMessage(vscode.l10n.t('CL Command prompting ended with ESC=Cancel'), 3000);
                        } else if (message.cancelMode === 'button') {
                            vscode.window.setStatusBarMessage(vscode.l10n.t('CL Command prompting ended with Cancel'), 3000);
                        }

                        // If this is a nested prompter, resolve with null
                        if (this._isNested && this._nestedResolver) {
                            this._nestedResolver(null);
                        }
                        // Return focus to editor before closing
                        if (this._documentUri) {
                            vscode.workspace.openTextDocument(this._documentUri).then(doc => {
                                vscode.window.showTextDocument(doc, { preview: false, preserveFocus: false }).then(() => {
                                    this.onUserClose();
                                });
                            });
                        } else {
                            this.onUserClose();
                        }
                        break;
                    }
                    case 'promptNested': {
                        const result = await ClPromptPanel.promptNestedCommand(
                            this._extensionUri,
                            message.commandString,
                            this
                        );
                        if (result) {
                            // Send result back to webview
                            this._panel.webview.postMessage({
                                type: 'nestedResult',
                                fieldId: message.fieldId,
                                commandString: result
                            });
                        }
                        break;
                    }
                    case 'loadForm': {
                        // Ignore if already sent
                        if (this._sentFormData) {
                            break;
                        }

                        // For label-only lines (no command), skip XML processing and just send label/comment
                        if (!this._cmdName || this._cmdName.trim() === '') {
                            this.postMessageWithCommentToggleLog(this._panel.webview, 'host.loadForm.labelOnly.setLabel.postMessage', { type: 'setLabel', label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
                            this._sentFormData = true;
                            break;
                        }

                        // Extract command prompt from XML BEFORE sending messages
                        let cmdPrompt = '';
                        try {
                            const parser = new DOMParser();
                            const xmlDoc = parser.parseFromString(this._xml, 'application/xml');
                            const cmdNodes = xmlDoc.getElementsByTagName('Cmd');
                            if (cmdNodes.length > 0) {
                                const cmdNode = cmdNodes[0];
                                cmdPrompt = cmdNode.getAttribute('Prompt') || '';
                            }
                        } catch (err) {
                            console.error('[clPrompter] Failed to parse XML for command prompt:', err);
                        }

                        this._panel.webview.postMessage({ type: 'formXml', xml: this._xml, cmdName: this._cmdName, cmdPrompt: cmdPrompt });

                        const cmdMaxPos = getMaxPos(this._xml);
                        const { allowedValsMap, depConstraints, valToMapToMap, defaultValMap } = buildAllMaps(this._xml);
                        const config = vscode.workspace.getConfiguration('clPrompter');
                        const keywordColor = config.get('kwdColor');
                        const valueColor = config.get('kwdValueColor');
                        const autoAdjust = config.get('kwdColorAutoAdjust');
                        const parmExpansionMax = config.get('parmExpansionMax', 5000);
                        const parmExpansionSize = config.get('parmExpansionSize', 16);

                        this.postMessageWithCommentToggleLog(this._panel.webview, 'host.loadForm.formData.postMessage', {
                            type: 'formData',
                            xml: this._xml,
                            allowedValsMap,
                            depConstraints,
                            valToMapToMap,
                            defaultValMap,
                            cmdName: this._cmdName,
                            cmdPrompt: cmdPrompt,
                            cmdMaxPos,
                            parmMap: this._parmMap,
                            paramMap: this._parmMap,
                            parmMetas: this._parmMetas,
                            config: { keywordColor, valueColor, autoAdjust, parmExpansionMax, parmExpansionSize },
                            showComments: this._showComments
                        });
                        this.postMessageWithCommentToggleLog(this._panel.webview, 'host.loadForm.setLabel.postMessage', { type: 'setLabel', label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
                        this._sentFormData = true;
                        break;
                    }
                    case 'pong': {
                        // Webview responded to ping - check if it needs reinitialization
                        if (!message.hasProcessedFormData) {
                            // Webview has not yet processed formData — either it hasn't
                            // arrived yet (normal startup) or the webview JS context was
                            // reloaded (e.g. VS Code reclaimed memory on the 5th+ re-prompt).
                            // Always resend regardless of _sentFormData to handle both cases.
                            // For label-only lines (no command), skip XML processing and just send label/comment
                            if (!this._cmdName || this._cmdName.trim() === '') {
                                this.postMessageWithCommentToggleLog(this._panel.webview, 'host.pong.labelOnly.setLabel.postMessage', { type: 'setLabel', label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
                                this._sentFormData = true;
                                break;
                            }

                            // Resend the form data to reinitialize the webview
                            const cmdMaxPos = getMaxPos(this._xml);
                            const { allowedValsMap, depConstraints, valToMapToMap, defaultValMap } = buildAllMaps(this._xml);
                            const config = vscode.workspace.getConfiguration('clPrompter');
                            const keywordColor = config.get('kwdColor');
                            const valueColor = config.get('kwdValueColor');
                            const autoAdjust = config.get('kwdColorAutoAdjust');
                            const parmExpansionMax = config.get('parmExpansionMax', 5000);
                            const parmExpansionSize = config.get('parmExpansionSize', 16);

                            let cmdPrompt = '';
                            try {
                                const parser = new DOMParser();
                                const xmlDoc = parser.parseFromString(this._xml, 'application/xml');
                                const cmdNodes = xmlDoc.getElementsByTagName('Cmd');
                                if (cmdNodes.length > 0) {
                                    cmdPrompt = cmdNodes[0].getAttribute('Prompt') || '';
                                }
                            } catch (err) {
                                console.error('[clPrompter] Failed to parse XML for command prompt:', err);
                            }

                            this.postMessageWithCommentToggleLog(this._panel.webview, 'host.pong.formData.postMessage', {
                                type: 'formData',
                                xml: this._xml,
                                allowedValsMap,
                                depConstraints,
                                valToMapToMap,
                                defaultValMap,
                                cmdName: this._cmdName,
                                cmdPrompt: cmdPrompt,
                                cmdMaxPos,
                                parmMap: this._parmMap,
                                paramMap: this._parmMap,
                                parmMetas: this._parmMetas,
                                config: { keywordColor, valueColor, autoAdjust, parmExpansionMax, parmExpansionSize },
                                showComments: this._showComments
                            });
                            this.postMessageWithCommentToggleLog(this._panel.webview, 'host.pong.setLabel.postMessage', { type: 'setLabel', label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
                            this._sentFormData = true;
                        }
                        break;
                    }
                    case 'getParamHelp': {
                        const kwd: string = message.kwd || '';
                        const cmdName: string = message.cmdName || this._cmdName || '';
                        try {
                            // Tier 0: per-keyword UDTF cache (populated by Tier 1 on first call)
                            const helpCacheKey = `${cmdName.toUpperCase()}.${kwd.toUpperCase()}`;
                            const cachedUdtfHtml = clpHelpCache.get(helpCacheKey);
                            if (cachedUdtfHtml) {
                                this._panel.webview.postMessage({ type: 'paramHelp', kwd, title: kwd, helpHtml: cachedUdtfHtml });
                                break;
                            }
                            // Tier 1: CMD_HELP UDTF (fast path — Mapepire, no PASE, no JVM)
                            {
                                const slashIdx = cmdName.indexOf('/');
                                const cmdLib = slashIdx >= 0 ? cmdName.substring(0, slashIdx).toUpperCase() : '*LIBL';
                                const cmdObj = slashIdx >= 0 ? cmdName.substring(slashIdx + 1).toUpperCase() : cmdName.toUpperCase();
                                const udtfHtml = await getCmdHelpViaUDTF(cmdLib, cmdObj, kwd);
                                if (udtfHtml) {
                                    clpHelpCache.set(helpCacheKey, udtfHtml);
                                    await saveHelpTextDebugFile(cmdName, kwd, udtfHtml);
                                    this._panel.webview.postMessage({ type: 'paramHelp', kwd, title: kwd, helpHtml: udtfHtml });
                                    break;
                                }
                            }

                            // Tier 2 + Tier 3: GENCMDDOC path — only when parmHelpText=GENCMDDOC
                            const useGencmddoc = vscode.workspace.getConfiguration('clPrompter').get<string>('parmHelpText', 'CMD_HELP UDTF') === 'GENCMDDOC';
                            if (!useGencmddoc) {
                                this._panel.webview.postMessage({
                                    type: 'paramHelpError', kwd,
                                    error: `No CMD_HELP data found for PARM ${kwd} in ${cmdName}.`
                                });
                                break;
                            }

                            // Check our own PASE-populated cache first.
                            // If the command was pre-fetched via PASE, serve it directly
                            // without touching vscode-clle or the Mapepire connection.
                            const cachedHtml = clpDocCache.get(cmdName.toUpperCase());
                            if (cachedHtml) {
                                const rawHtml = extractParamHtml(cachedHtml, cmdName, kwd);
                                if (rawHtml) {
                                    await saveHelpTextDebugFile(cmdName, kwd, rawHtml);
                                    this._panel.webview.postMessage({ type: 'paramHelp', kwd, title: kwd, helpHtml: rawHtml });
                                    break;
                                }
                                // extractParamHtml returned null — param section not found in cached HTML;
                                // fall through to vscode-clle which may have a different/newer version
                            }

                            const clleExt = vscode.extensions.getExtension<any>('IBM.vscode-clle');
                            if (!clleExt) {
                                this._panel.webview.postMessage({
                                    type: 'paramHelpError', kwd,
                                    error: 'IBM.vscode-clle extension is not installed.'
                                });
                                break;
                            }
                            const api = clleExt.isActive ? clleExt.exports : await clleExt.activate();
                            const result = await api.genCmdDoc.getCLDoc(cmdName);
                            if (!result?.doc) {
                                this._panel.webview.postMessage({
                                    type: 'paramHelpError', kwd,
                                    error: `No documentation found for command ${cmdName}. Check your IBM i connection.`
                                });
                                break;
                            }
                            const detail = result.doc.parameters.details.find(
                                (p: { name: string }) => p.name.toUpperCase() === kwd.toUpperCase()
                            );
                            if (!detail) {
                                this._panel.webview.postMessage({
                                    type: 'paramHelpError', kwd,
                                    error: `No help found for PARM ${kwd} in ${cmdName}.`
                                });
                                break;
                            }
                            // Extract the raw parameter HTML from the GENCMDDOC document
                            // (same source vscode-clle uses for its panel display).
                            // Fall back to the Markdown description if extraction fails.
                            const rawHtml = extractParamHtml(result.html, cmdName, kwd);
                            if (rawHtml) {
                                await saveHelpTextDebugFile(cmdName, kwd, rawHtml);
                            }
                            this._panel.webview.postMessage({
                                type: 'paramHelp',
                                kwd,
                                title: detail.name,
                                helpHtml: rawHtml ?? `<p>${detail.description.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`
                            });
                        } catch (err) {
                            console.error('[clPrompter] getParamHelp error:', err);
                            this._panel.webview.postMessage({
                                type: 'paramHelpError', kwd,
                                error: `Error retrieving help: ${err instanceof Error ? err.message : String(err)}`
                            });
                        }
                        break;
                    }
                    case 'copyPromptXml': {
                        const xml = typeof message.xml === 'string' && message.xml.length > 0
                            ? message.xml
                            : this._xml;
                        if (!xml || !xml.trim()) {
                            vscode.window.showWarningMessage(vscode.l10n.t('No command XML is available to copy.'));
                            break;
                        }
                        await vscode.env.clipboard.writeText(xml);
                        const cmdName = typeof message.cmdName === 'string' && message.cmdName.trim().length > 0
                            ? message.cmdName.trim().toUpperCase()
                            : (this._cmdName || '').toUpperCase();
                        vscode.window.setStatusBarMessage(
                            cmdName ? `Copied ${cmdName} command XML to clipboard.` : 'Copied command XML to clipboard.',
                            2500
                        );
                        break;
                    }
                }
            },
            undefined,
            this._disposables
        );
    }

    // ✅ Update setXML to handle multi-line commands
    public async setXML(cmdName: string, xml: string, editor?: vscode.TextEditor, selection?: vscode.Selection, cmdPrompt?: string, fullCmd?: string, cmdLabel?: string, cmdComment?: string) {
        this.resetWebviewState();
        // _sentFormData is set to true below after we post directly; no need to reset to false

        this._cmdName = cmdName;
        this._xml = xml;
        this._editor = editor;
        this._selection = selection;
        if (cmdLabel !== undefined) { this._cmdLabel = cmdLabel; }
        if (cmdComment !== undefined) { this._cmdComment = cmdComment; }
        // Keep the constructor-selected comment visibility for this panel.

        // ✅ Update document URI to current editor
        this._documentUri = editor?.document.uri;

        // Update panel title
        if (cmdName) {
            this._panel.title = `${cmdName} Prompt`;
        }

        // Rebuild parm maps for the new command so pre-populated values are correct
        this._parmMetas = [];
        this._parmMap = {};
        this._presentParms = new Set();
        if (fullCmd && cmdName && cmdName.trim() !== '') {
            this._parmMetas = extractParmMetas(xml);
            const throwawayKwds = getThrowawayKwdsFromXML(xml);
            const posOrder = getPositionalKwdsFromXML(xml);
            const posOrderByArrival = getPositionalKwdsFromXMLByArrival(xml);
            const posIndex = new Map<string, number>();
            posOrder.forEach((k, i) => posIndex.set(k, i));
            this._parmMetas = this._parmMetas.filter(m => !throwawayKwds.has(String((m as any).Kwd || '').toUpperCase()));
            this._parmMetas = this._parmMetas
                .map((m, idx) => ({ m, idx, p: posIndex.get(String((m as any).Kwd || '').toUpperCase()) }))
                .sort((a, b) => {
                    const aHas = Number.isFinite(a.p as number);
                    const bHas = Number.isFinite(b.p as number);
                    if (aHas && bHas) return (a.p as number) - (b.p as number);
                    if (aHas && !bHas) return -1;
                    if (!aHas && bHas) return 1;
                    return a.idx - b.idx;
                })
                .map(x => x.m);
            const maxPos = getMaxPos(xml);
            const parmTypeMap = buildParmTypeMap(this._parmMetas);
            const cmdWithKeywords =
                (maxPos ?? 0) > 0 && posOrderByArrival.length > 0
                    ? rewriteLeadingPositionalsByList(fullCmd, posOrderByArrival, maxPos, parmTypeMap)
                    : fullCmd;
            try {
                this._parmMap = parseCLParms(cmdWithKeywords, this._parmMetas);
            } catch (e) {
                console.warn('[clPrompter] setXML: parseCLParms failed:', e);
                this._parmMap = {};
            }
            if (Object.keys(this._parmMap).length) {
                const filtered: Record<string, any> = {};
                for (const [k, v] of Object.entries(this._parmMap)) {
                    if (!throwawayKwds.has(k.toUpperCase())) { filtered[k] = v; }
                }
                this._parmMap = orderParmMapByMetas(this._parmMetas, filtered);
            }
            this._presentParms = new Set(Object.keys(this._parmMap));
        }

        // Post formData directly to the already-running webview instead of replacing webview.html.
        // The 'reset' message (sent above) hides the body; this renders the new command and reveals it.
        // Replacing webview.html on a hidden panel is deferred by VS Code until reveal, which causes
        // the old retained DOM to flash. Message-passing avoids that entirely.
        if (!cmdName || cmdName.trim() === '') {
            this.postMessageWithCommentToggleLog(this._panel.webview, 'host.setXML.labelOnly.setLabel.postMessage', { type: 'setLabel', label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
        } else {
            const cmdMaxPos = getMaxPos(this._xml);
            const { allowedValsMap, depConstraints, valToMapToMap, defaultValMap, pmtCtlMap } = buildAllMaps(this._xml);
            const config = vscode.workspace.getConfiguration('clPrompter');
            const keywordColor = config.get('kwdColor');
            const valueColor = config.get('kwdValueColor');
            const autoAdjust = config.get('kwdColorAutoAdjust');
            const convertParmValueToUpperCase = config.get('convertParmValueToUpperCase', true);
            const parmExpansionMax = config.get('parmExpansionMax', 5000);
            const parmExpansionSize = config.get('parmExpansionSize', 16);
            this.postMessageWithCommentToggleLog(this._panel.webview, 'host.setXML.formData.postMessage', {
                type: 'formData',
                xml: this._xml,
                allowedValsMap,
                depConstraints,
                valToMapToMap,
                defaultValMap,
                pmtCtlMap,
                cmdName: this._cmdName,
                cmdPrompt: cmdPrompt || '',
                cmdMaxPos,
                paramMap: this._parmMap,
                parmMap: this._parmMap,
                parmMetas: this._parmMetas,
                config: { keywordColor, valueColor, autoAdjust, convertParmValueToUpperCase, parmExpansionMax, parmExpansionSize },
                showComments: this._showComments
            });
            this.postMessageWithCommentToggleLog(this._panel.webview, 'host.setXML.setLabel.postMessage', { type: 'setLabel', label: this._cmdLabel, comment: this._cmdComment, showComments: this._showComments });
        }
        this._sentFormData = true;
        this._prefetchCLDoc(cmdName);
    }


    // ✅ Fix the dispose method around line 290
    public dispose() {
        // ✅ Clear the panel map entry BEFORE disposing
        if (this._panelKey) { ClPromptPanel.panels.delete(this._panelKey); }

        // ✅ Dispose of the panel LAST
        this._panel.dispose();

        // ✅ Clean up disposables after panel is disposed
        while (this._disposables.length) {
            const disposable = this._disposables.pop();
            if (disposable) {
                disposable.dispose();
            }
        }
    }

    /**
     * Fire-and-forget pre-fetch of vscode-clle's GENCMDDOC cache for `cmdName`.
     * Only runs if IBM.vscode-clle is already active (avoids blocking panel open).
     * On the second call for the same command the result returns instantly from
     * vscode-clle's own static cache.
     */
    private _prefetchCLDoc(cmdName: string): void {
        if (!cmdName) { return; }
        // Already in our own PASE cache — getParamHelp will serve it from there,
        // no need to also warm vscode-clle's ileQueue-backed cache.
        if (clpDocCache.has(cmdName.toUpperCase())) { return; }
        const clleExt = vscode.extensions.getExtension<any>('IBM.vscode-clle');
        if (!clleExt) { return; }
        // Activate vscode-clle if needed — this is fire-and-forget so it never
        // blocks the prompter panel, but means the cache is warm by first ? click
        // even on the very first prompt of a session when vscode-clle isn't active yet.
        (clleExt.isActive ? Promise.resolve(clleExt.exports) : Promise.resolve(clleExt.activate()))
            .then((api: any) => {
                if (!api?.genCmdDoc?.getCLDoc) { return; }
                return api.genCmdDoc.getCLDoc(cmdName);
            })
            .catch((e: any) => console.warn(`[clPrompter] GENCMDDOC pre-fetch for ${cmdName} failed (non-critical): ${e?.message ?? e}`));
    }

    private getHtmlForPrompter(webview: vscode.Webview, cmdString: string, xml: string): string {
        const nonce = getNonce();
        const cmdName = buildAPI2PartName(cmdString);

        const prompter = getHtmlForPrompter(webview, this._extensionUri, cmdString, xml, nonce, this._showComments);
        // console.log("[clPrompter] HTML generated for Prompter: ", prompter);
        return prompter;
    }
}

// Export the CLPrompter function for use by external extensions
// Note: The function is initialized in activate() after the extension context is available
export { CLPrompter, CLPrompterCallback };

export async function deactivate(): Promise<void> {
    try {
        await sharedCommandEntryViewProvider?.dispose();
        await sharedCommandEntryService?.closeSqlSession();
        await sharedCommandEntryJobManager?.dispose();
    } catch (error) {
        console.warn(`[clPrompter] deactivate cleanup warning: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
        sharedCommandEntryViewProvider = undefined;
        sharedCommandEntryService = undefined;
        sharedCommandEntryJobManager = undefined;
    }
}

// Build ordered positional KWDs from ParmMetaMap.posNbr
function getPositionalKwdsFromMetaMap(meta: ParmMetaMap | undefined): string[] {
    if (!meta) return [];
    return Object.entries(meta)
        .filter(([, m]) => typeof m.posNbr === 'number' && (m.posNbr as number) > 0)
        .sort((a, b) => (a[1].posNbr as number) - (b[1].posNbr as number))
        .map(([kwd]) => kwd);
}

// Quote/paren-aware extraction for each KWD
function buildOriginalParmMapFromLine(cmdLine: string, meta: ParmMetaMap | undefined, cmdMaxPos?: number): Record<string, any> {
    const map: Record<string, any> = {};
    const positionalKwds = getPositionalKwdsFromMetaMap(meta);

    const normalized = positionalKwds.length
        ? rewriteLeadingPositionalsByList(cmdLine, positionalKwds, cmdMaxPos)
        : cmdLine;

    const kwds = meta ? Object.keys(meta) : [];
    for (const kwd of kwds) {
        const arg = safeExtractKwdArg(normalized, kwd);
        if (arg != null) map[kwd] = arg.trim();
    }
    return map;
}

// ...existing helpers...
function getPosNbr(m: any): number {
    const raw = m?.PosNbr ?? m?.Pos ?? m?.Position ?? m?.PosNum ?? m?.PosNumber;
    const n = Number.parseInt(String(raw), 10);
    return Number.isFinite(n) && n > 0 ? n : Number.POSITIVE_INFINITY;
}

function sortParmMetasAndMap(parmMetas: ParmMeta[], parmMap: Record<string, any>) {
    // Stable sort: positional before non-positional; equal → keep original order
    const metasWithIdx = (parmMetas ?? []).map((m, idx) => ({ m, idx, pos: getPosNbr(m) }));
    metasWithIdx.sort((a, b) => {
        const aPos = a.pos, bPos = b.pos;
        if (aPos === bPos) return a.idx - b.idx;
        if (aPos === Number.POSITIVE_INFINITY) return 1;
        if (bPos === Number.POSITIVE_INFINITY) return -1;
        return aPos - bPos;
    });
    const metas = metasWithIdx.map((x) => x.m);

    // Case-insensitive rebuild of the parm map in that order
    const upperMap = new Map<string, { key: string; val: any }>();
    for (const k of Object.keys(parmMap)) {
        upperMap.set(k.toUpperCase(), { key: k, val: parmMap[k] });
    }

    const ordered: Record<string, any> = {};
    for (const x of metasWithIdx) {
        const kwd = String((x.m as any).Kwd || '');
        if (!kwd) continue;
        const hit = upperMap.get(kwd.toUpperCase());
        if (hit) {
            ordered[kwd] = hit.val; // preserve original value; key uses meta’s Kwd
            upperMap.delete(kwd.toUpperCase());
        }
    }
    // Append any leftover keys (unexpected but safe)
    for (const { key, val } of upperMap.values()) {
        ordered[key] = val;
    }

    return { metas, ordered };
}


// Utility: Extract CL command name from editor or prompt user
async function askUserForCMDToPrompt(cmdString: string): Promise<Buffer> {

    let libName = '';
    let cmdName = '';
    // If input contains spaces, treat as full CL command string
    if (cmdString && cmdString.trim() !== '') {
        return Buffer.from(buildAPI2PartName(cmdString));
    }

    // Prompt if not found
    const input = await vscode.window.showInputBox({
        prompt: 'Type Command Name to Prompt:  <library/>cmdName',
        placeHolder: 'e.g. SNDPGMMSG or COZTOOLS/RTVJOBDA',
        validateInput: v => {
            const m = v.match(/^([A-Z0-9_$#@]+)(?:\/([A-Z0-9_$#@]+))?$/i);
            return m ? undefined : 'Enter CMD or LIB/CMD';
        }
    });
    return input ? Buffer.from(buildAPI2PartName(input)) : Buffer.from('');
}


function extractCmdName(cmdString: string): string {
    // Remove leading/trailing whitespace
    let str = cmdString.trim();
    // Split into tokens
    let tokens = str.split(/\s+/);
    // If first token ends with a colon, it's a label
    if (tokens[0].endsWith(':')) {
        tokens.shift();
    }
    // The next token is the command (possibly qualified)
    if (tokens.length > 0) {
        // Return the command name (qualified or not)
        return tokens[0];
    }
    return '';
}

function extractCmdLabel(cmdString: string): string {
    let str = cmdString.trim();
    let tokens = str.split(/\s+/);
    if (tokens[0].endsWith(':')) {
        // Remove the colon and return the label
        return tokens[0].slice(0, -1);
    }
    return '';
}


function skipQuoted(str: string, i: number): number {
    const quote = str[i];
    i++; // move past opening quote
    while (i < str.length) {
        if (str[i] === quote) {
            if (str[i + 1] === quote) { // escaped ''
                i += 2;
                continue
            }
            return i + 1; // position after closing quote
        }
        i++;
    }
    return i;
}

function findMatchingParen(str: string, openIdx: number): number {
    let i = openIdx;
    let depth = 0;
    while (i < str.length) {
        const ch = str[i];
        if (ch === "'" || ch === '"') {
            i = skipQuoted(str, i);
            continue;
        }
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth === 0) return i; // match for the opening at openIdx
        }
        i++;
    }
    return -1;
}

// Extracts KW(value) pairs, preserving nested parens inside value
function extractParms(cmd: string): Array<{ kwd: string; value: string; start: number; end: number }> {
    const out: Array<{ kwd: string; value: string; start: number; end: number }> = [];
    const re = /\b([A-Z0-9$#@_]+)\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(cmd))) {
        const kwd = m[1].toUpperCase();
        const openIdx = m.index + m[0].lastIndexOf('(');
        const closeIdx = findMatchingParen(cmd, openIdx);
        if (closeIdx > openIdx) {
            const value = cmd.slice(openIdx + 1, closeIdx);
            out.push({ kwd, value, start: m.index, end: closeIdx + 1 });
            // Move regex index forward to avoid re-matching inside this value
            re.lastIndex = closeIdx + 1;
        } else {
            break; // unmatched paren; bail out
        }
    }
    return out;
}




// Utility: Nonce for CSP
function getNonce() {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}

// Helper: Download a streamfile from IBM i as Buffer (raw) or string (text)
export async function downloadStreamfile(
    connection: any, // Use the correct type for your connection if available
    ifsPath: string,
    raw: boolean = false,
    encoding: BufferEncoding = 'utf8'
): Promise<Buffer | string | undefined> {
    try {
        const fileInfo = await connection.stat(ifsPath);  // Get the file attributes (fileInfo.ccsid)
        if (raw) {
            // Raw binary (Buffer)
            if (typeof connection.downloadStreamfileRaw === 'function') {
                return await connection.downloadStreamfileRaw(ifsPath);
            } else {
                throw new Error('downloadStreamfileRaw is not available on this connection.');
            }
        } else {
            // Text (string)
            if (typeof connection.downloadStreamfile === 'function') {
                return await connection.downloadStreamfile(ifsPath, encoding);
            } else {
                // Fallback: download as raw and convert to string
                const buf = await connection.downloadStreamfileRaw(ifsPath);
                return buf.toString(encoding);
            }
        }
    } catch (err) {
        vscode.window.showErrorMessage(vscode.l10n.t('Failed to download streamfile: {error}', { error: String(err) }));
        return undefined;
    }
}

function extractDefaultsFromXML(xml: string): Record<string, any> {
    const defaults: Record<string, any> = {};
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, "application/xml");
    const parms = doc.getElementsByTagName("Parm");
    for (let i = 0; i < parms.length; i++) {
        const parm = parms[i];
        const kwd = parm.getAttribute("Kwd");
        const dft = parm.getAttribute("Dft");
        if (kwd && dft) {
            // Check if parameter has ELEM children
            const elemChildren = parm.getElementsByTagName('Elem');
            if (elemChildren && elemChildren.length > 0) {
                // Parse ELEM defaults like "SRCSEQ(1.00)" into structured format
                defaults[kwd] = parseElemDefault(dft);
            } else {
                defaults[kwd] = dft;
            }
        }
    }
    return defaults;
}

// Helper function to parse ELEM parameter defaults
function parseElemDefault(dft: string): any {
    // Handle defaults like "SRCSEQ(1.00 1.00)" or "(1.00 1.00)" or "LIB/OBJ"
    let trimmed = dft.trim();

    // If it starts with a keyword followed by '(', strip the keyword
    // e.g., "SRCSEQ(1.00 1.00)" -> "(1.00 1.00)"
    const keywordMatch = trimmed.match(/^[A-Z][A-Z0-9]*\(/i);
    if (keywordMatch) {
        trimmed = trimmed.substring(keywordMatch[0].length - 1); // Keep the opening paren
    }

    // Strip outer parentheses
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
        trimmed = trimmed.slice(1, -1);
    }

    // Check if this is a QUAL type (contains '/')
    if (trimmed.includes('/')) {
        return trimmed.split('/').map(s => s.trim());
    }

    // Check if this is space-separated ELEM parts
    if (trimmed.includes(' ')) {
        const parts = [];
        let current = '';
        let parenDepth = 0;

        for (let i = 0; i < trimmed.length; i++) {
            const char = trimmed[i];
            if (char === '(') parenDepth++;
            if (char === ')') parenDepth--;

            if (char === ' ' && parenDepth === 0) {
                if (current) parts.push(current.trim());
                current = '';
            } else {
                current += char;
            }
        }
        if (current) parts.push(current.trim());

        return parts;
    }

    // Single value
    return trimmed;
}

export function getHtmlForPrompter(
    webview: vscode.Webview,
    extensionUri: vscode.Uri,
    TwoPartCmdName: string,
    xml: string,
    nonce: string,
    showComments: boolean
): string {

    const htmlPath = path.join(__dirname, '..', 'media', 'prompter.html');

    let mainJs = webview.asWebviewUri(
        vscode.Uri.joinPath(extensionUri, 'media', 'main.js')
    ).toString();

    let styleUri = webview.asWebviewUri(
        vscode.Uri.joinPath(extensionUri, 'media', 'style.css')
    ).toString();

    // Read vscode-elements bundle to inject inline (bypasses CSP issues)
    const vscodeElementsPath = path.join(__dirname, '..', 'node_modules', '@vscode-elements', 'elements', 'dist', 'bundled.js');
    let vscodeElementsBundle = '';
    try {
        vscodeElementsBundle = fs.readFileSync(vscodeElementsPath, 'utf8');
    } catch (err) {
        console.error('[clPrompter] Failed to read vscode-elements bundle:', err);
    }

    // styleUri = styleUri.replace('file%2B.', 'file+.');
    // mainJs = mainJs.replace('file%2B.', 'file+.');

    let html: string;
    try {
        html = fs.readFileSync(htmlPath, { encoding: 'utf8' });
    } catch (err: any) {
        throw new Error(`[clPrompter] Failed to read HTML file: ${err.message}`);
    }
    const qualCmdName = buildQualName(TwoPartCmdName);

    // Replace placeholders with escaped or safe values (VS Code webview version)
    const replacedHtml = html
        .replace(/{{nonce}}/g, nonce)
        .replace(/{{cspSource}}/g, webview.cspSource)
        .replace(/{{mainJs}}/g, mainJs)
        .replace(/{{styleUri}}/g, styleUri)
        .replace(/{{vscodeElementsBundle}}/g, vscodeElementsBundle)
        .replace(/{{cmdName}}/g, qualCmdName)
        .replace(/{{xml}}/g, xml.replace(/"/g, '&quot;')); // Escape double quotes for safety

    // Save HTML for diagnostic purposes if enabled
    const config = vscode.workspace.getConfiguration('clPrompter');
    const saveCmdPrompterHTMLToFile = config.get<boolean>('saveCmdPrompterHTMLToFile', false);

    if (saveCmdPrompterHTMLToFile) {
        try {
            const htmlDir = resolveSaveLocation(
                config,
                'saveCmdPrompterHTMLFileLocation',
                '*TMPDIR'
            );

            // Clean command name for filename (remove special chars)
            const cleanCmdName = qualCmdName.replace(/[^a-zA-Z0-9_-]/g, '_');
            const htmlFilePath = path.join(htmlDir, `clp_cmdPrompt_${cleanCmdName}.html`);

            fs.writeFileSync(htmlFilePath, replacedHtml, { encoding: 'utf8' });
        } catch (err) {
            console.error('[clPrompter] ✗ Failed to write diagnostic HTML file:', err);
        }
    }

    return replacedHtml;
}



// XML helpers (skip Constant, NULL; stable positional order)
function getMaxPos(xml: string): number | undefined {
    const m = xml.match(/\bMaxPos="(\d+)"/i);
    return m ? parseInt(m[1], 10) : undefined;
}

/**
 * Build a keyword→Type map from ParmMeta[] so positional rewriting can identify
 * *CMD/*CMDSTR parameters (which hold an entire nested CL command and must gobble
 * the rest of the statement). Keys are uppercased for case-insensitive lookup.
 */
function buildParmTypeMap(parmMetas: Array<{ Kwd?: string; Type?: string }>): Record<string, string> {
    const map: Record<string, string> = {};
    for (const m of parmMetas ?? []) {
        const kwd = String(m?.Kwd ?? '').toUpperCase();
        if (kwd) map[kwd] = String(m?.Type ?? '');
    }
    return map;
}

function getThrowawayKwdsFromXML(xml: string): Set<string> {
    const throwaways = new Set<string>();
    const re = /<Parm\b([^>]*)>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
        const attrs = m[1];
        const kwdM = attrs.match(/\bKwd="([^"]+)"/i);
        if (!kwdM) continue;
        const kwd = kwdM[1].toUpperCase();

        const hasConst = /\bConstant\s*=/i.test(attrs);
        const typeM = attrs.match(/\bType="([^"]+)"/i);
        const isNull = typeM && typeM[1].toUpperCase() === 'NULL';
        if (hasConst || isNull) throwaways.add(kwd);
    }
    return throwaways;
}

function getPositionalKwdsFromXML(xml: string): string[] {
    const items: Array<{ kwd: string; pos?: number; idx: number }> = [];
    const re = /<Parm\b([^>]*)>/gi;
    let m: RegExpExecArray | null;
    let idx = 0;

    while ((m = re.exec(xml))) {
        const attrs = m[1];

        const kwdM = attrs.match(/\bKwd="([^"]+)"/i);
        if (!kwdM) { idx++; continue; }
        const kwd = kwdM[1].toUpperCase();

        // Skip Constant and NULL
        if (/\bConstant\s*=/i.test(attrs)) { idx++; continue; }
        const typeM = attrs.match(/\bType="([^"]+)"/i);
        if (typeM && typeM[1].toUpperCase() === 'NULL') { idx++; continue; }

        // Optional PosNbr/Pos/Position
        const posM = attrs.match(/\b(PosNbr|Pos|Position)="(\d+)"/i);
        const pos = posM ? parseInt(posM[2], 10) : undefined;

        items.push({ kwd, pos, idx });
        idx++;
    }

    items.sort((a, b) => {
        const aHas = Number.isFinite(a.pos as number);
        const bHas = Number.isFinite(b.pos as number);
        if (aHas && bHas) return (a.pos as number) - (b.pos as number);
        if (aHas && !bHas) return -1;
        if (!aHas && bHas) return 1;
        return a.idx - b.idx; // stable among no-pos
    });

    return items.map(x => x.kwd);
}

/**
 * Returns positional-eligible keywords in XML ARRIVAL ORDER (source definition order).
 * IBM i binds positional (unnamed) parameters by the sequence in which PARM statements
 * appear in the command source — not by the PosNbr display sequence. PosNbr controls
 * only the prompt display order. For example, DCL's STG was added after LEN/VALUE but
 * given PosNbr=3 to appear between TYPE and LEN in the prompter; however a bare positional
 * value typed as the 3rd argument still maps to LEN (3rd in arrival order), not STG.
 */
function getPositionalKwdsFromXMLByArrival(xml: string): string[] {
    const items: Array<{ kwd: string; idx: number }> = [];
    const re = /<Parm\b([^>]*)>/gi;
    let m: RegExpExecArray | null;
    let idx = 0;

    while ((m = re.exec(xml))) {
        const attrs = m[1];

        const kwdM = attrs.match(/\bKwd="([^"]+)"/i);
        if (!kwdM) { idx++; continue; }
        const kwd = kwdM[1].toUpperCase();

        // Skip Constant and NULL (same as getPositionalKwdsFromXML)
        if (/\bConstant\s*=/i.test(attrs)) { idx++; continue; }
        const typeM = attrs.match(/\bType="([^"]+)"/i);
        if (typeM && typeM[1].toUpperCase() === 'NULL') { idx++; continue; }

        items.push({ kwd, idx });
        idx++;
    }

    // Return in XML arrival order — no sort by PosNbr
    return items.map(x => x.kwd);
}

function orderParmMapByMetas(parmMetas: ParmMeta[], parmMap: Record<string, any>) {
    // Case-insensitive lookup
    const upper = new Map<string, { key: string; val: any }>();
    for (const k of Object.keys(parmMap)) {
        upper.set(k.toUpperCase(), { key: k, val: parmMap[k] });
    }
    const ordered: Record<string, any> = {};
    for (const m of parmMetas) {
        const kwd = String((m as any).Kwd || '');
        if (!kwd) continue;
        const hit = upper.get(kwd.toUpperCase());
        if (hit) {
            ordered[kwd] = hit.val;
            upper.delete(kwd.toUpperCase());
        }
    }
    // Append leftovers (if any)
    for (const { key, val } of upper.values()) {
        ordered[key] = val;
    }
    return ordered;
}

function isQualifiedName(value: string): boolean {
    const s = String(value ?? '').trim();
    if (!s || s.startsWith("'") || s.startsWith('"')) return false; // already quoted
    if (s.startsWith('(') && s.endsWith(')')) return false; // ELEM group, already handled
    if (/\s|,/.test(s)) return false; // spaces/commas → not a simple qual
    const parts = s.split('/');
    if (parts.length < 1 || parts.length > 3) return false;
    const partOk = (p: string) =>
        p.length > 0 &&
        (/^\*[A-Z0-9_]+$/i.test(p) || /^[A-Z0-9_$#@][A-Z0-9_$#@]*$/i.test(p));
    return parts.every(partOk);
}

// Build the list of positional keywords in order of PosNbr (1..MaxPos)
function getPositionalKwdsFromMetas(parmMetas: ParmMeta[]): string[] {
    return parmMetas
        .filter(m => Number(m.PosNbr) > 0)
        .sort((a, b) => Number(a.PosNbr) - Number(b.PosNbr))
        .map(m => m.Kwd);
}

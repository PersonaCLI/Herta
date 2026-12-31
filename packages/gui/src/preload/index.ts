import {
  contextBridge,
  type IpcRendererEvent,
  ipcRenderer,
  webUtils,
} from "electron";
import type { HertaBridge } from "../renderer/ipc/bridge-types.js";
import { ROOM_PORT_MESSAGE } from "../shared/room.js";
import { SETTING_KEYS } from "../shared/setting-keys.js";
import { CMD, EVT } from "./channels.js";

function subscribe<T>(channel: string, cb: (e: T) => void): () => void {
  const handler = (_evt: IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

// `Required`: most of the bridge's members are optional in its type, so that
// a test or an older preload can leave one out. This is the real one, and a
// member forgotten here compiled into a button that did nothing (review
// 2026-11-10). Now it does not compile.
const bridge: Required<HertaBridge> = {
  platform: process.platform,
  submitText: (text, stagedImageIds, mentions, picks) =>
    ipcRenderer.invoke(CMD.submitText, text, stagedImageIds, mentions, picks),
  interrupt: (turnId) => ipcRenderer.invoke(CMD.interrupt, turnId),
  steerText: (text, picks) => ipcRenderer.invoke(CMD.steerText, text, picks),
  talkText: (text, mentions, picks) =>
    ipcRenderer.invoke(CMD.talkText, text, mentions, picks),
  continueInterrupted: () => ipcRenderer.invoke(CMD.continueInterrupted),
  rewindLastTurn: (sessionId) =>
    ipcRenderer.invoke(CMD.rewindLastTurn, sessionId),
  undoLastTurnEdits: (sessionId, target) =>
    ipcRenderer.invoke(CMD.undoLastTurnEdits, sessionId, target),
  maybePlayEasterEgg: () => ipcRenderer.invoke(CMD.maybePlayEasterEgg),
  listSessions: () => ipcRenderer.invoke(CMD.list),
  searchSessions: (query) => ipcRenderer.invoke(CMD.search, query),
  findInSession: (sessionId, query) =>
    ipcRenderer.invoke(CMD.find, sessionId, query),
  recordSlice: (sessionId, before, count) =>
    ipcRenderer.invoke(CMD.recordSlice, sessionId, before, count),
  recordWindow: (sessionId, req) =>
    ipcRenderer.invoke(CMD.recordWindow, sessionId, req),
  openSession: (id) => ipcRenderer.invoke(CMD.open, id),
  createSession: (opts) => ipcRenderer.invoke(CMD.create, opts),
  deleteSession: (id) => ipcRenderer.invoke(CMD.deleteSession, id),
  sessionFiles: (id) => ipcRenderer.invoke(CMD.sessionFiles, id),
  openSessionFolder: (id, what) =>
    ipcRenderer.invoke(CMD.openSessionFolder, id, what),
  renameSession: (id, title) =>
    ipcRenderer.invoke(CMD.renameSession, id, title),
  readSessionForExport: (id) =>
    ipcRenderer.invoke(CMD.readSessionForExport, id),
  saveSessionExport: (fileName, markdown) =>
    ipcRenderer.invoke(CMD.saveSessionExport, fileName, markdown),
  resolveApproval: (opts) => ipcRenderer.invoke(CMD.resolveApproval, opts),
  getAutoReview: () => ipcRenderer.invoke(CMD.getAutoReview),
  setAutoReview: (on) => ipcRenderer.invoke(CMD.setAutoReview, on),
  resyncRecord: () => ipcRenderer.invoke(CMD.resyncRecord),
  requestSessionSync: () => ipcRenderer.invoke(CMD.requestSync),
  refreshRepo: () => ipcRenderer.invoke(CMD.refreshRepo),
  checkForUpdate: () => ipcRenderer.invoke(CMD.updateCheck),
  restartAndInstall: () => ipcRenderer.invoke(CMD.updateRestart),
  getUpdateState: () => ipcRenderer.invoke(CMD.updateStatus),
  getAppVersion: () => ipcRenderer.invoke(CMD.appVersion),
  onUpdate: (cb) => subscribe(EVT.update, cb),
  backupState: () => ipcRenderer.invoke(CMD.backupState),
  backup: (step) => ipcRenderer.invoke(CMD.backup, step),
  onBackup: (cb) => subscribe(EVT.backup, cb),
  pickWorkspace: () => ipcRenderer.invoke(CMD.pickWorkspace),
  setWorkspace: (sessionId, path) =>
    ipcRenderer.invoke(CMD.setWorkspace, sessionId, path),
  resetWorkspace: (sessionId) =>
    ipcRenderer.invoke(CMD.resetWorkspace, sessionId),
  pickAttachments: () => ipcRenderer.invoke(CMD.pickAttachments),
  attachFiles: (sessionId, paths) =>
    ipcRenderer.invoke(CMD.attachFiles, sessionId, paths),
  removeAttachment: (sessionId, path) =>
    ipcRenderer.invoke(CMD.removeAttachment, sessionId, path),
  stageImages: (sessionId, inputs) =>
    ipcRenderer.invoke(CMD.stageImages, sessionId, inputs),
  unstageImage: (sessionId, id) =>
    ipcRenderer.invoke(CMD.unstageImage, sessionId, id),
  readWorkspaceFile: (sessionId, path) =>
    ipcRenderer.invoke(CMD.readWorkspaceFile, sessionId, path),
  listWorkspaceFiles: (sessionId) =>
    ipcRenderer.invoke(CMD.listWorkspaceFiles, sessionId),
  readWorkspaceBytes: (sessionId, path) =>
    ipcRenderer.invoke(CMD.readWorkspaceBytes, sessionId, path),
  readWorkspaceCommit: (sessionId, ref) =>
    ipcRenderer.invoke(CMD.readWorkspaceCommit, sessionId, ref),
  readWorkspaceDiff: (sessionId, path) =>
    ipcRenderer.invoke(CMD.readWorkspaceDiff, sessionId, path),
  readWorkspaceLog: (sessionId, opts) =>
    ipcRenderer.invoke(CMD.readWorkspaceLog, sessionId, opts),
  readWorkspaceBranches: (sessionId) =>
    ipcRenderer.invoke(CMD.readWorkspaceBranches, sessionId),
  readWorkspaceMemory: (sessionId) =>
    ipcRenderer.invoke(CMD.readWorkspaceMemory, sessionId),
  forgetWorkspaceFact: (sessionId, key) =>
    ipcRenderer.invoke(CMD.forgetWorkspaceFact, sessionId, key),
  openWorkspaceFile: (sessionId, path) =>
    ipcRenderer.invoke(CMD.openWorkspaceFile, sessionId, path),
  revealWorkspaceFile: (sessionId, path) =>
    ipcRenderer.invoke(CMD.revealWorkspaceFile, sessionId, path),
  // Electron 43 removed `File.path`, and this preload is CJS + sandboxed
  // (main/index.ts:266 records why it must stay that way), so a dropped
  // file's real path is only reachable through webUtils here. The renderer
  // gets a path string and never a File handle.
  pathForFile: (file) => webUtils.getPathForFile(file),
  settingKeys: SETTING_KEYS,
  getSetting: (key) => ipcRenderer.invoke(CMD.getSetting, key),
  setSetting: (key, value) => ipcRenderer.invoke(CMD.setSetting, key, value),
  // The desktop draws the 3D device card (ADR 0057); whether THIS machine's
  // GPU can is the renderer's probe. No setting since 2026-10-01.
  getDeviceScene: () => Promise.resolve(true),
  downloadVoiceModel: () => ipcRenderer.invoke(CMD.downloadVoiceModel),
  installVoiceModelFile: () => ipcRenderer.invoke(CMD.installVoiceModelFile),
  cancelVoiceModelDownload: () =>
    ipcRenderer.invoke(CMD.cancelVoiceModelDownload),
  removeVoiceModel: () => ipcRenderer.invoke(CMD.removeVoiceModel),
  onVoiceModel: (cb) => subscribe(EVT.voiceModel, cb),
  setVoiceEngine: (engine) => ipcRenderer.invoke(CMD.setVoiceEngine, engine),
  getMiniMaxKeyStatus: () => ipcRenderer.invoke(CMD.getMiniMaxKeyStatus),
  setMiniMaxKey: (key) => ipcRenderer.invoke(CMD.setMiniMaxKey, key),
  clearMiniMaxKey: () => ipcRenderer.invoke(CMD.clearMiniMaxKey),
  openExternal: (url) => ipcRenderer.invoke(CMD.openExternal, url),
  openWebPage: (sessionId, url) =>
    ipcRenderer.invoke(CMD.openWebPage, sessionId, url),
  getMiniMaxPlanKeyStatus: () =>
    ipcRenderer.invoke(CMD.getMiniMaxPlanKeyStatus),
  setMiniMaxPlanKey: (key) => ipcRenderer.invoke(CMD.setMiniMaxPlanKey, key),
  clearMiniMaxPlanKey: () => ipcRenderer.invoke(CMD.clearMiniMaxPlanKey),
  prepareMiniMaxVoice: () => ipcRenderer.invoke(CMD.prepareMiniMaxVoice),
  onMiniMaxVoice: (cb) => subscribe(EVT.voiceMinimax, cb),
  onMiniMaxSpeech: (cb) => subscribe(EVT.voiceMinimaxSpeech, cb),
  getDeepSeekKeyStatus: () => ipcRenderer.invoke(CMD.getDeepSeekKeyStatus),
  setDeepSeekKey: (key) => ipcRenderer.invoke(CMD.setDeepSeekKey, key),
  clearDeepSeekKey: () => ipcRenderer.invoke(CMD.clearDeepSeekKey),
  getProviderKeyStatus: (provider) =>
    ipcRenderer.invoke(CMD.getProviderKeyStatus, provider),
  setProviderKey: (provider, key) =>
    ipcRenderer.invoke(CMD.setProviderKey, provider, key),
  clearProviderKey: (provider) =>
    ipcRenderer.invoke(CMD.clearProviderKey, provider),
  checkModel: (role, provider, name) =>
    ipcRenderer.invoke(CMD.checkModel, role, provider, name),
  forgetModel: (id) => ipcRenderer.invoke(CMD.forgetModel, id),
  windowMinimize: () => ipcRenderer.send(CMD.windowMinimize),
  windowToggleMaximize: () => ipcRenderer.send(CMD.windowToggleMaximize),
  windowClose: () => ipcRenderer.send(CMD.windowClose),
  windowIsMaximized: () => ipcRenderer.invoke(CMD.windowIsMaximized),
  onWindowMaximized: (cb) => subscribe(EVT.windowMaximized, cb),
  windowIsFullScreen: () => ipcRenderer.invoke(CMD.windowIsFullScreen),
  onWindowFullScreen: (cb) => subscribe(EVT.windowFullScreen, cb),
  onOpenSettings: (cb) => subscribe(EVT.openSettings, () => cb()),
  onCloseRequested: (cb) => subscribe(EVT.closeRequested, () => cb()),
  pageShow: (sessionId, bounds) =>
    ipcRenderer.send(CMD.pageShow, sessionId, bounds),
  pageHide: () => ipcRenderer.send(CMD.pageHide),
  pageFreeze: () => ipcRenderer.invoke(CMD.pageFreeze),
  pageNavigate: (sessionId, to) =>
    ipcRenderer.send(CMD.pageNavigate, sessionId, to),
  pageState: (sessionId) => ipcRenderer.invoke(CMD.pageState, sessionId),
  pageOpenExternal: (sessionId) =>
    ipcRenderer.invoke(CMD.pageOpenExternal, sessionId),
  pageClearData: () => ipcRenderer.invoke(CMD.pageClearData),
  pageClose: (sessionId) => ipcRenderer.send(CMD.pageClose, sessionId),
  pagePick: (sessionId, on) => ipcRenderer.send(CMD.pagePick, sessionId, on),
  onPagePicked: (cb) => subscribe(EVT.pagePicked, cb),
  serversList: (sessionId) => ipcRenderer.invoke(CMD.serversList, sessionId),
  serversStart: (sessionId, name, confirmed) =>
    ipcRenderer.invoke(CMD.serversStart, sessionId, name, confirmed),
  serversStop: (sessionId, name) =>
    ipcRenderer.invoke(CMD.serversStop, sessionId, name),
  onServersChanged: (cb) => subscribe(EVT.serversChanged, cb),
  flowState: () => ipcRenderer.invoke(CMD.flowState),
  flowIssues: () => ipcRenderer.invoke(CMD.flowIssues),
  flowRefresh: () => ipcRenderer.invoke(CMD.flowRefresh),
  flowMarkRead: (issueId) => {
    void ipcRenderer.invoke(CMD.flowMarkRead, issueId).catch(() => undefined);
  },
  flowOpenSource: (url) => {
    void ipcRenderer.invoke(CMD.flowOpenSource, url).catch(() => undefined);
  },
  flowSettings: () => ipcRenderer.invoke(CMD.flowSettings),
  flowSetSettings: (next) => ipcRenderer.invoke(CMD.flowSetSettings, next),
  onFlow: (cb) => subscribe(EVT.flow, cb),
  roomAdapter: (report) => {
    void ipcRenderer.invoke(CMD.roomAdapter, report).catch(() => undefined);
  },
  roomDecision: () => ipcRenderer.invoke(CMD.roomDecision),
  roomEnter: (by) => ipcRenderer.invoke(CMD.roomEnter, by),
  roomDoorHello: () => ipcRenderer.invoke(CMD.roomDoorHello),
  roomReport: (m) => {
    void ipcRenderer.invoke(CMD.roomReport, m).catch(() => undefined);
  },
  roomAskLeave: () => {
    void ipcRenderer.invoke(CMD.roomAskLeave).catch(() => undefined);
  },
  roomLeft: () => {
    void ipcRenderer.invoke(CMD.roomLeft).catch(() => undefined);
  },
  roomDead: () => {
    void ipcRenderer.invoke(CMD.roomDead).catch(() => undefined);
  },
  roomFacts: (facts) => {
    void ipcRenderer.invoke(CMD.roomFacts, facts).catch(() => undefined);
  },
  roomPress: () => {
    void ipcRenderer.invoke(CMD.roomPress).catch(() => undefined);
  },
  onRoom: (cb) => subscribe(EVT.room, cb),
  roomSettings: () => ipcRenderer.invoke(CMD.roomSettings),
  roomSetSettings: (next) => ipcRenderer.invoke(CMD.roomSetSettings, next),
  onPageState: (cb) => subscribe(EVT.pageState, cb),
  onPageCommand: (cb) => subscribe(EVT.pageCommand, cb),
  onPageOpen: (cb) => subscribe(EVT.pageOpen, cb),
  onWorkspace: (cb) => subscribe(EVT.workspace, cb),
  onRepo: (cb) => subscribe(EVT.repo, cb),
  onResume: (cb) => subscribe(EVT.resume, cb),
  onUndo: (cb) => subscribe(EVT.undo, cb),
  onLive: (cb) => subscribe(EVT.live, cb),
  onAttachProgress: (cb) => subscribe(EVT.attachProgress, cb),
  onRecord: (cb) => subscribe(EVT.record, cb),
  onOverlay: (cb) => subscribe(EVT.overlay, cb),
  onSpeech: (cb) => subscribe(EVT.speech, cb),
  onAgent: (cb) => subscribe(EVT.agent, cb),
  onTurn: (cb) => subscribe(EVT.turn, cb),
  onReset: (cb) => subscribe(EVT.reset, cb),
  onTitle: (cb) => subscribe(EVT.title, cb),
  onSessionDeleted: (cb) => subscribe(EVT.sessionDeleted, cb),
  onSessionsAdded: (cb) => subscribe(EVT.sessionsAdded, cb),
  onNavBlocked: (cb) => subscribe(EVT.navBlocked, cb),
  onVoice: (cb) => subscribe(EVT.voice, cb),
};

contextBridge.exposeInMainWorld("herta", bridge);

// The room's data port (ADR 0090 §3, "The port"). `subscribe` drops an
// event's ports and the bridge cannot carry one, so this one handler posts
// the port to the page's own window, at the page's own origin. The page
// takes it only from its own window, and passes it on to the room's frame.
ipcRenderer.on(EVT.roomPort, (event) => {
  const [port] = event.ports;
  if (port === undefined) return;
  window.postMessage({ kind: ROOM_PORT_MESSAGE }, window.location.origin, [
    port,
  ]);
});

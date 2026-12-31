import type { MessageKey } from "../keys.js";

export const en = {
  "nav.voice": "Voice",
  "nav.dream": "Dream",
  "nav.keys": "API keys",
  "nav.models": "Models",
  "nav.coprocessor": "Coprocessor",
  "nav.language": "Language",
  "nav.window": "Window",
  "nav.update": "Updates",
  "nav.backup": "Backup",
  "update.intro":
    "New versions download in the background and install when Herta exits.",
  // What counts as exiting, by platform and the tray setting (ADR 0092):
  // the close button only hides the app, and Windows ends a running app at
  // shutdown without letting it install.
  "update.exitWinTray":
    "Closing the window keeps Herta running in the tray, and shutting the PC down installs nothing either. Choose Exit in the tray menu, or press Restart & update once an update is ready.",
  "update.exitWin":
    "Shutting the PC down while Herta is running installs nothing. Close the window first.",
  "update.exitTray":
    "Closing the window keeps Herta running in the tray and installs nothing. Choose Exit in the tray menu.",
  "update.exitMac":
    "Closing the window keeps Herta running and installs nothing. Quit with ⌘Q.",
  "update.waitingAria": "Update ready",
  "update.betaLead": "Beta: ",
  "update.betaNotice":
    "still under test — releases may include breaking changes, and past sessions or settings may not fully survive an update.",
  "update.auto": "Automatic updates",
  "update.autoDesc": "When off, updates happen only on a manual check.",
  "update.currentVersion": "Current version",
  "update.checkNow": "Check for updates",
  "update.restartNow": "Restart & update",
  "update.checking": "Checking…",
  "update.available": "New version found:",
  "update.downloading": "Downloading",
  "update.ready": "Ready — installs when Herta exits:",
  "update.error": "Check failed",
  "update.unreachable":
    "The update server (GitHub) could not be reached. Check the network or VPN; the latest build is also on Baidu Netdisk.",
  "update.netdisk": "Open Baidu Netdisk",
  "update.upToDate": "Up to date",
  "update.notChecked": "Not checked yet",
  "update.unsupported": "Updates unavailable here",
  // Backup (ADR 0097).
  "backup.intro":
    "A backup is one ZIP file with all your sessions, attachments, Herta's Dream memories, the workspaces the app made, and your settings.",
  "backup.limits":
    "API keys and the project folders you chose, with the session attachments kept in them, are not in it. The file is not encrypted, and anyone who has it can read your conversations, so keep it somewhere safe.",
  "backup.save": "Back up",
  "backup.saveDesc": "Save all of this to a place you choose",
  "backup.saveButton": "Back up…",
  "backup.restore": "Restore",
  "backup.restoreDesc":
    "Add a backup's sessions and files to this computer; nothing already here changes",
  "backup.restoreButton": "Choose file…",
  "backup.cancel": "Cancel",
  "backup.unsupported": "Backup unavailable here",
  "backup.chosen": "Backup from {date}",
  "backup.chosenDesc":
    "Sessions in it: {sessions}, already on this computer: {present}. Restore only a backup you saved yourself.",
  "backup.confirm": "Restore",
  "backup.saving": "Backing up",
  "backup.reading": "Reading the backup",
  "backup.restoring": "Restoring",
  "backup.saved": "Backup complete. Sessions: {sessions}, size: {size}.",
  "backup.leftOut":
    "Files left out because they could not be read or are links: {n}.",
  "backup.restored": "Restore complete. Sessions added: {added}.",
  "backup.present": "Already on this computer and unchanged: {n}.",
  "backup.missing": "Files that could not be restored: {n}.",
  "backup.dreamsKept":
    "Herta already has Dream memories on this computer, so the backup's were not added.",
  "backup.dreamsBusy":
    "Herta was dreaming, so the backup's Dream memories were not restored. If she still has none on this computer when she has finished, restore this backup again.",
  "backup.settings": "Restored settings apply after you restart the app.",
  "backup.partly":
    "Sessions restored so far are kept: {n}. Restore the same backup again to continue.",
  "backup.fail.busy":
    "A reply or a task is still in progress. Back up when it has finished.",
  "backup.fail.saveFull":
    "There is not enough disk space. Free some space, or choose another place.",
  "backup.fail.unwritable":
    "The place you chose cannot be written to. Choose another place.",
  "backup.fail.save": "The backup was not completed. Try again.",
  "backup.fail.unreadable":
    "The file cannot be read. Check the file, then choose it again.",
  "backup.fail.notABackup":
    "This file is not a Herta backup. Choose a file saved with “Back up”.",
  "backup.fail.damaged":
    "The backup is incomplete or damaged. Choose another backup.",
  "backup.fail.newer":
    "This backup was made by a newer version of Herta. Update the app first.",
  "backup.fail.restoreFull":
    "There is not enough disk space. Free some space, then restore again.",
  "backup.fail.restore": "The restore was not completed. Try again.",
  "backup.fail.cancelled": "The restore was cancelled.",
  "nav.group.general": "General",
  "nav.group.herta": "Herta",
  "nav.group.engine": "Engine",
  "window.theme": "Appearance",
  "window.themeDesc": "Light or dark; System follows the operating system.",
  "window.avatar": "Avatar",
  "window.avatarDesc": "Shown when you steer the coprocessor.",
  "window.avatarMale": "Male",
  "window.avatarFemale": "Female",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "theme.system": "System",
  "window.closeToTray": "Close to tray",
  "window.closeToTrayDesc":
    "Closing the window keeps Herta running in the system tray; when this is off, closing quits.",
  // macOS (2026-09-23): the icon sits in the menu bar, and a Mac app does not
  // quit when its window closes — it stays in the Dock until ⌘Q.
  "window.closeToTrayMac": "Close to menu bar",
  "window.closeToTrayDescMac":
    "Closing the window keeps Herta running in the menu bar; when this is off, it only closes the window, and Herta stays in the Dock until you quit with ⌘Q.",
  // Attention (ADR 0072 §1): what notifies, and the keep-awake hold.
  "window.notifications": "Notifications",
  "window.notificationsDesc":
    "When the window is in the background, a notification appears if something needs you or a longer reply finishes.",
  "window.keepAwake": "Keep awake during runs",
  "window.keepAwakeDesc":
    "Keeps the computer from sleeping while Brick runs; the display may still turn off.",
  "window.predictions": "Composer predictions",
  "window.predictionsDesc": "The message box suggests what you might say next.",
  "window.minimize": "Minimize",
  "window.maximize": "Maximize",
  "window.restore": "Restore",
  "window.closeBtn": "Close",
  "settings.eyebrow": "Settings",
  "settings.closeAria": "Close settings",
  "settings.shortcuts": "Shortcuts",
  "settings.sectionsAria": "Settings sections",
  "settings.dialogAria": "Settings",
  "settings.updateReadyAria": "Settings, update ready",
  "settings.loadFailed":
    "Could not load this setting — reopen Settings to retry",
  "language.rowLabel": "Display language",
  "language.intro": "The language of buttons, menus and notices.",
  "language.interactionRowLabel": "Interaction language",
  "language.interactionDesc":
    "The language Herta speaks in. Applies to new sessions; English sessions have no voice yet.",
  "language.follow": "Follow UI language",
  "topbar.toggleSidebar": "Toggle sidebar",
  "topbar.search": "Search sessions",
  "topbar.newSession": "New session",
  "topbar.resolveApprovalFirst": "Resolve the pending approval first",
  "topbar.settings": "Settings",
  "topbar.showDevice": "Show the device card",
  "topbar.showDeviceState": "Show the device card · {state}",
  "topbar.showRepo": "Show the repository card",
  "session.untitled": "Untitled",
  "session.searchPlaceholder": "Search sessions",
  "session.filterAria": "Filter sessions by title",
  "session.noMatches": "No matching sessions",
  "session.searching": "Searching transcripts…",
  "session.searchUnavailable": "(content search unavailable — titles only)",
  "session.pendingApproval": "Pending approval",
  "session.confirmDelete": "Confirm delete",
  // What the delete takes along (ADR 0091), and what it could not.
  "session.filesToBin": "Workspace files ({n}) go to the {bin}",
  "session.filesToBinMany": "Workspace files ({n}+) go to the {bin}",
  "session.openFolder": "Open folder",
  "session.deleting": "Deleting…",
  "session.deleteFailed": "Delete failed",
  "session.filesKept":
    "The session is deleted, but the files in its workspace could not be moved to the {bin} and are still in their folder. If you no longer need them, open the folder and delete them there.",
  "session.copiesKept":
    "The session is deleted, but the copies of its attached files could not be removed and are still in the workspace. Close any program that is using them, then open the folder and delete them there.",
  "session.filesKeptDismiss": "Dismiss",
  "bin.windows": "Recycle Bin",
  "bin.mac": "Trash",
  "bin.linux": "trash",
  "session.deleteAria": "Delete session",
  "session.openFailed": "Could not open",
  "session.damaged": "Archive damaged",
  "session.newerVersion": "Update needed",
  "session.switchInterrupts":
    "This interrupts the current reply — click again to confirm",
  "session.menuAria": "Session actions",
  "session.rename": "Rename",
  "session.renameAria": "Session name",
  "session.renameFailed": "Rename failed",
  "session.export": "Export as Markdown…",
  "session.exported": "Exported",
  "session.exportFailed": "Export failed",
  "export.user": "Trailblazer",
  "export.herta": "Herta",
  "export.startedAt": "Started {time}",
  "export.exportedAt": "Exported {time}",
  "session.group.today": "Today",
  "session.group.yesterday": "Yesterday",
  "session.group.previous7Days": "Previous 7 Days",
  "session.group.older": "Older",
  "voice.realtime": "Real-time voice",
  "voice.realtimeDesc": "Open the terminal microphone.",
  "voice.realtimeMissing":
    "This install lacks the voice runtime — she can only type for now.",
  "voice.realtimeFailed":
    "The voice process failed repeatedly; it is off for this run. Restart Herta to retry.",
  "voice.model": "Voice model",
  "voice.modelAbsent": "About {size} MB; available once downloaded.",
  "voice.modelDev": "Using the model in the workspace's data/tts.",
  "voice.modelDownload": "Download",
  "voice.modelFromFile": "Install from file…",
  "voice.modelDownloading": "Downloaded {received} / {total} MB",
  "voice.modelInstalling": "Checking and installing…",
  "voice.modelCancel": "Cancel",
  "voice.modelReady": "Installed, about {size} MB on disk.",
  "voice.modelRemove": "Remove",
  "voice.modelFailed.network":
    "GitHub could not be reached to download the model. Check the network or VPN and retry.",
  "voice.modelFailed.http": "The server did not return the model file.",
  "voice.modelFailed.size":
    "The downloaded file had the wrong size; discarded.",
  "voice.modelFailed.hash":
    "The downloaded file failed its checksum; discarded.",
  "voice.modelFailed.archive":
    "The model archive could not be unpacked. Try again.",
  "voice.modelFailed.verify": "The model files failed verification. Try again.",
  "voice.modelFailed.disk": "Writing to this machine failed; check disk space.",
  "voice.modelFailed.cancelled": "Cancelled.",
  "voice.modelFailed.not_model":
    "The chosen file is not the voice model this version needs, or its download is incomplete. Download it again, then choose it.",
  "voice.modelFailed.unreadable":
    "The chosen file could not be read. Check that it can be opened and try again.",
  "voice.modelNetdisk":
    "{why} The model file is also on Baidu Netdisk; download it there, then install from the file.",
  "voice.engine": "Voice engine",
  "voice.engineDesc":
    "The downloaded local model, or the cloud model that sounds better.",
  "voice.engine.local": "Local model",
  "voice.engine.minimax": "MiniMax cloud",
  "voice.minimaxKey": "MiniMax API key",
  "voice.minimaxKeyDesc":
    "Pay-as-you-go. Generates the voice ID; also synthesizes speech when no plan key is set. Get one at platform.minimaxi.com.",
  "voice.minimaxKeyAria": "MiniMax API key",
  "voice.keyDelete": "Delete",
  "voice.minimaxHelpAria": "About the keys",
  "voice.minimaxHelp":
    "Cloud voice needs an API key for two jobs: generating the voice ID and synthesizing speech. The voice ID can only be generated with the MiniMax API key (pay-as-you-go, once). Speech prefers the Token Plan key (free within the plan) and uses the API key when none is set.",
  "voice.minimaxKeyRejected": "Key rejected",
  "voice.minimaxKeyQuota": "Out of balance",
  "voice.minimaxKeyUnchecked": "Unchecked",
  "voice.speechRefused.quota":
    "The account is out of balance; replies type unvoiced until it is topped up.",
  "voice.speechRefused.auth":
    "MiniMax refused the key; replies type unvoiced until it is fixed.",
  "voice.speechRefused.invalid_key":
    "MiniMax did not accept the key; replies type unvoiced until it is fixed.",
  "voice.minimaxPlanKey": "Token Plan key",
  "voice.minimaxPlanKeyDesc":
    "Optional. Synthesizes speech under a Token Plan subscription.",
  "voice.minimaxPlanKeyAria": "MiniMax Token Plan key",
  "voice.minimaxRejected":
    "MiniMax did not accept that key — check it and try again.",
  "voice.clonePreparing": "Preparing her voice…",
  "voice.cloneRetry": "Retry",
  "voice.cloneFailed.no_key": "Enter a MiniMax key first.",
  "voice.cloneFailed.no_clone_key":
    "Generating the voice ID needs the MiniMax API key (pay-as-you-go); enter it and retry.",
  "voice.cloneFailed.invalid_key": "MiniMax did not accept the key.",
  "voice.cloneFailed.auth":
    "MiniMax refused the request; check the key and the account.",
  "voice.cloneFailed.rate": "Too many requests; try again shortly.",
  "voice.cloneFailed.quota": "The account is out of balance.",
  "voice.cloneFailed.sensitive":
    "The reference recording failed the platform's content check.",
  "voice.cloneFailed.voice_missing": "The voice on the platform has expired.",
  "voice.cloneFailed.invalid":
    "The platform did not accept the request's parameters.",
  "voice.cloneFailed.network":
    "MiniMax could not be reached; check the network and retry.",
  "voice.cloneFailed.http": "MiniMax returned an unexpected response.",
  "voice.cloneFailed.cancelled": "Cancelled.",
  "voice.cloneFailed.other": "Cloning failed; try again later.",
  "voice.cloneFailed.reference": "This install lacks the reference recording.",
  "voice.english": "Read English aloud",
  "voice.englishDesc":
    "In a Chinese conversation, sentences containing English are spoken too, possibly with an accent. When off, they appear as text only.",
  "voice.clean": "Clean voice",
  "voice.cleanDesc": "Play her synthesized voice without the terminal effect.",
  "voice.mute": "Mute voice",
  "voice.muteDesc": "Silence all of Herta's voice.",
  "voice.volume": "Volume",
  "voice.volumeDesc": "Adjust the loudness of Herta's voice.",
  "dream.enable": "Enable Dream",
  "dream.enableDesc": "Dreaming uses your {provider} API quota.",
  // "Dream for less" (ADR 0088 amendment item 30): what it does for the
  // provider the next pass runs on. Applies from the next pass.
  "dream.cheaper": "Economy mode",
  "dream.cheaperDescDeepseek":
    "Dreams only in DeepSeek's off-peak hours (outside 01:00–04:00 and 06:00–10:00 UTC on weekdays), at half the price.",
  "dream.cheaperDescGemini":
    "Each call uses Gemini's flex tier: half the price, a few minutes per call, retried later when Gemini is busy.",
  "dream.cheaperDescOpenai":
    "Each call uses GPT's background mode (done within 2 hours) at 30% off; in this mode OpenAI keeps the request's data for a while.",
  // A refusal or a suspension ended a pass (ADR 0088 amendment item 28).
  "dream.stoodDownRefusal":
    "{provider} declined a dream request, so that pass stopped. Dreaming is back on DeepSeek Pro until you pick a model again in Models.",
  "dream.stoodDownSuspended":
    "{provider} suspended this account's access to the model, so that pass stopped. Dreaming is back on DeepSeek Pro until you pick a model again in Models.",
  "dream.intro":
    "Dream is Herta's downtime. While you are away, she looks back over your sessions and writes down the memorable moments — coming to know you a little better the longer you work together.",
  // Punctuation rule (owner 2026-08-27): a single-clause LABEL or status
  // carries no terminal period — only prose that explains or instructs keeps
  // one. So "Could not save — try again." keeps its period and "Restart to
  // apply" does not. (No contraction: UI copy is formal register.)
  "common.couldntSave": "Could not save — try again.",
  "common.restartToApply": "Restart to apply",
  // Not "stored encrypted" unconditionally (platform review 2026-09-23): on a
  // Linux desktop without a keyring the key is a plaintext, owner-only file,
  // and deepseek.unencrypted says so under this line.
  "deepseek.intro":
    "The API key is stored on this device, encrypted by the OS keychain when one is available.",
  "deepseek.checking": "Checking…",
  "deepseek.statusFailed": "Could not check the key status",
  "deepseek.connected": "Connected",
  "deepseek.noKey": "No key set",
  "deepseek.replaceKey": "Replace key…",
  "deepseek.keyAria": "DeepSeek API key",
  "deepseek.save": "Save",
  "deepseek.verifying": "Verifying…",
  "deepseek.deleting": "Deleting…",
  "deepseek.rejected": "DeepSeek rejected that key — check it and try again.",
  "deepseek.busy": "Finish the current turn first",
  "deepseek.unverified":
    "Saved, but could not reach DeepSeek to verify it — check your connection if Herta does not respond.",
  "deepseek.unencrypted":
    "Stored unencrypted — this device has no secure keychain available.",
  // Settings → API keys (ADR 0088 §20).
  "keys.others":
    "Optional providers: once a key is saved, their models can be chosen in Settings → Models. These keys stay on this device too.",
  "keys.provider.deepseek": "DeepSeek",
  "keys.desc.deepseek": "Get one at platform.deepseek.com.",
  "keys.provider.anthropic": "Claude",
  "keys.provider.openai": "GPT",
  "keys.provider.gemini": "Gemini",
  "keys.desc.anthropic": "Get one at console.anthropic.com.",
  "keys.desc.openai": "Get one at platform.openai.com.",
  "keys.desc.gemini": "Get one at aistudio.google.com.",
  "keys.aria": "{provider} API key",
  "keys.rejected": "{provider} rejected that key — check it and try again.",
  "keys.malformed":
    "The key contains an invalid character, such as a space or a full-width letter, and was not saved. Please copy it again and paste it here.",
  // Settings → Models (ADR 0081, ADR 0088 §21).
  "models.intro":
    "Herta's model applies from your next message, the prediction's from its next guess, Brick's from the next delegation, Dream's from the next pass.",
  "models.herta": "Herta",
  "models.hertaDesc": "The model used when talking with Herta.",
  "models.prediction": "Composer prediction",
  "models.predictionDesc": "The model that predicts your next message.",
  "models.banzhuan": "Brick",
  "models.banzhuanDesc": "The model Brick runs tasks with.",
  "models.dream": "Dream",
  "models.dreamDesc": "The model that writes her dream pages and judges them.",
  "models.aria": "{role} model",
  "models.needsKey": "Needs a key",
  // The two-level picker and Other… (ADR 0088 amendment 2026-12-04).
  "models.providerMenu": "{provider} models",
  "models.typed": "Custom",
  "models.forget": "Remove {model}",
  "models.other": "Other…",
  "models.otherTitle": "Another {provider} model",
  "models.otherField": "{provider} model name",
  "models.otherHint": "As the provider's docs write it, e.g. {example}",
  "models.otherBack": "Back",
  "models.check": "Check",
  "models.checking": "Checking…",
  "models.fail.empty": "Type a model name first.",
  "models.fail.invalid":
    "A model name is letters, digits, dots, hyphens and underscores.",
  "models.fail.wrongProvider": "That is another provider's model name.",
  "models.fail.notForRole": "{role} does not support this series.",
  "models.fail.noKey": "Add a {provider} key in API keys first.",
  "models.fail.keyRejected": "{provider} did not accept the key.",
  "models.fail.unknownModel":
    "{provider} has no model named {id}, or this key may not use it.",
  "models.fail.refused": "{id} declined the check.",
  "models.fail.suspended": "{provider} has suspended this account's access.",
  "models.fail.unreachable":
    "{provider} could not be reached. Try again later.",
  "models.fail.failed": "The check did not pass.",
  "models.fail.failedStatus": "The check did not pass ({status}).",
  "models.fail.noCompletion":
    "{id} is reserved for {banzhuan}; completion mode does not support it, so {role} cannot use it.",
  "keyprompt.title": "Connect Herta to DeepSeek",
  // "stored in your OS keychain", not "stored encrypted" (audit BL18):
  // key-store falls back to plaintext when safeStorage reports no encryption
  // available, and this card is shown BEFORE anything knows which it will be.
  // The honest per-state string (deepseek.unencrypted) exists and is used in
  // Settings once the key is saved.
  "keyprompt.body":
    "Herta needs a DeepSeek API key to think. It is stored on this device — in your OS keychain when one is available — and never leaves your machine except to call DeepSeek.",
  // Where to get one (audit BL19) — platform.deepseek.com appeared in exactly
  // one pane of the app and in neither the README nor the website, so a user
  // met with a key prompt on first launch had nowhere to go.
  "keyprompt.where": "Get a key at platform.deepseek.com",
  "keyprompt.notNow": "Not now",
  "keyprompt.saveSend": "Save & send",
  "keyprompt.saveFail": "Could not save the key — try again.",
  "device.state.idle": "Idle",
  "device.state.working": "Working",
  "device.state.reading": "Reading",
  "device.state.writing": "Writing",
  "device.state.runningCommand": "Running a command",
  "device.state.verifying": "Verifying",
  "device.state.awaitingApproval": "Awaiting approval",
  "device.state.done": "Done",
  "device.state.error": "Error",
  "banzhuan.legend.idle": "nothing delegated; it waits",
  "banzhuan.legend.delegated": "on the task you gave it",
  "banzhuan.legend.waitingApproval": "held on your approval",
  "banzhuan.legend.succeeded": "finished clean — a green light",
  "banzhuan.legend.failed": "it failed; open the run to see which step",
  // The Coprocessor pane is written in Herta's own hand (owner 2026-09-29:
  // "the banzhuan section copy should be like The Herta's writing") — her
  // written register, not UI chrome: the intro, the row descriptions and the
  // legend. The formal-register rule for UI copy does not govern them.
  "banzhuan.intro":
    "The Differential Coprocessor. I call it the Brick: the grunt work of code is its job. Delegate with the full @板砖; without the @, it does not move. The ring on its face is its state:",
  "banzhuan.thinking": "Thinking effort",
  "banzhuan.thinkingDesc":
    "How long it thinks before acting: higher is more thorough, and slower and costlier. Applies from the next delegation.",
  "banzhuan.thinking.low": "Low",
  "banzhuan.thinking.high": "High",
  "banzhuan.thinking.max": "Max",
  "banzhuan.noBash": "No bash on this machine",
  "banzhuan.noBashDesc":
    "It runs on bash, and there is none here, so it takes no coding work. Install bash (on Windows, Git for Windows includes one), then restart. Chat is unaffected.",
  "banzhuan.pdfPictures": "Transcribe PDF pictures",
  "banzhuan.pdfPicturesDesc":
    "When you attach a PDF, a model first writes its pictures out as text, at most 40 calls a document. Off works too: the pictures stay, and it looks at them itself when it needs to. Applies at once.",
  "approval.title": "Permission request",
  "approval.allow": "Allow",
  "approval.alwaysAllow": "Allow for this task",
  "approval.deny": "Deny",
  "approval.risk.read": "Read workspace",
  "approval.risk.write": "Write workspace",
  "approval.risk.destructive": "Destructive operation",
  "approval.risk.network": "Network access",
  "approval.risk.unknown": "Effect unknown",
  "approval.reason.commandUnknown": "Unrecognized command — review carefully",
  "approval.reason.commandInterpreter":
    "Interpreter runs a script — review the script and arguments",
  "approval.reason.commandDestructive":
    "Destructive command — confirm before allowing",
  "approval.reason.commandNetwork": "This command makes a network call",
  "approval.reason.commandWrite": "This command writes files",
  "approval.reason.commandReaderPath":
    "Reads a sensitive or out-of-workspace path",
  "approval.reason.commandRecursiveRead":
    "Recursive read bypasses the credential guard",
  "approval.reason.commandVcs":
    "This git command changes the repository or working tree",
  "approval.reason.commandFs":
    "Filesystem operation (create / copy / move) — check the paths",
  "approval.reason.commandDelete":
    "This command deletes files — check the paths",
  "approval.reason.commandProcess":
    "This command ends processes — check the target",
  "approval.reason.commandCwdEscape":
    "This command may leave the workspace directory, where later relative paths are unguarded — check the target",
  "approval.reason.commandUnresolved": "This command has unresolved parts",
  "approval.reason.commandSystem":
    "Changes system settings or drives other apps — asked every time",
  "approval.reason.commandHarnessState":
    "May reach .herta, the application's own state, in a way the line does not show — asked every time",
  "approval.reason.commandDownloadExec":
    "Downloads a package and runs it — asked every time",
  "approval.reason.commandOpaque":
    "What this runs cannot be read from the command (encoded, computed, or fed on input), or it changes how later commands are read — asked every time",
  "approval.reason.commandGitInternals":
    "Changes git's own files or settings (hooks, config, remotes), which later git commands act on — asked every time",
  "approval.reason.commandGitOption":
    "This git command only reads; it asks because of the option before it (-C, --no-pager)",
  "approval.reason.commandOutside":
    "Touches a path outside the workspace — check the path",
  "approval.reason.commandShared":
    "Changes something outside the project (containers, your own tools or settings) — check it",
  "approval.reason.commandLocalExec":
    "Runs a program from the workspace — review it and its arguments",
  "approval.reason.commandInterpreterInline":
    "Interpreter runs inline code the record never showed — review it",
  "approval.reason.commandScript": "Runs a project script — review the script",
  "approval.reason.commandEnv":
    "Changes the environment or command paths later commands use — review it",
  "approval.alsoClasses": "Also: {list}",
  "approval.consequence.discardsUncommitted":
    "Note: discards uncommitted changes — they cannot be recovered.",
  "approval.consequence.deletesUntracked":
    "Note: deletes untracked files — they cannot be recovered.",
  "approval.consequence.deletesStash":
    "Note: deletes stashed work — it cannot be recovered.",
  "approval.consequence.rewritesLocalHistory":
    "Note: rewrites local commit history.",
  "approval.consequence.rewritesRemoteHistory":
    "Note: overwrites the remote branch's history.",
  "approval.consequence.concludesInProgressOperation":
    "Note: a merge/rebase is mid-flight — this step concludes it.",
  "app.fanNotice":
    "Herta is a character from Honkai: Star Rail, © HoYoverse. Unofficial fan project, unaffiliated with and not endorsed by HoYoverse.",
  "approval.diffShowAria":
    "Show the diff: {n} changed lines, {add} added, {del} removed",
  "approval.diffHideAria": "Hide the diff",
  "approval.reason.writeNewFile": "Creates a new file",
  "approval.reason.editFile": "Edits an existing file",
  "approval.reason.strReplaceEditor": "Writes a file",
  "approval.heredocFolded": "    ⋯ {n} lines folded — see the diff below ⋯",
  "approval.linkLeads": "{path} leads through a link to {target}",
  "approval.hiddenCharacters":
    "This request holds characters that are invisible or change the order the text is shown in. They are written out as ⟨U+…⟩. Check them before you allow it.",
  "approval.remembersFiles":
    "“Allow for this task”: later file writes inside the workspace no longer ask in this task.",
  "approval.remembersProgram":
    "“Allow for this task”: later {program} commands usually no longer ask in this task. Those of a higher risk still do.",
  "approval.remembersProgramAndFiles":
    "“Allow for this task”: later {program} commands and file writes inside the workspace usually no longer ask in this task. Those of a higher risk still do.",
  "approval.autoReviewEnable": "Turn on auto-review",
  "approval.autoReviewNote":
    "Once on, file writes in this workspace that undo can take back run directly, and a review model allows or denies everything else against what you asked; what it cannot judge still asks you. It can be turned off from the device card's menu.",
  "composer.placeholder": "Message Herta…",
  "composer.quote.remove": "Remove this quote",
  "quote.header": "Quote",
  "quote.truncated": "… ({n} more line(s) not quoted)",
  "quote.page": "p. {n}",
  "quote.pages": "pp. {from}–{to}",
  "quote.para": "¶ {n}",
  "quote.paras": "¶ {from}–{to}",
  "quote.word": "What you wrote under it in the Broadcast: {word}",
  "quote.broadcast":
    "Interastral Peace Broadcast No. {n}, relayed by Herta Space Station",
  "composer.quote.placeholder": "Ask about this…",
  "composer.predictionAria": "Suggested next message — press Tab to fill it in",
  "composer.aria": "Message composer",
  "composer.send": "Send message",
  "composer.stop": "Interrupt the current turn",
  "composer.attach": "Add files",
  "composer.attach.formats":
    "Images .png .jpg, documents .pdf .docx .xlsx .pptx, plus .md .txt .csv .json .py .ts and other text",
  // The composer-notice pill (owner 2026-08-27): terse, formal, and NO
  // trailing period — a pill is a label, not a sentence. Settings-row prose
  // keeps its periods; these do not.
  "composer.attach.busy":
    "The current turn is still in progress — files cannot be added",
  "composer.attach.tooMany": "Ten files at most",
  "composer.attach.failed": "Adding files failed",
  "composer.attach.overLimit": "Over 64 MB — not added",
  "composer.attach.noWorkspace":
    "The workspace folder cannot be opened. Set it again",
  // While a document is read (2026-09-30): the read itself shows as the
  // file's row with a hairline (2026-10-01); these answer the user's acts.
  "composer.attach.stillReading": "Still reading the previous file",
  "composer.attach.waitToSend": "Sending waits until the file is read",
  "composer.attach.denied": "Credential-shaped — refused",
  // The staged strip (ADR 0048): pictures waiting to be sent WITH a message.
  "composer.staged": "Images to send",
  "composer.staged.remove": "Remove",
  // Enter with staged pictures and no words (owner 2026-08-27): pictures
  // ride a message; an empty user block is not a message.
  "composer.attach.needText": "Say something first",
  // The per-message picture cap (owner 2026-08-27): a message is a moment,
  // not an album.
  "composer.attach.imageLimit": "Five pictures at most",
  // A message while Brick works (ADR 0063): held above the composer, sent as
  // the next turn unless interjected or taken back. The composer keeps its
  // ordinary placeholder meanwhile (owner 2026-09-15): the card says it.
  "composer.hold.label": "Sent after Brick finishes",
  "composer.hold.aria": "Message queued to send",
  "composer.hold.steer": "Interject now",
  "composer.hold.edit": "Edit",
  "composer.hold.discard": "Withdraw",
  // 继续 (ADR 0071 §1.4): Brick's last run was interrupted — the app exited
  // under it, or the user pressed Stop — and can be continued where it stood.
  // @ mentions (ADR 0072 §2): @brick first while the query can still become
  // it, then the matching workspace files.
  "composer.mentions.aria": "Mentions",
  "composer.mentions.brick": "Delegate to the coprocessor",
  "composer.mentions.files": "Workspace files",
  "composer.chip.copy": "Copy",
  "composer.chip.copyRelative": "Relative path",
  "composer.chip.copyAbsolute": "Absolute path",
  "composer.chip.copyName": "File name",
  "composer.chip.openViewer": "Open in viewer",
  "composer.chip.openDefault": "Open in default app",
  "composer.chip.reveal": "Show in file manager",
  "composer.chip.remove": "Remove",
  "composer.resume.text": "Brick's last run was interrupted.",
  "composer.resume.action": "Continue",
  "composer.resume.aria": "Continue the interrupted run",
  // Click-to-enlarge lightbox (ADR 0048 §4a). `lightbox.open` prefixes the
  // thumb button's aria-label, followed by the filename.
  "lightbox.open": "View picture",
  "lightbox.close": "Close",
  "lightbox.zoomIn": "Zoom in",
  "lightbox.zoomOut": "Zoom out",
  // The pill's tooltip: a bare wheel scrolls, so the zoom gesture is said
  // here (owner 2026-08-28).
  "lightbox.zoomHint": "Ctrl + wheel to zoom, drag to pan",
  // macOS: ⌘, and the trackpad pinch a Mac user reaches for (2026-09-23).
  "lightbox.zoomHintMac": "Pinch or ⌘ + wheel to zoom, drag to pan",
  "connect.button": "Connect to Herta",
  "connect.failed": "Session start failed — try again",
  "workspace.rewind": "Rewind to here",
  // Copy a reply (ADR 0072 §3): her prose, without the code.
  "workspace.copyReply": "Copy reply",
  "workspace.copied": "Copied",
  "workspace.copyFailed": "Copy failed",
  // Under a reply the turn was stopped in (ADR 0036 amendment 2026-12-31).
  "workspace.replyStopped": "Interrupted",
  "workspace.editsNotReverted": "Edited files were not reverted",
  "workspace.rewindFailed": "Rewind failed",
  "workspace.undoEdits": "Undo changes",
  "workspace.editsUndone": "Changes undone",
  "workspace.editsUndoneLeftAlone": "Changes undone; not restored: {files}",
  "workspace.undoFailed": "Undo failed",
  "workspace.listJoin": ", ",
  "activity.thinking": "Thinking…",
  "activity.undo.chip": "Undo",
  "activity.undo.chipTitle": "Undo Brick's file changes from this turn",
  "activity.undo.chipDone": "Undone",
  "activity.undo.summary": "Changes from this turn undone",
  "activity.undo.count.restored": "{n} restored",
  "activity.undo.count.deleted": "{n} deleted",
  "activity.undo.count.left": "{n} not restored",
  "activity.undo.result.restored": "restored",
  "activity.undo.result.deleted": "deleted (created this turn)",
  "activity.undo.result.unchanged": "no restore needed",
  "activity.undo.result.changed_since": "modified since; not restored",
  "activity.undo.result.not_kept": "no backup kept; not restored",
  "activity.undo.result.outside_workspace":
    "outside the workspace; not restored",
  "activity.undo.result.failed": "write failed; not restored",
  "activity.undo.commands": "modified by a command; not restored",
  "activity.undo.commandsUnknown":
    "Commands ran this turn; any changes they made were not restored",
  "workspace.processing": "Working…",
  "workspace.took": "Took",
  "workspace.recapping": "Tidying conversation history…",
  "workspace.turnFailed":
    "The connection was lost and this reply was not delivered. Please send again.",
  "workspace.turnFailedNoKey":
    "No {provider} API key is set. Add one in Settings, then send again.",
  "workspace.turnFailedKeyRejected":
    "{provider} did not accept the current API key. Replace it in Settings, then send again.",
  "workspace.turnFailedKeyUnusable":
    "The {provider} API key contains an invalid character and cannot be used. Replace it in Settings, then send again.",
  "workspace.turnFailedNoBalance":
    "The {provider} account has insufficient balance. Top it up, then send again.",
  "workspace.turnFailedLimitReached":
    "The {provider} account has reached its usage limit. Raise the limit or wait for it to reset, then send again.",
  "workspace.turnFailedRateLimited":
    "Too many requests: {provider} is limiting the rate. Please send again shortly.",
  "workspace.turnFailedNoAccess":
    "{provider} denied access. Please check the account's permissions and whether your region is supported.",
  "workspace.turnFailedModelUnavailable":
    "{provider} does not offer the selected model or endpoint. Please choose another model in Settings, or update the app.",
  "workspace.turnFailedBusy":
    "{provider}'s servers are busy. Please send again later.",
  "workspace.turnFailedServerError":
    "{provider} reported a server error. Please send again later.",
  "workspace.turnFailedTls":
    "The secure connection to {provider} was refused, usually by a company proxy or VPN. Sending again will not help; please check your network settings.",
  "workspace.turnFailedRefused":
    "The model declined this request and will likely decline it again. Please rephrase it, or change Herta's model in Settings.",
  "workspace.turnFailedStoodDown":
    "The model declined this request, and the conversation now runs on DeepSeek. Please send again.",
  "workspace.turnFailedUnsaved":
    "The conversation could not be saved on this computer, so this reply was not completed. Please check the free disk space and whether the app's data folder can be written to.",
  "workspace.turnFailedTooLarge":
    "The message exceeds what the model can process and was not sent. Rewind it, then send it in parts or as an attachment.",
  "workspace.sending": "Message is crossing the galaxy…",
  "workspace.gammaStorm": "Message caught in a gamma storm…",
  "workspace.gammaStormLong":
    "The storm has not passed — message still en route…",
  "workspace.jumpToLatest": "Back to bottom",
  "workspace.loadEarlier": "Load earlier entries",
  "workspace.loadLater": "Load later entries",
  "workspace.backToLatest": "Back to latest",
  // Find in the chat (ADR 0096). Next is down the list, the older one.
  "find.next": "Next match (older)",
  "find.previous": "Previous match (newer)",
  "find.close": "Close find",
  "find.none": "No matches",
  "find.failed": "Search failed",
  "find.matches": "Matching messages",
  "find.older":
    "These are the latest {n}. Use Next match to reach the older ones.",
  "workspace.topicRailAria": "Topic guide",
  "activity.verb.reading": "Reading",
  "activity.verb.writing": "Writing",
  "activity.verb.running": "Running",
  "activity.verb.inspecting": "Inspecting",
  "activity.verb.searching": "Searching",
  "activity.verb.stopping": "Stopping",
  "activity.verb.digesting": "Digesting",
  "activity.verb.searchingWeb": "Searching the web",
  "activity.verb.readingWeb": "Reading web page",
  "activity.verb.openingPage": "Opening page",
  "activity.verb.readingPage": "Reading page",
  "activity.verb.findingOnPage": "Finding on page",
  "activity.verb.readingConsole": "Reading console",
  "activity.verb.readingNetwork": "Reading network",
  "activity.verb.clicking": "Clicking",
  "activity.verb.typing": "Typing",
  "activity.verb.pressing": "Pressing",
  "activity.verb.scrolling": "Scrolling",
  "activity.verb.choosing": "Choosing",
  "activity.verb.resizingPage": "Resizing page",
  "activity.verb.takingScreenshot": "Taking screenshot",
  "activity.result.elements": "elements",
  "activity.result.consoleErrors": "console errors",
  "activity.result.messages": "messages",
  "activity.result.errors": "errors",
  "activity.result.requests": "requests",
  "activity.result.failedRequests": "failed",
  "activity.page.click": "Clicked {target}",
  "activity.page.clickPoint": "Clicked a point on the page",
  "activity.page.type": "Typed {text} into {target}",
  "activity.page.typeBare": "Typed {text}",
  "activity.page.submit": ", then pressed Enter",
  "activity.page.key": "Pressed {key}",
  "activity.page.scrollDown": "Scrolled down",
  "activity.page.scrollUp": "Scrolled up",
  "activity.page.select": "Chose {value} in {target}",
  "activity.page.toggle": "Toggled {target}",
  "activity.page.resize.phone": "Phone width",
  "activity.page.resize.tablet": "Tablet width",
  "activity.page.resize.desktop": "Panel width",
  "activity.page.dark": "dark",
  "activity.page.light": "light",
  "activity.page.landed": "landed on {hit}",
  "activity.page.region": "region",
  "activity.page.openShot": "Enlarge the screenshot of",
  "banzhuan.browserData": "Browser data",
  // The Coprocessor pane's row, so in Herta's hand (owner 2026-12-04).
  "banzhuan.browserDataDesc":
    "Sign-ins, cookies and cache in the browser tab. Clear them and you and the Brick both sign in to those sites again.",
  "banzhuan.browserData.clear": "Clear",
  "banzhuan.browserData.confirm": "Confirm clear",
  "banzhuan.browserData.done": "Cleared",
  "banzhuan.browserData.failed": "Clear failed",
  "activity.verb.startingServer": "Starting dev server",
  "activity.verb.stoppingServer": "Stopping dev server",
  "activity.verb.readingServerLog": "Reading server log",
  "activity.verb.listingServers": "Listing dev servers",
  "activity.server.label": "dev server",
  "activity.server.ready": "ready",
  "activity.server.already": "{route} is already running; not started again",
  "activity.server.outside":
    "{route} already answers, not started by Herta; nothing started",
  "activity.server.startedByYou": "started by you",
  "activity.server.stopped": "stopped",
  "activity.server.stoppedByYou": "stopped by you",
  "activity.server.notRunning": "was not running",
  "activity.server.state.starting": "starting",
  "activity.server.state.ready": "running",
  "activity.server.state.exited": "exited",
  "activity.server.state.stopped": "stopped",
  "activity.server.state.idle": "not started",
  "activity.server.reaped":
    "Dev servers left running at the last exit were stopped: {names}",
  "activity.result.webResults": "results",
  "activity.result.webNone": "no results",
  "activity.result.page": "page",
  "activity.web.openAria": "Open in browser",
  "activity.result.digest": "digest",
  "activity.result.chunks": "chunks",
  "activity.result.cached": "cached",
  "activity.verb.savingMemory": "Saving memory",
  "activity.result.tests": "tests",
  "activity.result.failed": "failed",
  "activity.result.exit": "exit",
  "activity.result.lines": "lines",
  "activity.result.matches": "matches",
  "activity.result.files": "files",
  "activity.result.truncated": "truncated",
  "activity.result.finding": "finding",
  "activity.step.patchPreview": "patch preview",
  "activity.bg.label": "background",
  "activity.bg.running": "running",
  "activity.bg.stopped": "stopped",
  "activity.bg.exited": "exited",
  "activity.bg.signal": "signal",
  "activity.attachment.label": "attachment",
  "activity.attachment.chars": "chars",
  "activity.attachment.unreadable.binary": "not a text file",
  "activity.attachment.unreadable.tooLarge": "too large, no body taken",
  "activity.attachment.unreadable.empty": "no text extracted",
  "activity.attachment.unreadable.readError": "could not be read",
  "activity.attachment.unreadable.denied": "credential-shaped — refused",
  "activity.attachment.unreadable.removed": "removed",
  "activity.attachment.unreadable.overLimit": "over 64 MB, not kept",
  "activity.attachment.unreadable.encrypted":
    "password-protected, no body taken",
  "activity.attachment.unreadable.unsupported": "unsupported document format",
  "activity.attachment.unreadable.kept":
    "this format cannot be read; the file is kept",
  "activity.attachment.unreadable.scanned":
    "no text extracted — probably a scan",
  "activity.attachment.unreadable.tooManyPages":
    "too many pages, not extracted",
  "activity.attachment.unreadable.tooMuch": "too much text, not extracted",
  "activity.attachment.unreadable.textTooLong": "text too long, no head taken",
  "activity.attachment.format.pdf": "PDF",
  "activity.attachment.format.docx": "Word document",
  "activity.attachment.format.xlsx": "Excel workbook",
  "activity.attachment.format.pptx": "PowerPoint presentation",
  "activity.attachment.encoding": "{e} encoding",
  "activity.attachment.lossy": "some text could not be read",
  // Images (ADR 0048). `{f}` is the format token (PNG/JPEG) — data, not
  // chrome, so it is substituted rather than translated.
  "activity.attachment.image": "image {f}",
  "activity.attachment.unreadable.imageTooLarge": "too large to read",
  "activity.attachment.unreadable.noCaption": "stored, not read",
  "activity.attachment.pages": "pages",
  "activity.attachment.sheets": "{n} sheets",
  "activity.attachment.extracted": "text extracted",
  "activity.attachment.outline": "outline · {n} entries",
  // The pending row of an attach in flight (2026-10-01).
  "activity.attachment.progress.waiting": "waiting",
  "activity.attachment.progress.reading": "reading",
  "activity.attachment.progress.page": "page {done} of {total}",
  "activity.attachment.progress.pictures":
    "transcribing pictures {done} of {total}",
  "activity.attachment.remove": "Remove this attachment",
  "activity.attachment.removeFailed": "Removing the attachment failed",
  "activity.attachment.removeInUse":
    "The attachment is open in another program. Close it, then remove it again",
  "activity.file.openAria": "View file",
  "activity.commit.openAria": "View commit",
  "activity.diff.openAria": "View changes",
  "viewer.close": "Close",
  "page.tab": "Browser",
  "page.back": "Back",
  "page.forward": "Forward",
  "page.reload": "Reload",
  "page.stop": "Stop loading",
  "page.address": "Address",
  "page.addressPlaceholder": "Enter an address",
  "page.openExternal": "Open in your browser",
  "page.pick": "Pick an element on the page",
  "page.pickStop": "Stop picking (Esc)",
  "page.servers.start": "Start",
  "page.servers.stop": "Stop",
  "page.servers.state.idle": "Not started",
  "page.servers.state.starting": "Starting",
  "page.servers.state.ready": "Running",
  "page.servers.state.exited": "Exited",
  "page.servers.state.stopped": "Stopped",
  "page.servers.log": "Log",
  "page.servers.confirm": "This command needs your approval to run:",
  "page.servers.confirmWhy": "This command needs your approval to run ({why}):",
  "page.servers.confirmRun": "Run",
  "page.servers.cancel": "Cancel",
  "page.servers.refused": "This command is not allowed to run: ",
  "page.servers.failed": "Failed to start: ",
  "page.servers.heldHere":
    "Port {port} is in use by this session's dev server {name}. Stop that server first, or use another port.",
  "page.servers.heldElsewhere":
    "Port {port} is in use by another session's dev server {name} (folder {folder}). Stop it in that session first, or use another port.",
  "page.servers.gone": "herta.launch.json no longer lists this server.",
  "page.servers.badFile": "herta.launch.json is invalid: ",
  "viewer.closeTab": "Close file",
  "viewer.copyPath": "Copy path",
  "viewer.copySha": "Copy commit id",
  "viewer.copied": "Copied",
  "viewer.copyFailed": "Copy failed",
  "viewer.openExternal": "Open in default app",
  "viewer.notFound": "File no longer exists or was moved",
  "viewer.cleared":
    "This file no longer exists. Full logs, tool results and saved pages are kept for 30 days, then cleared.",
  "viewer.binary": "Binary file — open with the default app",
  "viewer.outside": "This path is outside the workspace",
  "viewer.unreadable": "Could not read this file",
  "viewer.truncatedNote":
    "Long file — showing the head; open externally for the rest",
  "viewer.tooLarge": "Too large to view here — open with the default app",
  "viewer.renderFailed":
    "Could not render this file — open with the default app",
  "viewer.showSource": "View source",
  "viewer.piece.turnOn": "Turn on piece quoting",
  "viewer.piece.turnOff": "Turn off piece quoting",
  "viewer.piece.selected": "{n} selected",
  "viewer.piece.quote": "Quote",
  "viewer.piece.clear": "Clear selection",
  "viewer.piece.noText": "These pages have no text to quote — likely a scan.",
  "viewer.showRendered": "View rendered",
  "viewer.rendering": "Rendering…",
  "viewer.diagramFailed": "The diagram did not render — its source is below",
  "viewer.imageFit": "Fit to panel",
  "viewer.imageActual": "Actual size",
  "viewer.pdfPages": "{n} pages",
  "viewer.rowsCapped": "Showing the first {n} rows",
  "viewer.colsCapped": "Showing the first {n} columns",
  "viewer.emptySheet": "Empty sheet",
  "viewer.chart": "Chart",
  "viewer.object": "Embedded object",
  "viewer.slidesCapped": "Showing the first {n} slides",
  "viewer.prevSlide": "Previous slide",
  "viewer.nextSlide": "Next slide",
  "viewer.slideAria": "Slide {n}",
  "viewer.commit.notFound": "This commit could not be read",
  "viewer.timeout":
    "Timed out reading — the repository is large or git is busy; try again",
  "viewer.commit.files": "{n} files",
  "viewer.commit.merge": "merge commit",
  "viewer.commit.binary": "binary",
  "viewer.commit.truncated": "Long patch — showing the head",
  "viewer.commit.moreFiles": "{n} more files not listed",
  "viewer.diff.against": "Changes against HEAD",
  "viewer.diff.none": "No changes against HEAD",
  "viewer.diff.truncated": "Long diff — showing the head",
  "viewer.diff.notFound": "Could not read the changes for this path",
  "viewer.log.tab": "History",
  "viewer.log.more": "Load more",
  "viewer.log.end": "Beginning of history",
  "viewer.log.notFound": "Could not read the history",
  "viewer.log.branch": "Branch",
  "viewer.log.search": "Search commit messages",
  "viewer.log.noMatch": "No matching commits",
  "trace.card.title": "Operation trace",
  "trace.card.stepOne": "1 step",
  "trace.card.steps": "{n} steps",
  "trace.card.fileOne": "1 file",
  "trace.card.files": "{n} files",
  "trace.phase.explore": "Explore",
  "trace.phase.modify": "Edit",
  "trace.phase.verify": "Verify",
  "trace.sum.readOne": "Read {name}",
  "trace.sum.readMany": "Read {n} files, {name} first",
  "trace.sum.searchOne": "Searched once",
  "trace.sum.searchMany": "Searched {n} times",
  "trace.sum.inspect": "Checked the repository",
  "trace.sum.writeOne": "Edited {name}",
  "trace.sum.writeMany": "Edited {n} files, {name} first",
  "trace.sum.runOne": "Ran {cmd}",
  "trace.sum.runMany": "Ran {n} commands",
  "trace.sum.webSearchOne": "Searched the web once",
  "trace.sum.webSearchMany": "Searched the web {n} times",
  "trace.sum.webReadOne": "Read a page on {host}",
  "trace.sum.webReadMany": "Read pages on {n} sites, {host} first",
  "trace.sum.pageOne": "Looked at {route}",
  "trace.sum.pageMany": "Looked at {n} pages, {route} first",
  "trace.sum.pageStepOne": "One step on the page",
  "trace.sum.pageStepMany": "{n} steps on the page",
  "trace.sum.serverOne": "Started dev server {name}",
  "trace.sum.serverMany": "Started {n} dev servers, {name} first",
  "trace.sum.digestOne": "Digested a document",
  "trace.sum.digestMany": "Digested {n} documents",
  "trace.sum.memoryOne": "Saved a memory",
  "trace.sum.memoryMany": "Saved {n} memories",
  "trace.sum.stopOne": "Stopped a background command",
  "trace.sum.stopMany": "Stopped {n} background commands",
  "trace.sum.sep": " · ",
  "trace.sum.failed": "{n} failed",
  "trace.live.lineOne": "1 line",
  "trace.live.lines": "{n} lines",
  "trace.live.noOutput": "No output yet",
  "run.state.working": "Working",
  "run.state.verifying": "Verifying",
  "run.state.waiting": "Awaiting approval",
  "run.state.outage": "Model service not responding, retrying",
  "run.record": "Full record",
  "run.record.openAria": "Open this run's full record",
  "run.tab": "Coprocessor · Full record",
  "run.tab.gone":
    "This run is no longer in the loaded record. Load earlier messages in the chat, then open it from its row.",
  "run.tab.empty": "No rows yet",
  "run.stop": "Stop the run",
  "run.steer": "Steer",
  "composer.steer.tag": "Steer · Coprocessor",
  "composer.steer.placeholder": "Steer the coprocessor…",
  "composer.steer.off": "Send to Herta instead",
  "run.undoAll": "Undo this turn's changes",
  "run.speaker.trailblazer": "Trailblazer",
  "run.speaker.herta": "Herta",
  "repo.card.title": "Repository",
  "repo.card.clean": "Working tree clean",
  "repo.card.dirty": "{n} changes",
  "repo.card.detached": "Detached HEAD",
  "repo.card.unborn": "No commits yet",
  "repo.card.upstream": "Upstream {name}",
  "repo.card.upstreamGone": "Upstream {name} is gone",
  "repo.card.gone": "gone",
  "repo.card.ahead": "{n} ahead",
  "repo.card.behind": "{n} behind",
  "repo.card.conflicts": "{n} conflicts",
  "repo.card.more": "{n} more",
  "repo.card.scope": "Workspace at {prefix}",
  "repo.card.recent": "Recent commits",
  "repo.card.all": "All",
  "repo.card.unpushed": "Not pushed",
  "repo.card.inProgress.merge": "Merge in progress",
  "repo.card.inProgress.rebase": "Rebase in progress",
  "repo.card.inProgress.cherryPick": "Cherry-pick in progress",
  "repo.card.inProgress.revert": "Revert in progress",
  "repo.card.inProgress.bisect": "Bisect in progress",
  "repo.card.status.modified": "Modified",
  "repo.card.status.added": "Added",
  "repo.card.status.deleted": "Deleted",
  "repo.card.status.renamed": "Renamed",
  "repo.card.status.untracked": "Untracked",
  "repo.card.status.conflict": "Conflict",
  "repo.card.status.other": "Changed",
  "activity.result.detail": "result detail",
  "evidence.output": "output",
  "evidence.excerpt": "excerpt",
  "evidence.attachment": "attachment",
  "evidence.attachment.clipped": "(head only — the file continues)",
  "evidence.outline": "outline · {n} entries",
  "evidence.sheets": "{n} sheets",
  "evidence.outline.shown": "(first {n})",
  "evidence.matches": "matches",
  "evidence.webResults": "web results",
  "evidence.webPage": "web page",
  "evidence.page.tree": "page elements",
  "evidence.page.find": "matching elements",
  "evidence.page.text": "page text",
  "evidence.page.console": "console errors",
  "evidence.page.network": "failed requests",
  "evidence.page.omitted": "({n} more not listed)",
  "evidence.matches.omitted": "({n} more not listed)",
  "evidence.digest":
    "digest of {source} (model-generated, {n} chunks — per-chunk entries in {path})",
  "evidence.findings": "findings",
  "evidence.hint": "hint",
  "evidence.files": "changed files",
  "evidence.risks": "risks",
  "evidence.todos": "to do",
  "evidence.evidence": "findings",
  "evidence.earlier": "({n} earlier not listed)",
  "evidence.error": "error",
  // The crash marker's open steps (ADR 0071 §1.2), each with the outcome the
  // harness decided for it when the session next opened.
  "evidence.cutoff": "when the app exited",
  "evidence.cutoff.notStarted": "not started",
  "evidence.cutoff.readInterrupted": "read cut off",
  "evidence.cutoff.writeApplied": "written",
  "evidence.cutoff.writeNotApplied": "not written",
  "evidence.cutoff.writeChangedSince": "changed since",
  "evidence.cutoff.stateNotApplied": "not applied",
  "evidence.cutoff.outcomeUnknown": "outcome unknown",
  "activity.detail.show": "show detail",
  "activity.detail.hide": "hide detail",
  "workspace.codeChip": "code",
  "workspace.diffExpand": "Expand diff · {n} lines (+{add} −{del})",
  "workspace.diffCollapse": "Collapse",
  "device.aria": "Agent device",
  // The drag affordance's own label. Terse (owner 2026-08-27) — its context
  // comes from the enclosing card, labelled "Coprocessor: {state}", and from
  // the device image's own alt text above.
  "device.dragHint": "Drag upward",
  "device.ariaLabel": "Coprocessor: {state}",
  "record.chip.coprocessor": "Coprocessor",
  "record.chip.system": "System",
  "record.marker.completed": "Done",
  "record.marker.blocked": "Blocked",
  "record.marker.failed": "Failed",
  "record.marker.interrupted": "Stopped",
  "record.marker.partial": "Partial",
  "record.marker.file": "{n} file",
  "record.marker.files": "{n} files",
  "record.marker.tests": "tests {passed}/{total}",
  "record.marker.testsFailed": "tests {passed} passed, {failed} failed",
  "record.marker.testsPassedAfterRun":
    "tests passed ({failed} failed run before)",
  "record.marker.testsPassedAfterRuns":
    "tests passed ({failed} failed runs before)",
  "record.marker.testsFailedLast": "tests failed",
  "record.marker.testsFailedOf": "tests failed ({failed} of {total} runs)",
  "record.marker.risk": "{n} risk",
  "record.marker.risks": "{n} risks",
  "record.marker.aborted": "run aborted",
  "record.marker.crashed": "the app exited unexpectedly",
  "record.marker.stepLimit": "step limit reached",
  "record.marker.unreachable": "model service unavailable",
  "record.marker.workspaceMissing": "workspace missing or cannot be opened",
  "record.marker.commandsUntracked": "file changes by commands not tracked",
  "record.marker.commit": "committed {sha}",
  "record.marker.pushed": "pushed {ref}",
  "record.marker.noop": "No output",
  "card.workspace": "Workspace",
  "card.workspaceDefault": "Workspace · default",
  "card.setWorkspace": "Set workspace…",
  "card.resetDefault": "Reset to default",
  "card.workspaceSetError": "could not set workspace",
  "card.openFolder": "Open the workspace folder",
  "card.openFolderError": "could not open the workspace folder",
  "card.copyPath": "Copy path",
  "card.pathCopied": "Copied",
  "card.copyFailed": "Copy failed",
  "card.autoReview": "Auto-review",
  "card.autoReviewOn": "On",
  "card.autoReviewOff": "Off",
  "card.autoReviewEnable": "Turn on auto-review",
  "card.autoReviewDisable": "Turn off auto-review",
  "card.memory": "Workspace memory",
  "card.memoryCount": "{n}",
  "memory.ofSession":
    "What Brick has saved in this session's workspace. Only this session uses it, and it is deleted with the session.",
  "memory.ofProject":
    "What Brick has saved in this workspace. Every session that works here shares it, and it stays when a session is deleted.",
  "memory.older":
    "Saved earlier than what fits into one task: Brick is no longer given these.",
  "memory.empty":
    "Brick has saved nothing in this workspace yet. It saves what the code alone cannot tell, such as the test command or the code style you asked for.",
  "memory.unreadable":
    "The workspace memory could not be read. Check that the workspace folder can be opened.",
  "memory.why": "Why: {why}",
  "memory.savedAt": "Saved {when}",
  "memory.thisSession": "This session",
  "memory.remove": "Delete",
  "memory.removeConfirm": "Confirm delete",
  "memory.removeFailed": "This could not be deleted. Try again in a moment.",
  "card.deviceInfoAria": "device card info",
  // The device and repository cards can be hidden from their ⋯ menus;
  // the top bar's icon brings one back (owner 2026-12-04).
  "card.hide": "Hide card",
  "card.repoMenuAria": "Repository card menu",
  "card.deviceInfo":
    "The device card represents Brick (the differential coprocessor) — " +
    "Herta's coding execution backend. The ring color and breathing " +
    "rate reflect the backend's current state (idle, reading, writing, " +
    "running, waiting for approval, etc.).",
  "time.justNow": "just now",
  "time.minAgo": "{n} min ago",
  "app.cantStart": "Herta could not start",
  "app.cantStartBody":
    "Restart the app. If this keeps happening, check the logs. (Your DeepSeek key is set in Settings → API keys; a missing key does not block startup.)",
  "app.bridgeUnavailable":
    "The desktop bridge ({bridge}) is unavailable — the preload script failed to load.",
  "app.bridgeUnavailableBody":
    "Restart the app. If this persists, the preload build output or its path in the main process is misconfigured.",
  "app.crashTitle": "Interface error",
  "app.crashBody":
    "Your session record is safe — reload the interface to continue.",
  "app.crashReload": "Reload",
  "conversation.rowError": "This entry failed to render and was skipped.",
  // Keyboard (ADR 0082).
  "shortcut.title": "Keyboard shortcuts",
  "shortcut.hint": "Open anytime",
  "shortcut.group.sessions": "Sessions",
  "shortcut.group.window": "Window",
  "shortcut.group.composer": "Composer",
  "shortcut.group.approval": "Approval",
  "shortcut.newSession": "New session",
  "shortcut.searchSessions": "Search sessions",
  "shortcut.findInChat": "Find in this session",
  "shortcut.prevSession": "Previous session",
  "shortcut.nextSession": "Next session",
  "shortcut.moveInList": "Move in the session list",
  "shortcut.renameSession": "Rename the session",
  "shortcut.toggleSidebar": "Show or hide the sidebar",
  "shortcut.openSettings": "Settings",
  "shortcut.closeTab": "Close the viewer tab",
  "shortcut.showShortcuts": "Keyboard shortcuts",
  "shortcut.openBrowser": "Browser",
  "shortcut.openFlow": "Flow",
  "shortcut.toggleRoom": "Off-screen",
  "flow.title": "Flow",
  "flow.masthead": "Interastral Peace Broadcast",
  "flow.issueNumber": "No. {n}",
  "flow.relay": "Relayed by Herta Space Station",
  "flow.days": "Days",
  "flow.today": "Today",
  "flow.yesterday": "Yesterday",
  "flow.weekday0": "Sun",
  "flow.weekday1": "Mon",
  "flow.weekday2": "Tue",
  "flow.weekday3": "Wed",
  "flow.weekday4": "Thu",
  "flow.weekday5": "Fri",
  "flow.weekday6": "Sat",
  "flow.posts": "{n} posts",
  "flow.nothingNew": "This issue has no new posts on your topics.",
  "flow.end": "End of this issue. The next issue arrives tomorrow.",
  "flow.her": "Herta",
  "flow.back": "Back",
  "flow.points": "Key points",
  "flow.ask": "Ask Herta",
  "flow.openSource": "View the source",
  "flow.off.title": "Flow is off",
  "flow.off.body":
    "One issue a day: up to five posts on the topics you pick, each with a note from Herta. It updates only while the app runs and keeps seven days; each issue uses additional DeepSeek credit.",
  "flow.off.turnOn": "Turn on Flow",
  "flow.gathering.title": "Preparing this issue",
  "flow.stage.queries": "Writing search queries…",
  "flow.stage.queriesN": "Writing search queries…",
  "flow.stage.search": "Searching…",
  "flow.stage.searchN": "Searching {i}/{n}",
  "flow.stage.cards": "Selecting posts…",
  "flow.stage.cardsN": "Selecting posts…",
  "flow.stage.detail": "Reading the sources…",
  "flow.stage.detailN": "Reading the sources {i}/{n}",
  "flow.stage.word": "Herta is writing her notes…",
  "flow.stage.wordN": "Herta is writing her notes {i}/{n}",
  "flow.failed.title": "This issue could not be prepared",
  "flow.failed.no_key":
    "No DeepSeek key is set. Once one is added in Settings, Flow updates on its own.",
  "flow.failed.balance":
    "The DeepSeek account has insufficient credit. Top up and retry, or wait for tomorrow's update.",
  "flow.failed.auth":
    "DeepSeek did not accept the key. Replace it in Settings and retry.",
  "flow.failed.network":
    "The network is unavailable. Retry once the connection is restored.",
  "flow.failed.no_interests":
    "There are no topics to search for. Choose some in Settings → Flow.",
  "flow.failed.other": "An error occurred. Please try again later.",
  "flow.retry": "Retry",
  "nav.flow": "Flow",
  "flow.settings.intro":
    "Flow is a daily issue of the Interastral Peace Broadcast: up to five posts on the topics you pick. It updates only while the app runs and keeps seven days.",
  "flow.settings.enable": "Turn on Flow",
  "flow.settings.enableDesc":
    "Each issue uses additional DeepSeek credit for searches, page reads and model calls.",
  "flow.settings.topics": "Topics",
  "flow.settings.topicsDesc":
    "Choose up to {n}. What Herta knows of you is also taken into account.",
  "flow.settings.topicsNone":
    "With no topics chosen, Flow searches by what Herta knows of you alone.",
  "flow.settings.refresh": "Refresh now",
  "flow.settings.refreshDesc": "Prepare another issue now. {n} left today.",
  "flow.settings.refresh.started":
    "Started. Progress is shown in the Flow panel.",
  "flow.settings.refresh.running": "An issue is already being prepared.",
  "flow.settings.refresh.limit": "Today's three refreshes have been used.",
  "flow.settings.refresh.no_key": "No DeepSeek key is set.",
  "flow.settings.refresh.off": "Turn on Flow first.",
  "flow.settings.refresh.unsaved":
    "Flow's records could not be written, so nothing was started. Check the free disk space.",
  "nav.room": "Off-screen",
  "room.name": "Off-screen",
  "room.howToLeave": "Click the monitor or press Esc to return to the app.",
  "room.opening": "Opening",
  "room.failed.open": "Off-screen could not open. Please try again.",
  "room.failed.openSee":
    "Off-screen could not open. Please see Settings → Off-screen for the reason.",
  "room.failed.stopped":
    "Off-screen stopped working and was closed. Please try again.",
  "room.failed.stoppedSee":
    "Off-screen stopped working and was closed. Please see Settings → Off-screen for the reason.",
  "room.settings.intro":
    "Off-screen is Herta's room. The app's picture moves into the monitor on her desk; click the monitor, press Esc or press the shortcut again to return.",
  "room.settings.enable": "Turn on Off-screen",
  "room.settings.enableDesc":
    "Shows the Off-screen button in the top bar and turns on its shortcut.",
  "room.settings.form": "Form",
  "room.settings.formDesc":
    "This PC draws the highest form it can, up to the one chosen.",
  "room.settings.standby": "Enter when idle",
  "room.settings.standbyDesc":
    "Off-screen opens by itself once the computer has been left alone for the wait below. Press any key or click the monitor to return. It does not open on battery power, while a reply is still being written, or while a request waits for approval.",
  "room.settings.standbyAfter": "Wait",
  "room.settings.standbyAfterDesc":
    "Counted from the last keyboard or pointer input.",
  "room.settings.minutes": "{n} minutes",
  "room.form.live": "Touchable scene",
  "room.form.rest": "Rest view",
  "room.form.flat": "Picture only",
  "room.settings.draws": "This PC draws: {form}.",
  "room.settings.drawsNone": "Off-screen is not offered on this PC.",
  "room.settings.off": "Off-screen is turned off.",
  "room.settings.checking": "Checking which form this PC can draw.",
  "room.settings.passed": "Not {form}: {why}",
  "room.why.platform": "This system is not offered this form yet.",
  "room.why.choice": "A lower form is chosen above.",
  "room.why.failed":
    "This form failed in this run. Please restart the app to try it again.",
  "room.why.data":
    "The room's data is missing or incomplete. Please reinstall the app.",
  "room.why.no_adapter": "No WebGPU graphics adapter was found.",
  "room.why.software_adapter": "The graphics adapter is a software renderer.",
  "room.why.features": "The graphics adapter lacks a feature it needs.",
  "room.why.limits": "The graphics adapter's limits are below what it needs.",
  "room.why.memory": "This PC has less than 16 GB of memory.",
  "room.why.free_memory":
    "Too little memory is free at the moment. Please close other programs and try again.",
  "room.why.other": "The reason could not be determined.",
  "shortcut.focusComposer": "Focus the composer",
  "shortcut.send": "Send",
  "shortcut.newline": "New line",
  "shortcut.attachFiles": "Attach files",
  "shortcut.recallLast": "Recall the last message",
  "shortcut.chipMenu": "Open a file chip's menu",
  "shortcut.stopRun": "Stop the run",
  "shortcut.approve": "Allow",
  "shortcut.approveMore": "The other allow buttons, left to right",
  "shortcut.deny": "Deny",
} satisfies Record<MessageKey, string>;

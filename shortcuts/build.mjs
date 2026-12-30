import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
const jsDir = path.join(__dirname, 'js');
const cherriSrcPath = path.join(__dirname, 'memoire-sync.cherri');
const generatedCherriPath = path.join(distDir, 'memoire-sync.generated.cherri');

const UUID_V4_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/i;
const PRIVACY_UUID_REQUIRED_ACTIONS = new Set([
	'is.workflow.actions.filter.notes',
	'is.workflow.actions.documentpicker.open',
	'is.workflow.actions.documentpicker.save',
	'is.workflow.actions.downloadurl',
	'is.workflow.actions.getwebpagecontents',
	'is.workflow.actions.notification'
]);

function deterministicUuid(seed) {
	const hex = crypto.createHash('md5').update(seed).digest('hex').toUpperCase();
	const variant = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16).toUpperCase();
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function assignDeterministicUUIDs(actions) {
	const identOrdinal = new Map();
	const uuidRemap = new Map();
	const groupRemap = new Map();
	let groupOrd = 0;

	for (const act of actions) {
		const ident = act.WFWorkflowActionIdentifier;
		const params = (act.WFWorkflowActionParameters ||= {});
		const ord = identOrdinal.get(ident) || 0;
		identOrdinal.set(ident, ord + 1);

		if (typeof params.GroupingIdentifier === 'string' && params.GroupingIdentifier) {
			let detGroup = groupRemap.get(params.GroupingIdentifier);
			if (!detGroup) {
				detGroup = deterministicUuid(`memoire-sync:group:${groupOrd++}`);
				groupRemap.set(params.GroupingIdentifier, detGroup);
			}
			params.GroupingIdentifier = detGroup;
		}

		const hasUuid = typeof params.UUID === 'string' && params.UUID.length > 0;
		if (hasUuid || PRIVACY_UUID_REQUIRED_ACTIONS.has(ident)) {
			const detUuid = deterministicUuid(`memoire-sync:action:${ident}:${ord}`);
			if (hasUuid) {
				if (uuidRemap.has(params.UUID)) {
					throw new Error(`Duplicate raw action UUID ${params.UUID} on ${ident}.`);
				}
				uuidRemap.set(params.UUID, detUuid);
			}
			params.UUID = detUuid;
		}
	}

	const rewriteOutputUUIDs = (node, actionIndex) => {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) {
			for (const item of node) rewriteOutputUUIDs(item, actionIndex);
			return;
		}
		if (typeof node.OutputUUID === 'string') {
			const mapped = uuidRemap.get(node.OutputUUID);
			if (!mapped) {
				throw new Error(`Action ${actionIndex} references unmapped OutputUUID ${node.OutputUUID}.`);
			}
			node.OutputUUID = mapped;
		}
		for (const val of Object.values(node)) {
			rewriteOutputUUIDs(val, actionIndex);
		}
	};

	for (let i = 0; i < actions.length; i++) {
		rewriteOutputUUIDs(actions[i].WFWorkflowActionParameters, i);
	}
}

const cherriBin = process.env.CHERRI_BIN || path.join(os.homedir(), '.local', 'bin', 'cherri');
const plutilBin = '/usr/bin/plutil';
const shortcutsBin = '/usr/bin/shortcuts';
const signMode = process.env.MEMOIRE_SIGN_MODE || 'people-who-know-me';
const ALLOWED_SIGN_MODES = new Set(['people-who-know-me', 'anyone']);
const skipLocalConfig = process.env.MEMOIRE_SKIP_LOCAL_CONFIG === '1';
const verifyOnly = process.argv.includes('--verify-only') || process.env.MEMOIRE_VERIFY_ONLY === '1';
const hasPlutil = fs.existsSync(plutilBin);

const shortcutsDbPath = path.join(os.homedir(), 'Library', 'Shortcuts', 'Shortcuts.sqlite');
const DEFAULT_LOCAL_ROOT_FOLDER = 'Memoire';

const DEFAULT_APP_INTENT_DESCRIPTOR = {
	TeamIdentifier: '0000000000',
	BundleIdentifier: 'com.apple.mobilenotes',
	Name: '备忘录',
	AppIntentIdentifier: 'NoteEntity',
	ActionRequiresAppInstallation: true
};

const NOTE_PROP_SPECS = {
	rootMarkdownBody: { kind: 'text', propertyName: 'Markdown Body', propertyIdentifier: 'markdownStringContent', allowedVars: ['noteObj'] },
	allTitle: { kind: 'text', propertyName: 'Name', propertyIdentifier: 'title', allowedVars: ['Repeat Item'] },
	allFolder: { kind: 'text', propertyName: 'Folder', propertyIdentifier: 'folder', allowedVars: ['Repeat Item'] },
	allCreationDate: { kind: 'date', propertyName: 'Creation Date', propertyIdentifier: 'creationDate', allowedVars: ['Repeat Item'] },
	allModificationDate: { kind: 'date', propertyName: 'Last Modified Date', propertyIdentifier: 'modificationDate', allowedVars: ['Repeat Item'] },
	allPinned: {
		kind: 'text',
		propertyName: 'Pinned',
		propertyIdentifier: 'isPinned',
		coerceClass: 'WFNumberContentItem',
		allowedVars: ['Repeat Item']
	},
	allTags: { kind: 'text', propertyName: 'Tags', propertyIdentifier: 'tags', allowedVars: ['Repeat Item'] },
	noteMarkdownBody: { kind: 'text', propertyName: 'Markdown Body', propertyIdentifier: 'markdownStringContent', allowedVars: ['noteObj'] }
};

const CFG_PATCH_KEYS = ['token', 'owner', 'repo', 'branch', 'proxy', 'bot_name', 'bot_email', 'root_folder'];
const ENV_CFG_MAP = {
	token: 'MEMOIRE_GITHUB_TOKEN',
	owner: 'MEMOIRE_GITHUB_OWNER',
	repo: 'MEMOIRE_GITHUB_REPO',
	branch: 'MEMOIRE_GITHUB_BRANCH',
	proxy: 'MEMOIRE_API_PROXY',
	bot_name: 'MEMOIRE_BOT_NAME',
	bot_email: 'MEMOIRE_BOT_EMAIL',
	root_folder: 'MEMOIRE_ROOT_FOLDER'
};

const DISALLOWED_V27_ACTIONS = new Set([
	'is.workflow.actions.additemtolist',
	'is.workflow.actions.prependitemtolist',
	'is.workflow.actions.insertitemtolist',
	'is.workflow.actions.findvpns',
	'is.workflow.actions.getcurrentvpn'
]);

function makePropAggrandizement(propertyName, propertyIdentifier) {
	return {
		Type: 'WFPropertyVariableAggrandizement',
		PropertyName: propertyName,
		PropertyUserInfo: {
			WFLinkEntityContentPropertyUserInfoPropertyIdentifier: propertyIdentifier
		}
	};
}

function makeCoercionAggrandizement(coercionItemClass) {
	return {
		Type: 'WFCoercionVariableAggrandizement',
		CoercionItemClass: coercionItemClass
	};
}

function readLocalInputs() {
	if (skipLocalConfig) {
		return { minClientVersion: null, configSource: null, config: {} };
	}

	const pyScript = `
import json, os, plistlib, sqlite3, sys

shortcuts_db = sys.argv[1]

def extract_literal_text(val):
    if isinstance(val, str):
        return val
    if isinstance(val, dict):
        v = val.get("Value")
        if isinstance(v, dict) and not v.get("attachmentsByRange") and isinstance(v.get("string"), str):
            return v.get("string")
    return None

def input_matches_uuid(params, expected_uuid):
    if not expected_uuid:
        return False
    wf_input = params.get("WFInput")
    if not isinstance(wf_input, dict):
        return False
    val = wf_input.get("Value")
    return isinstance(val, dict) and val.get("OutputUUID") == expected_uuid

def read_modern_shortcut_cfg(cur, name, include_blog_vars):
    cur.execute("SELECT Z_PK, ZMINIMUMCLIENTVERSION FROM ZSHORTCUT WHERE ZNAME = ?", (name,))
    row = cur.fetchone()
    if not row:
        return None, None
    pk, min_ver = row
    cur.execute("SELECT ZDATA FROM ZSHORTCUTACTIONS WHERE ZSHORTCUT = ?", (pk,))
    arow = cur.fetchone()
    if not arow or not arow[0]:
        return {}, min_ver
    actions = plistlib.loads(arow[0])
    var_map = {
        "github_token": "token",
        "github_owner": "owner",
        "api_proxy": "proxy",
        "bot_name": "bot_name",
        "bot_email": "bot_email",
    }
    if include_blog_vars:
        var_map["github_repo"] = "repo"
        var_map["github_branch"] = "branch"
        var_map["root_folder"] = "root_folder"
    cfg = {}
    last_text = None
    last_text_uuid = None
    for act in actions:
        ident = act.get("WFWorkflowActionIdentifier")
        params = act.get("WFWorkflowActionParameters", {})
        if ident == "is.workflow.actions.gettext":
            last_text = extract_literal_text(params.get("WFTextActionText"))
            last_text_uuid = params.get("UUID")
        elif ident == "is.workflow.actions.setvariable":
            vname = params.get("WFVariableName")
            if vname in var_map and isinstance(last_text, str) and input_matches_uuid(params, last_text_uuid):
                stripped = last_text.strip()
                if stripped:
                    cfg[var_map[vname]] = stripped
            last_text = None
            last_text_uuid = None
        else:
            last_text = None
            last_text_uuid = None
    return cfg, min_ver

config = {}
config_source = None
min_client_version = None

if os.path.exists(shortcuts_db):
    con = sqlite3.connect(f"file:{shortcuts_db}?mode=ro", uri=True)
    cur = con.cursor()
    for candidate_name in ("Memoire-Sync", "Moire-Blog-Sync"):
        cfg_candidate, ver_candidate = read_modern_shortcut_cfg(cur, candidate_name, True)
        if cfg_candidate is not None:
            config = cfg_candidate
            config_source = candidate_name
            min_client_version = ver_candidate
            break
    con.close()

print(json.dumps({
    "minClientVersion": min_client_version,
    "configSource": config_source,
    "config": config
}, ensure_ascii=False))
`;

	let rawOut;
	try {
		rawOut = execFileSync('python3', ['-c', pyScript, shortcutsDbPath], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe']
		});
	} catch (err) {
		throw new Error(`Failed to read local Shortcuts database (exit=${err?.status ?? 'unknown'}). No secret values were printed.`);
	}
	try {
		return JSON.parse(rawOut);
	} catch {
		throw new Error('Failed to parse local configuration payload.');
	}
}

function mergeEnvConfig(baseConfig) {
	const merged = { ...(baseConfig || {}) };
	const envKeys = [];
	for (const [key, envName] of Object.entries(ENV_CFG_MAP)) {
		const raw = process.env[envName];
		if (typeof raw === 'string' && raw.trim().length > 0) {
			merged[key] = raw.trim();
			envKeys.push(key);
		}
	}
	return { config: merged, envKeys };
}

function getTokenVarName(wfInput) {
	if (!wfInput || typeof wfInput !== 'object') return null;
	if (wfInput.WFSerializationType === 'WFTextTokenAttachment') {
		return wfInput.Value?.VariableName || null;
	}
	if (
		wfInput.WFSerializationType === 'WFTextTokenString' &&
		wfInput.Value?.string === '\uFFFC'
	) {
		return wfInput.Value?.attachmentsByRange?.['{0, 1}']?.VariableName || null;
	}
	return null;
}

const CACHE_FILE_NAME = 'memoire-sync-cache.txt';
const BLOB_CACHE_FILE_NAME = 'memoire-sync-blobs.json';
const ALLOWED_BLOB_CACHE_VARS = new Set(['blobCacheOut', 'emptyBlobCache']);

function convertPlistToJson(plistPath, jsonPath) {
	if (hasPlutil) {
		execFileSync(plutilBin, ['-convert', 'json', '-o', jsonPath, plistPath], {
			stdio: 'inherit'
		});
		return;
	}
	execFileSync(
		'python3',
		[
			'-c',
			'import json, plistlib, sys\nwith open(sys.argv[1], "rb") as f:\n    data = plistlib.load(f)\nwith open(sys.argv[2], "w", encoding="utf-8") as f:\n    json.dump(data, f, ensure_ascii=False)',
			plistPath,
			jsonPath
		],
		{ stdio: 'inherit' }
	);
}

function convertJsonToBinaryPlist(jsonPath, plistPath) {
	if (hasPlutil) {
		execFileSync(plutilBin, ['-convert', 'binary1', '-o', plistPath, jsonPath], {
			stdio: 'inherit'
		});
		return;
	}
	execFileSync(
		'python3',
		[
			'-c',
			'import json, plistlib, sys\nwith open(sys.argv[1], "r", encoding="utf-8") as f:\n    data = json.load(f)\nwith open(sys.argv[2], "wb") as f:\n    plistlib.dump(data, f, fmt=plistlib.FMT_BINARY)',
			jsonPath,
			plistPath
		],
		{ stdio: 'inherit' }
	);
}

function lintBinaryPlist(plistPath) {
	if (hasPlutil) {
		execFileSync(plutilBin, ['-lint', plistPath], { stdio: 'inherit' });
		return;
	}
	execFileSync(
		'python3',
		[
			'-c',
			'import plistlib, sys\nwith open(sys.argv[1], "rb") as f:\n    data = plistlib.load(f)\nassert isinstance(data, dict), "root must be dict"\nassert isinstance(data.get("WFWorkflowActions"), list), "missing WFWorkflowActions"',
			plistPath
		],
		{ stdio: 'inherit' }
	);
}

function unwrapAttachmentToken(param, label) {
	if (!param || typeof param !== 'object') {
		throw new Error(`Expected WFTextTokenAttachment or single-placeholder WFTextTokenString for ${label}.`);
	}
	if (param.WFSerializationType === 'WFTextTokenAttachment') {
		return param;
	}
	if (
		param.WFSerializationType === 'WFTextTokenString' &&
		param.Value?.string === '\uFFFC' &&
		param.Value?.attachmentsByRange?.['{0, 1}']
	) {
		return {
			Value: param.Value.attachmentsByRange['{0, 1}'],
			WFSerializationType: 'WFTextTokenAttachment'
		};
	}
	throw new Error(`Unexpected serialization for ${label}: ${param.WFSerializationType}`);
}

function validateActions(actions) {
	const groupStack = [];
	const seenUUIDs = new Set();
	let filterNotesCount = 0;
	let cacheOpenCount = 0;
	let cacheSaveCount = 0;
	let blobCacheOpenCount = 0;
	let blobCacheSaveCount = 0;
	let dataImageStripCount = 0;
	let webContentsCount = 0;

	const checkTokenRefs = (node, actionIndex) => {
		if (!node || typeof node !== 'object') return;
		if (Array.isArray(node)) {
			for (const item of node) checkTokenRefs(item, actionIndex);
			return;
		}
		if (node.OutputUUID && typeof node.OutputUUID === 'string') {
			if (!seenUUIDs.has(node.OutputUUID)) {
				throw new Error(
					`Action ${actionIndex} references OutputUUID ${node.OutputUUID} before it is defined.`
				);
			}
		}
		for (const val of Object.values(node)) {
			checkTokenRefs(val, actionIndex);
		}
	};

	for (let i = 0; i < actions.length; i++) {
		const action = actions[i];
		const ident = action.WFWorkflowActionIdentifier;
		const params = action.WFWorkflowActionParameters || {};

		if (DISALLOWED_V27_ACTIONS.has(ident)) {
			throw new Error(`Disallowed v27-only action found at index ${i}: ${ident}`);
		}

		if (ident === 'is.workflow.actions.filter.notes') {
			filterNotesCount++;
			if (Object.hasOwn(params, 'WFContentItemFilter')) {
				throw new Error(`filter.notes at index ${i} must not contain WFContentItemFilter (folder UUID/static predicate binding is forbidden).`);
			}
		}

		if (ident === 'is.workflow.actions.documentpicker.open') {
			const openPath = params.WFGetFilePath;
			const isValidOpen =
				params.WFShowFilePicker === false &&
				params.WFFileErrorIfNotFound === false &&
				!Object.hasOwn(params, 'WFFile') &&
				!Object.hasOwn(params, 'WFFolder');
			if (openPath === CACHE_FILE_NAME && isValidOpen) {
				cacheOpenCount++;
			} else if (openPath === BLOB_CACHE_FILE_NAME && isValidOpen) {
				blobCacheOpenCount++;
			} else {
				throw new Error(`documentpicker.open at index ${i} has invalid cache params: ${JSON.stringify(params)}`);
			}
		}

		if (ident === 'is.workflow.actions.documentpicker.save') {
			const savePath = params.WFFileDestinationPath;
			const varName = params.WFInput?.Value?.VariableName;
			const isBaseValid =
				params.WFAskWhereToSave === false &&
				params.WFSaveFileOverwrite === true &&
				params.WFInput?.WFSerializationType === 'WFTextTokenAttachment' &&
				!Object.hasOwn(params, 'WFFile') &&
				!Object.hasOwn(params, 'WFFolder');
			if (savePath === CACHE_FILE_NAME && isBaseValid && varName === 'expectedCache') {
				cacheSaveCount++;
			} else if (savePath === BLOB_CACHE_FILE_NAME && isBaseValid && ALLOWED_BLOB_CACHE_VARS.has(varName)) {
				blobCacheSaveCount++;
			} else {
				throw new Error(`documentpicker.save at index ${i} has invalid cache params: ${JSON.stringify(params)}`);
			}
		}

		if (ident === 'is.workflow.actions.text.replace') {
			const find = params.WFReplaceTextFind;
			if (typeof find === 'string' && find.startsWith('data:image/')) {
				if (params.WFReplaceTextRegularExpression !== true || params.WFReplaceTextCaseSensitive !== false) {
					throw new Error(`data:image/ strip replaceText at index ${i} must use case-insensitive regex.`);
				}
				if (params.WFReplaceTextReplace !== 'data:image/gif;base64,R0lGODlhAQABAAAAACw=') {
					throw new Error(`data:image/ strip replaceText at index ${i} must replace with 1x1 GIF placeholder.`);
				}
				dataImageStripCount++;
			}
		}

		if (ident === 'is.workflow.actions.gettext' && params.WFTextActionText?.Value?.string?.includes('\u241e')) {
			const val = params.WFTextActionText.Value;
			for (const rangeKey of Object.keys(val.attachmentsByRange || {})) {
				const match = rangeKey.match(/^\{(\d+),\s*(\d+)\}$/);
				if (!match) {
					throw new Error(`Invalid attachmentsByRange key ${rangeKey} at action ${i}.`);
				}
				const offset = Number(match[1]);
				const len = Number(match[2]);
				if (val.string.slice(offset, offset + len) !== '\uFFFC') {
					throw new Error(`Misaligned attachmentsByRange ${rangeKey} in metaLine action ${i}.`);
				}
			}
		}

		if (ident === 'is.workflow.actions.getwebpagecontents') {
			webContentsCount++;
		}

		if (ident === 'is.workflow.actions.hash' && params.WFHashType !== 'MD5') {
			throw new Error(
				`Hash action at index ${i} must use WFHashType "MD5", got ${JSON.stringify(params.WFHashType)}.`
			);
		}

		if (
			(ident === 'is.workflow.actions.gethtmlfromrichtext' ||
				ident === 'is.workflow.actions.detect.images') &&
			params.WFInput?.WFSerializationType !== 'WFTextTokenAttachment'
		) {
			throw new Error(
				`Action ${ident} at index ${i} must pass WFInput as WFTextTokenAttachment, got ${JSON.stringify(params.WFInput?.WFSerializationType)}.`
			);
		}

		if (ident === 'is.workflow.actions.image.convert' && params.WFImageFormat === 'JPEG') {
			throw new Error(`Redundant WFImageFormat "JPEG" remained on image.convert at index ${i}.`);
		}

		if (ident === 'is.workflow.actions.format.filesize') {
			const sizeRef = getTokenVarName(params.WFFileSize);
			if (sizeRef && /^Repeat Item(?: \d+)?$/.test(sizeRef)) {
				throw new Error(`format.filesize at index ${i} must not reference ${sizeRef} directly.`);
			}
		}

		checkTokenRefs(params, i);

		if (params.GroupingIdentifier && typeof params.WFControlFlowMode === 'number') {
			if (params.WFControlFlowMode === 0) {
				groupStack.push({ id: params.GroupingIdentifier, ident, index: i });
			} else if (params.WFControlFlowMode === 1) {
				const top = groupStack[groupStack.length - 1];
				if (!top || top.id !== params.GroupingIdentifier) {
					throw new Error(
						`Control-flow mismatch (else/case) at action ${i} for group ${params.GroupingIdentifier}.`
					);
				}
			} else if (params.WFControlFlowMode === 2) {
				const top = groupStack.pop();
				if (!top || top.id !== params.GroupingIdentifier) {
					throw new Error(
						`Control-flow mismatch (end) at action ${i} for group ${params.GroupingIdentifier}.`
					);
				}
			}
		}

		if (PRIVACY_UUID_REQUIRED_ACTIONS.has(ident)) {
			if (typeof params.UUID !== 'string' || !UUID_V4_RE.test(params.UUID)) {
				throw new Error(`Privacy-scoped action ${ident} at index ${i} must have a valid UUID v4.`);
			}
		}

		if (params.UUID && typeof params.UUID === 'string') {
			if (seenUUIDs.has(params.UUID)) {
				throw new Error(`Duplicate action UUID ${params.UUID} at index ${i}.`);
			}
			seenUUIDs.add(params.UUID);
		}
	}

	if (groupStack.length > 0) {
		throw new Error(`Unclosed control-flow groups remaining: ${JSON.stringify(groupStack)}`);
	}
	if (filterNotesCount !== 1) {
		throw new Error(`Expected exactly 1 filter.notes action, got ${filterNotesCount}.`);
	}
	if (cacheOpenCount !== 1) {
		throw new Error(`Expected exactly 1 documentpicker.open cache action, got ${cacheOpenCount}.`);
	}
	if (blobCacheOpenCount !== 1) {
		throw new Error(`Expected exactly 1 documentpicker.open blob cache action, got ${blobCacheOpenCount}.`);
	}
	if (cacheSaveCount !== 1) {
		throw new Error(`Expected exactly 1 documentpicker.save cache action, got ${cacheSaveCount}.`);
	}
	if (blobCacheSaveCount !== 3) {
		throw new Error(`Expected exactly 3 documentpicker.save blob cache actions, got ${blobCacheSaveCount}.`);
	}
	if (dataImageStripCount !== 2) {
		throw new Error(`Expected exactly 2 data:image/ strip replaceText actions, got ${dataImageStripCount}.`);
	}
	if (webContentsCount !== 6) {
		throw new Error(`Expected exactly 6 getwebpagecontents actions (fp, index, plan, batch proc, retry index, build), got ${webContentsCount}.`);
	}
}

function patchWorkflow(workflow, localInputs, mergedConfig) {
	const actions = workflow.WFWorkflowActions;
	if (!Array.isArray(actions)) {
		throw new Error('Generated workflow is missing WFWorkflowActions.');
	}

	const appIntentDescriptor = structuredClone(DEFAULT_APP_INTENT_DESCRIPTOR);

	let allFilterPatched = 0;
	let makeHtmlRootPatched = 0;
	let makeHtmlNotePatched = 0;
	let repeatAttachmentsPatched = 0;
	let detectImagesPatched = 0;
	const propsPatched = new Map();
	const cfgPatched = new Map();
	const injectedCfgKeys = [];
	const removeIndices = new Set();

	for (let i = 0; i < actions.length; i++) {
		const action = actions[i];
		if (action.WFWorkflowActionIdentifier !== 'is.workflow.actions.comment') continue;
		const text = action.WFWorkflowActionParameters?.WFCommentActionText;
		if (typeof text !== 'string') continue;

		if (text.startsWith('MOIRE_PATCH_CFG:')) {
			const key = text.slice('MOIRE_PATCH_CFG:'.length);
			if (!CFG_PATCH_KEYS.includes(key)) {
				throw new Error(`Unknown config patch marker: ${text}`);
			}
			const target = actions[i + 1];
			if (!target || target.WFWorkflowActionIdentifier !== 'is.workflow.actions.gettext') {
				throw new Error(`Expected gettext after ${text} at index ${i}.`);
			}
			const val = mergedConfig?.[key];
			if (typeof val === 'string' && val.length > 0) {
				target.WFWorkflowActionParameters ||= {};
				target.WFWorkflowActionParameters.WFTextActionText = val;
				injectedCfgKeys.push(key);
			}
			cfgPatched.set(key, (cfgPatched.get(key) || 0) + 1);
			removeIndices.add(i);
		} else if (text === 'MOIRE_PATCH_ALL_FILTER_NOTES') {
			const target = actions[i + 1];
			if (!target || target.WFWorkflowActionIdentifier !== 'is.workflow.actions.filter.notes') {
				throw new Error(`Expected filter.notes after ${text} at index ${i}.`);
			}
			const p = (target.WFWorkflowActionParameters ||= {});
			p.AppIntentDescriptor = structuredClone(appIntentDescriptor);
			delete p.WFContentItemFilter;
			p.WFContentItemLimitEnabled = false;
			delete p.WFContentItemLimitNumber;
			allFilterPatched++;
			removeIndices.add(i);
		} else if (text === 'MOIRE_PATCH_MAKE_HTML:root' || text === 'MOIRE_PATCH_MAKE_HTML:note') {
			const target = actions[i + 1];
			if (!target || target.WFWorkflowActionIdentifier !== 'is.workflow.actions.gethtmlfromrichtext') {
				throw new Error(`Expected gethtmlfromrichtext after ${text} at index ${i}.`);
			}
			const varName = getTokenVarName(target.WFWorkflowActionParameters?.WFInput);
			if (varName !== 'noteObj') {
				throw new Error(`Expected noteObj WFInput in gethtmlfromrichtext at index ${i + 1}, got ${JSON.stringify(varName)}.`);
			}
			target.WFWorkflowActionParameters.WFInput = {
				Value: {
					VariableName: 'noteObj',
					Type: 'Variable'
				},
				WFSerializationType: 'WFTextTokenAttachment'
			};
			if (text.endsWith(':root')) makeHtmlRootPatched++;
			else makeHtmlNotePatched++;
			removeIndices.add(i);
		} else if (text === 'MOIRE_PATCH_REPEAT_ATTACHMENTS') {
			const target = actions[i + 1];
			if (
				!target ||
				target.WFWorkflowActionIdentifier !== 'is.workflow.actions.repeat.each' ||
				target.WFWorkflowActionParameters?.WFControlFlowMode !== 0
			) {
				throw new Error(`Expected repeat.each start after ${text} at index ${i}.`);
			}
			const varName = getTokenVarName(target.WFWorkflowActionParameters?.WFInput);
			if (varName !== 'noteObj') {
				throw new Error(`Expected noteObj WFInput in repeat.each at index ${i + 1}, got ${JSON.stringify(varName)}.`);
			}
			target.WFWorkflowActionParameters.WFInput = {
				Value: {
					VariableName: 'noteObj',
					Type: 'Variable',
					Aggrandizements: [makePropAggrandizement('Attachments', 'attachments')]
				},
				WFSerializationType: 'WFTextTokenAttachment'
			};
			repeatAttachmentsPatched++;
			removeIndices.add(i);
		} else if (text === 'MOIRE_PATCH_DETECT_IMAGES') {
			const target = actions[i + 1];
			if (!target || target.WFWorkflowActionIdentifier !== 'is.workflow.actions.detect.images') {
				throw new Error(`Expected detect.images after ${text} at index ${i}.`);
			}
			const varName = getTokenVarName(target.WFWorkflowActionParameters?.WFInput);
			if (!varName || !/^Repeat Item(?: \d+)?$/.test(varName)) {
				throw new Error(`Expected Repeat Item WFInput in detect.images at index ${i + 1}, got ${JSON.stringify(varName)}.`);
			}
			target.WFWorkflowActionParameters.WFInput = {
				Value: {
					VariableName: varName,
					Type: 'Variable'
				},
				WFSerializationType: 'WFTextTokenAttachment'
			};
			detectImagesPatched++;
			removeIndices.add(i);
		} else if (text.startsWith('MOIRE_PATCH_NOTE_PROP:')) {
			const propId = text.slice('MOIRE_PATCH_NOTE_PROP:'.length);
			const spec = NOTE_PROP_SPECS[propId];
			if (!spec) {
				throw new Error(`Unknown note property patch marker: ${text}`);
			}
			const target = actions[i + 1];
			if (spec.kind === 'text') {
				if (!target || target.WFWorkflowActionIdentifier !== 'is.workflow.actions.gettext') {
					throw new Error(`Expected gettext after ${text} at index ${i}.`);
				}
				const tokenRef =
					target.WFWorkflowActionParameters?.WFTextActionText?.Value?.attachmentsByRange?.['{0, 1}'];
				if (!tokenRef || !spec.allowedVars.includes(tokenRef.VariableName)) {
					throw new Error(`Unexpected variable in gettext for ${propId} at index ${i + 1}.`);
				}
				const aggs = [makePropAggrandizement(spec.propertyName, spec.propertyIdentifier)];
				if (spec.coerceClass) {
					aggs.push(makeCoercionAggrandizement(spec.coerceClass));
				}
				tokenRef.Aggrandizements = aggs;
			} else {
				if (!target || target.WFWorkflowActionIdentifier !== 'is.workflow.actions.format.date') {
					throw new Error(`Expected format.date after ${text} at index ${i}.`);
				}
				const p = target.WFWorkflowActionParameters;
				const tokenRef = p?.WFDate?.Value?.attachmentsByRange?.['{0, 1}'];
				if (!tokenRef || !spec.allowedVars.includes(tokenRef.VariableName)) {
					throw new Error(`Unexpected variable in format.date for ${propId} at index ${i + 1}.`);
				}
				tokenRef.Aggrandizements = [
					makePropAggrandizement(spec.propertyName, spec.propertyIdentifier)
				];
				p.WFDateFormatStyle = 'ISO 8601';
				p.WFISO8601IncludeTime = true;
				delete p.WFTimeFormatStyle;
			}
			propsPatched.set(propId, (propsPatched.get(propId) || 0) + 1);
			removeIndices.add(i);
		} else if (!text.startsWith('Memoire-Sync Setup')) {
			removeIndices.add(i);
		}
	}

	if (allFilterPatched !== 1) throw new Error(`Expected 1 all-notes filter patch, got ${allFilterPatched}.`);
	if (makeHtmlRootPatched !== 1) throw new Error(`Expected 1 root makeHTML patch, got ${makeHtmlRootPatched}.`);
	if (makeHtmlNotePatched !== 1) throw new Error(`Expected 1 note makeHTML patch, got ${makeHtmlNotePatched}.`);
	if (repeatAttachmentsPatched !== 1) throw new Error(`Expected 1 repeat attachments patch, got ${repeatAttachmentsPatched}.`);
	if (detectImagesPatched !== 1) throw new Error(`Expected 1 detect.images patch, got ${detectImagesPatched}.`);
	for (const propId of Object.keys(NOTE_PROP_SPECS)) {
		if (propsPatched.get(propId) !== 1) {
			throw new Error(`Expected 1 patch for note property "${propId}", got ${propsPatched.get(propId) || 0}.`);
		}
	}
	for (const key of CFG_PATCH_KEYS) {
		if (cfgPatched.get(key) !== 1) {
			throw new Error(`Expected 1 config patch marker for "${key}", got ${cfgPatched.get(key) || 0}.`);
		}
	}

	workflow.WFWorkflowActions = actions.filter((_, idx) => !removeIndices.has(idx));

	for (const act of workflow.WFWorkflowActions) {
		if (
			act.WFWorkflowActionIdentifier === 'is.workflow.actions.image.convert' &&
			act.WFWorkflowActionParameters?.WFImageFormat === 'JPEG'
		) {
			delete act.WFWorkflowActionParameters.WFImageFormat;
		}
		if (act.WFWorkflowActionIdentifier === 'is.workflow.actions.documentpicker.open') {
			const p = (act.WFWorkflowActionParameters ||= {});
			p.WFFileErrorIfNotFound = false;
			p.WFShowFilePicker = false;
			delete p.WFGetFolderContents;
		}
		if (act.WFWorkflowActionIdentifier === 'is.workflow.actions.documentpicker.save') {
			const p = (act.WFWorkflowActionParameters ||= {});
			p.WFAskWhereToSave = false;
			p.WFSaveFileOverwrite = true;
			p.WFInput = unwrapAttachmentToken(p.WFInput, 'documentpicker.save.WFInput');
		}
	}

	const rawMinVer = localInputs.minClientVersion;
	const parsedMinVer = rawMinVer ? Number.parseInt(String(rawMinVer), 10) : 2025;
	const minVer = Number.isFinite(parsedMinVer) && parsedMinVer >= 2025 ? parsedMinVer : 2025;
	workflow.WFWorkflowMinimumClientVersion = minVer;
	workflow.WFWorkflowMinimumClientVersionString = String(minVer);

	assignDeterministicUUIDs(workflow.WFWorkflowActions);
	validateActions(workflow.WFWorkflowActions);

	return {
		injectedCfgKeys,
		hasSensitiveConfig: Boolean(mergedConfig?.token)
	};
}

function main() {
	if (!ALLOWED_SIGN_MODES.has(signMode)) {
		throw new Error(`Invalid MEMOIRE_SIGN_MODE "${signMode}". Allowed: people-who-know-me, anyone.`);
	}
	if (signMode === 'anyone' && !skipLocalConfig) {
		throw new Error(
			'Refusing to sign with MEMOIRE_SIGN_MODE=anyone unless MEMOIRE_SKIP_LOCAL_CONFIG=1 is set.'
		);
	}
	if (!hasPlutil && !verifyOnly) {
		throw new Error(
			'Missing /usr/bin/plutil. On non-macOS systems, pass --verify-only (or MEMOIRE_VERIFY_ONLY=1) to compile and validate without signing.'
		);
	}

	fs.mkdirSync(distDir, { recursive: true, mode: 0o700 });
	fs.chmodSync(distDir, 0o700);

	const noteProcessorSrc = fs.readFileSync(path.join(jsDir, 'note-processor.js'), 'utf8');
	const snapshotPlannerSrc = fs.readFileSync(path.join(jsDir, 'snapshot-planner.js'), 'utf8');
	const cherriSrc = fs.readFileSync(cherriSrcPath, 'utf8');

	if (!cherriSrc.includes('__NOTE_PROCESSOR_B64__') || !cherriSrc.includes('__SNAPSHOT_PLANNER_B64__')) {
		throw new Error('Missing JS injection placeholders in shortcuts/memoire-sync.cherri.');
	}

	const localInputs = skipLocalConfig
		? { minClientVersion: null, configSource: null, config: {} }
		: readLocalInputs();
	const requestedName = (process.env.MEMOIRE_SHORTCUT_NAME || '').trim();
	if (requestedName && !/^[A-Za-z0-9._-]+$/.test(requestedName)) {
		throw new Error('Invalid MEMOIRE_SHORTCUT_NAME.');
	}
	const shortcutName = requestedName || localInputs.configSource || 'Memoire-Sync';
	const targetUnsignedPath = path.join(distDir, `${shortcutName}.unsigned.shortcut`);
	const targetSignedPath = path.join(distDir, `${shortcutName}.shortcut`);

	const noteProcessorB64 = Buffer.from(noteProcessorSrc, 'utf8').toString('base64');
	const snapshotPlannerB64 = Buffer.from(snapshotPlannerSrc, 'utf8').toString('base64');
	const generatedCherri = (
		shortcutName !== 'Memoire-Sync'
			? cherriSrc.replace(/^#define name Memoire-Sync$/m, `#define name ${shortcutName}`)
			: cherriSrc
	)
		.replaceAll('__NOTE_PROCESSOR_B64__', noteProcessorB64)
		.replaceAll('__SNAPSHOT_PLANNER_B64__', snapshotPlannerB64);

	const tmpDir = fs.mkdtempSync(path.join(distDir, 'build-tmp-'));
	fs.chmodSync(tmpDir, 0o700);
	try {
		const tmpGeneratedCherri = path.join(tmpDir, 'memoire-sync.generated.cherri');
		const tmpJsonPath = path.join(tmpDir, `${shortcutName}.unsigned.json`);
		const tmpUnsignedPath = path.join(tmpDir, `${shortcutName}.unsigned.shortcut`);
		const tmpSignedPath = path.join(tmpDir, `${shortcutName}.shortcut`);

		fs.writeFileSync(tmpGeneratedCherri, generatedCherri, { encoding: 'utf8', mode: 0o600 });

		execFileSync(
			cherriBin,
			[tmpGeneratedCherri, '--skip-sign', '--comments', '--no-ansi'],
			{ cwd: tmpDir, stdio: 'inherit' }
		);

		const emitted = fs.readdirSync(tmpDir).filter((name) => name.endsWith('.shortcut'));
		if (emitted.length !== 1) {
			throw new Error(`Expected 1 compiled .shortcut file in ${tmpDir}, found: ${emitted.join(', ')}`);
		}
		fs.renameSync(path.join(tmpDir, emitted[0]), tmpUnsignedPath);

		convertPlistToJson(tmpUnsignedPath, tmpJsonPath);

		const workflow = JSON.parse(fs.readFileSync(tmpJsonPath, 'utf8'));
		const { config: mergedConfig, envKeys } = skipLocalConfig
			? { config: {}, envKeys: [] }
			: mergeEnvConfig({
					...localInputs.config,
					root_folder: localInputs.config.root_folder || DEFAULT_LOCAL_ROOT_FOLDER
				});
		if (signMode === 'anyone' && Object.keys(mergedConfig).length > 0) {
			throw new Error('Refusing to sign with MEMOIRE_SIGN_MODE=anyone when configuration values are present.');
		}

		const patchInfo = patchWorkflow(workflow, localInputs, mergedConfig);
		if (skipLocalConfig && patchInfo.injectedCfgKeys.length > 0) {
			throw new Error(
				'Blank template build invariant failed: config keys were injected while MEMOIRE_SKIP_LOCAL_CONFIG=1.'
			);
		}

		fs.chmodSync(tmpJsonPath, 0o600);
		fs.writeFileSync(tmpJsonPath, JSON.stringify(workflow, null, 2), { encoding: 'utf8', mode: 0o600 });
		convertJsonToBinaryPlist(tmpJsonPath, tmpUnsignedPath);
		fs.chmodSync(tmpUnsignedPath, 0o600);

		lintBinaryPlist(tmpUnsignedPath);

		const converterLabel = hasPlutil ? 'plutil' : 'python3-plistlib';
		const bindingSummary = 'single all-notes filter (no folder UUID binding)';
		const srcLabel = localInputs.configSource ? `source=${localInputs.configSource}` : 'source=none';
		const envLabel = envKeys.length > 0 ? `, envOverrides=${envKeys.join(',')}` : '';
		const configSummary =
			patchInfo.injectedCfgKeys.length > 0
				? `config injected (${patchInfo.injectedCfgKeys.join(', ')}; ${srcLabel}${envLabel})`
				: 'no local config injected (placeholders retained)';

		if (verifyOnly) {
			console.log(
				`Verified ${shortcutName} (${workflow.WFWorkflowActions.length} actions, minClientVersion=${workflow.WFWorkflowMinimumClientVersion}, verify-only=true, converter=${converterLabel}, ${configSummary}, ${bindingSummary}).`
			);
			return;
		}

		execFileSync(
			shortcutsBin,
			['sign', '--mode', signMode, '--input', tmpUnsignedPath, '--output', tmpSignedPath],
			{ stdio: 'inherit' }
		);
		fs.chmodSync(tmpSignedPath, 0o600);

		const header = fs.readFileSync(tmpSignedPath).subarray(0, 4).toString('ascii');
		if (header !== 'AEA1') {
			throw new Error(`Signed shortcut header mismatch: expected AEA1, got ${JSON.stringify(header)}`);
		}

		fs.renameSync(tmpSignedPath, targetSignedPath);
		fs.chmodSync(targetSignedPath, 0o600);

		if (patchInfo.injectedCfgKeys.length > 0) {
			fs.rmSync(targetUnsignedPath, { force: true });
			fs.rmSync(generatedCherriPath, { force: true });
		} else {
			fs.copyFileSync(tmpGeneratedCherri, generatedCherriPath);
			fs.chmodSync(generatedCherriPath, 0o600);
			fs.renameSync(tmpUnsignedPath, targetUnsignedPath);
			fs.chmodSync(targetUnsignedPath, 0o600);
		}

		console.log(
			`Built ${path.relative(process.cwd(), targetSignedPath)} (${workflow.WFWorkflowActions.length} actions, minClientVersion=${workflow.WFWorkflowMinimumClientVersion}, signMode=${signMode}, converter=${converterLabel}, ${configSummary}, ${bindingSummary}, header=${header}).`
		);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

main();

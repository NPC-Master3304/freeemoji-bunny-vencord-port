import { after, instead } from "@vendetta/patcher";
import { findAll } from "@vendetta/metro";
import { logger } from "@vendetta";
import { storage } from "@vendetta/plugin";
import {
    EmojiStore, EmojiUtils, PermissionStore, isBypassableReason, intentionAllowed, isExternalEmojiPerm,
    readCtx, realPerms, realUnavailableReason, shouldUnlockArgs, shouldUnlockEmoji,
} from "../common";

/** Per-function call/unlock counters, shown by /freemoji so we can see what the picker actually calls. */
export const stats: Record<string, { calls: number; unlocked: number; shape?: string; intention?: any }> = {};
export const patched: string[] = [];
const patches: (() => void)[] = [];

const PICKER_FN = /^(getEmojiUnavailableReasons?|isEmoji(Filtered|Disabled|Locked|FilteredOrLocked|PremiumLocked|Unavailable)\w*)$/;

function stat(name: string, args: any[], unlocked: boolean) {
    const s = (stats[name] ??= { calls: 0, unlocked: 0 });
    s.calls++;
    if (unlocked) s.unlocked++;
    const ctx = readCtx(args);
    s.shape = ctx.shape;
    s.intention = ctx.intention;
}

function tryPatch(label: string, name: string, obj: any, cb: (args: any[], ret: any) => any) {
    if (!obj || typeof obj[name] !== "function") return;
    try {
        patches.push(after(name, obj, cb));
        patched.push(label);
    } catch (e) {
        logger.warn(`[Freemoji] couldn't patch ${label}`, e);
    }
}

const filterEmojiList = (v: any, baseArgs: any[]) => {
    const keep = (e: any) => !shouldUnlockEmoji(baseArgs, typeof e === "object" ? e : EmojiStore.getCustomEmojiById(e));
    if (v instanceof Set) return new Set([...v].filter(keep));
    if (Array.isArray(v)) return v.filter(keep);
    return v;
};

// Every module that exports one of the picker helpers (mobile splits them across modules).
let modules: any[] = [];
try {
    modules = findAll(m => {
        try {
            if (!m || typeof m !== "object") return false;
            return Object.keys(m).some(k => PICKER_FN.test(k) && typeof m[k] === "function");
        } catch {
            return false;
        }
    });
} catch (e) {
    logger.warn("[Freemoji] module scan failed", e);
}
// The scan can only add modules, never lose the one we already know about
if (EmojiUtils && !modules.includes(EmojiUtils)) modules.unshift(EmojiUtils);

modules.forEach((mod, i) => {
    for (const key of Object.keys(mod)) {
        if (!PICKER_FN.test(key) || typeof mod[key] !== "function") continue;
        const label = modules.length > 1 ? `${key}#${i}` : key;

        if (key === "getEmojiUnavailableReason") {
            tryPatch(label, key, mod, (args, ret) => {
                const unlock = ret != null && storage.showInPicker && intentionAllowed(readCtx(args).intention) && isBypassableReason(ret);
                stat(label, args, unlock);
                return unlock ? null : ret;
            });
        } else if (key === "getEmojiUnavailableReasons") {
            tryPatch(label, key, mod, (args, ret) => {
                let changed = false;
                if (ret && typeof ret === "object" && storage.showInPicker && intentionAllowed(readCtx(args).intention)) {
                    for (const k of Object.keys(ret)) {
                        if (/unfiltered/i.test(k) || !/disabled|locked|unavailable|filtered/i.test(k)) continue;
                        const before = ret[k]?.size ?? ret[k]?.length;
                        ret[k] = filterEmojiList(ret[k], args);
                        if ((ret[k]?.size ?? ret[k]?.length) !== before) changed = true;
                    }
                }
                stat(label, args, changed);
                return ret;
            });
        } else {
            // isEmojiFiltered / isEmojiDisabled / ... -> boolean
            tryPatch(label, key, mod, (args, ret) => {
                const unlock = ret === true && shouldUnlockArgs(args);
                stat(label, args, unlock);
                return unlock ? false : ret;
            });
        }
    }
});

// Picker search: move bypassable emojis from "locked" to "unlocked"
for (const fn of ["searchWithoutFetchingLatest", "search"]) {
    tryPatch(fn, fn, EmojiStore, (args, ret) => {
        let freed: any[] = [];
        if (storage.showInPicker && ret && Array.isArray(ret.locked) && Array.isArray(ret.unlocked) && intentionAllowed(args[0]?.intention)) {
            freed = ret.locked.filter((e: any) => isBypassableReason(realUnavailableReason({ ...(args[0] ?? {}), emoji: e })));
        }
        stat(fn, args, freed.length > 0);
        if (!freed.length) return ret;
        return { ...ret, locked: ret.locked.filter((e: any) => !freed.includes(e)), unlocked: [...ret.unlocked, ...freed] };
    });
}

// Last-resort fallback (off by default): tell the UI you have "Use External Emojis" everywhere.
// Downside: reaction/status pickers also show them, and those can't be faked.
try {
    patches.push(instead("can", PermissionStore, (args, orig) => {
        if (storage.permBypass && !realPerms.asking && isExternalEmojiPerm(args[0])) {
            stat("PermissionStore.can(EXT)", [], true);
            return true;
        }
        return orig(...args);
    }));
    patched.push("PermissionStore.can");
} catch (e) {
    logger.warn("[Freemoji] couldn't patch PermissionStore.can", e);
}

/** Wider scan for /freemoji action:probe — any exported emoji function that looks permission-ish. */
export function probe(): string[] {
    const out: string[] = [];
    const re = /emoji/i;
    const re2 = /unavailable|filter|disabled|locked|usable|external|permission|sendable|category|categories/i;
    try {
        findAll(m => {
            try {
                if (!m || typeof m !== "object") return false;
                const hits = Object.keys(m).filter(k => re.test(k) && re2.test(k) && typeof m[k] === "function");
                if (hits.length) out.push(hits.join(", "));
            } catch { }
            return false;
        });
    } catch (e) {
        out.push(`scan failed: ${e}`);
    }
    return out;
}

export default patches;

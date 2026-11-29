import { after, instead } from "@vendetta/patcher";
import { findAll } from "@vendetta/metro";
import { logger } from "@vendetta";
import { storage } from "@vendetta/plugin";
import {
    EmojiStore, EmojiUtils, PermissionStore, forcePerm, withForcedPerm, intentionTrack, currentIntention, isBypassableReason, intentionAllowed, isExternalEmojiPerm,
    readCtx, realPerms, realUnavailableReason, shouldUnlockArgs, shouldUnlockEmoji,
} from "../common";

/** Per-function call/unlock counters, shown by /freemoji so we can see what the picker actually calls. */
export const stats: Record<string, { calls: number; unlocked: number; shape?: string; intention?: any; sample?: string }> = {};

const describe = (v: any) => {
    if (v == null) return String(v);
    if (typeof v !== "object") return typeof v;
    if (Array.isArray(v)) return `array(${v.length})`;
    if (v instanceof Set) return `set(${v.size})`;
    return `{${Object.keys(v).slice(0, 8).join(",")}}`;
};
export const patched: string[] = [];
const patches: (() => void)[] = [];

const PICKER_FN = /^(getEmojiUnavailableReasons?|isEmoji(Filtered|Disabled|Locked|FilteredOrLocked|PremiumLocked|Unavailable)\w*)$/;

function stat(name: string, args: any[], unlocked: boolean, ret?: any) {
    const s = (stats[name] ??= { calls: 0, unlocked: 0 });
    s.calls++;
    if (unlocked) s.unlocked++;
    const ctx = readCtx(args);
    s.shape = ctx.shape;
    s.intention = ctx.intention;
    s.sample ??= (args.map(describe).join(" | ") + (ret !== undefined ? ` -> ${describe(ret)}` : "")).slice(0, 220);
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

const size = (v: any) => (v == null ? 0 : typeof v === "number" ? v : v.size ?? v.length ?? 0);
const differs = (a: any, b: any) =>
    size(a.emojisUnfiltered) !== size(b.emojisUnfiltered) ||
    size(a.emojisDisabled) !== size(b.emojisDisabled) ||
    size(a.emojisFilteredCount) !== size(b.emojisFilteredCount);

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

// The same functions can be exposed by more than one module; patch each function only once
const seenFns = new Set<Function>();
modules.forEach((mod, i) => {
    for (const key of Object.keys(mod)) {
        if (!PICKER_FN.test(key) || typeof mod[key] !== "function") continue;
        if (seenFns.has(mod[key])) continue;
        seenFns.add(mod[key]);
        const label = modules.length > 1 ? `${key}#${i}` : key;

        if (key === "getEmojiUnavailableReason") {
            try {
                patches.push(instead(key, mod, (args, orig) => {
                    const intention = readCtx(args).intention;
                    if (intention !== undefined) intentionTrack.last = intention;
                    intentionTrack.stack.push(intention);
                    let ret: any;
                    try {
                        ret = orig(...args);
                    } finally {
                        intentionTrack.stack.pop();
                    }
                    const unlock = ret != null && storage.showInPicker && intentionAllowed(intention) && isBypassableReason(ret, args);
                    stat(label, args, unlock);
                    return unlock ? null : ret;
                }));
                patched.push(label);
            } catch (e) {
                logger.warn(`[Freemoji] couldn't patch ${label}`, e);
            }
        } else if (key === "getEmojiUnavailableReasons") {
            // Builds each picker category: { emojisUnfiltered (shown), emojisDisabled, emojisFilteredCount, ... }.
            // Run it a second time with the external-emoji permission faked and use that answer.
            try {
                patches.push(instead(key, mod, (args, orig) => {
                    const ret = orig(...args);
                    let out = ret;
                    if (storage.showInPicker && ret && typeof ret === "object" && intentionAllowed(args[0]?.intention)) {
                        let alt: any = null;
                        try {
                            alt = withForcedPerm(() => orig(...args));
                        } catch { }
                        if (alt && typeof alt === "object" && differs(ret, alt)) {
                            // take only the visibility parts; keep everything else from the real result
                            out = { ...ret };
                            for (const k of ["emojisUnfiltered", "emojisDisabled", "emojisFilteredCount"]) if (k in alt) out[k] = alt[k];
                        }
                    }
                    stat(label, args, out !== ret, ret);
                    return out;
                }));
                patched.push(label);
            } catch (e) {
                logger.warn(`[Freemoji] couldn't patch ${label}`, e);
            }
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

// Picker search bar / :autocomplete. Search only looks in servers you may use emojis from, so
// (for chat) run it again with the external-emoji permission faked and use that result.
const searchCount = (r: any) => (r && typeof r === "object" ? Object.values(r).reduce((n: number, v: any) => n + (Array.isArray(v) ? v.length : 0), 0) : 0);
for (const fn of ["searchWithoutFetchingLatest", "search"]) {
    if (!EmojiStore || typeof EmojiStore[fn] !== "function") continue;
    try {
        patches.push(instead(fn, EmojiStore, (args, orig) => {
            const intention = args[0]?.intention;
            if (intention !== undefined) intentionTrack.last = intention;
            intentionTrack.stack.push(intention);
            let ret: any;
            try {
                ret = orig(...args);
            } finally {
                intentionTrack.stack.pop();
            }
            let out = ret;
            if (storage.showInPicker && ret && typeof ret === "object" && intentionAllowed(intention)) {
                let alt: any = null;
                try {
                    intentionTrack.stack.push(intention);
                    alt = withForcedPerm(() => orig(...args));
                } catch { } finally {
                    intentionTrack.stack.pop();
                }
                if (alt && typeof alt === "object" && searchCount(alt) > searchCount(ret)) out = alt;
                // anything still in a "locked" list only because of the external block -> unlocked
                const lockedKey = Object.keys(out).find(k => /locked/i.test(k) && !/^unlocked$/i.test(k) && Array.isArray(out[k]));
                if (lockedKey && Array.isArray(out.unlocked)) {
                    const freed = out[lockedKey].filter((e: any) => {
                        const ra = [{ emoji: e, channel: args[0]?.channel, intention }];
                        return isBypassableReason(realUnavailableReason(...ra), ra);
                    });
                    if (freed.length) out = { ...out, [lockedKey]: out[lockedKey].filter((e: any) => !freed.includes(e)), unlocked: [...out.unlocked, ...freed] };
                }
            }
            stat(fn, args, out !== ret, ret);
            if (stats[fn]) stats[fn].sample = `${stats[fn].sample?.split(" | found")[0]} | found ${searchCount(ret)} -> ${searchCount(out)}`.slice(0, 260);
            return out;
        }));
        patched.push(fn);
    } catch (e) {
        logger.warn(`[Freemoji] couldn't patch ${fn}`, e);
    }
}

// Last-resort fallback (off by default): tell the UI you have "Use External Emojis" everywhere.
// Downside: reaction/status pickers also show them, and those can't be faked.
try {
    patches.push(instead("can", PermissionStore, (args, orig) => {
        if (forcePerm.depth > 0 && isExternalEmojiPerm(args[0])) {
            forcePerm.permHits++;
            return true;
        }
        if (!realPerms.asking && isExternalEmojiPerm(args[0])) {
            if (storage.permBypass) {
                stat("PermissionStore.can(EXT) [permBypass]", [], true);
                return true;
            }
            // Chat-only: fake it unless Discord is currently working for a reaction/status picker
            if (storage.permBypassChat) {
                const cur = currentIntention();
                const ok = storage.showInPicker && intentionAllowed(cur);
                stat("PermissionStore.can(EXT) [permBypassChat]", [{ intention: cur }], ok);
                if (ok) return true;
            }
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

import { findByProps, findByStoreName } from "@vendetta/metro";
import { constants } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";

export const UserStore = findByStoreName("UserStore");
export const ChannelStore = findByStoreName("ChannelStore");
export const SelectedChannelStore = findByStoreName("SelectedChannelStore");
export const PermissionStore = findByStoreName("PermissionStore");
export const EmojiStore = findByStoreName("EmojiStore");

export const EmojiUtils = findByProps("getEmojiUnavailableReason");
export const RoleSubUtils = findByProps("isUnusableRoleSubscriptionEmoji");

export const UnavailableReasons =
    findByProps("DISALLOW_EXTERNAL", "PREMIUM_LOCKED") ?? findByProps("DISALLOW_EXTERNAL") ?? null;

// desktop: REACTION=0, STATUS=1, CHAT=3, GUILD_STICKER_RELATED_EMOJI=4, AUTO_SUGGESTION=10
export const EmojiIntention = findByProps("REACTION", "CHAT", "GUILD_STICKER_RELATED_EMOJI") ?? null;

export const USE_EXTERNAL_EMOJIS = constants?.Permissions?.USE_EXTERNAL_EMOJIS ?? BigInt(262144); // 1 << 18

/** True while Freemoji asks for real permissions, so the optional perm bypass never fools us. */
export const realPerms = { asking: false };

export function hasNitro(): boolean {
    const t = UserStore.getCurrentUser()?.premiumType;
    return typeof t === "number" && t > 0;
}

export function hasExternalEmojiPerms(channelId: string): boolean {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return false;
    if (!channel.guild_id) return true; // DMs / group DMs
    realPerms.asking = true;
    try {
        return !!PermissionStore.can(USE_EXTERNAL_EMOJIS, channel);
    } catch {
        return true;
    } finally {
        realPerms.asking = false;
    }
}

export function isExternalEmojiPerm(perm: any): boolean {
    try {
        return BigInt(perm) === BigInt(USE_EXTERNAL_EMOJIS);
    } catch {
        return false;
    }
}

/** Port of Vencord FakeNitro's canUseEmote. */
export function canUseEmote(emoji: any, channelId: string, animatedHint = false): boolean {
    if (storage.forceMoji) return false;
    if (!emoji) return false;
    if (emoji.type === 0 || emoji.type === "UNICODE") return true;
    if (emoji.available === false) return false;

    const guildId = ChannelStore.getChannel(channelId)?.guild_id;
    try {
        if (RoleSubUtils?.isUnusableRoleSubscriptionEmoji?.(emoji, guildId)) return false;
    } catch { }

    const animated = emoji.animated ?? animatedHint;
    if (hasNitro()) return emoji.guildId === guildId || hasExternalEmojiPerms(channelId);
    return !animated && emoji.guildId === guildId;
}

// ---- picker helpers ----

const origReasonFn: ((...a: any[]) => any) | null = EmojiUtils?.getEmojiUnavailableReason ?? null;

export function realUnavailableReason(...args: any[]) {
    try {
        return origReasonFn ? origReasonFn.apply(EmojiUtils, args) : null;
    } catch {
        return null;
    }
}

export function reasonName(reason: any): string {
    if (reason == null) return "none";
    if (UnavailableReasons) for (const k in UnavailableReasons) if (UnavailableReasons[k] === reason) return k;
    return String(reason);
}

export function isBypassableReason(reason: any): boolean {
    return reason != null && reasonName(reason) === "DISALLOW_EXTERNAL";
}

/**
 * Picker helpers get either one object ({ emoji, channel, intention }) or positional
 * (emoji, channel, intention). Normalizes both, and can rebuild the same call shape
 * for a different emoji.
 */
export function readCtx(args: any[]) {
    const a0 = args[0];
    if (a0 && typeof a0 === "object" && "emoji" in a0) {
        return { emoji: a0.emoji, channel: a0.channel, intention: a0.intention, shape: "object", rebuild: (e: any) => [{ ...a0, emoji: e }, ...args.slice(1)] };
    }
    if (a0 && typeof a0 === "object" && ("id" in a0 || "guildId" in a0)) {
        return { emoji: a0, channel: args[1], intention: args[2], shape: "positional", rebuild: (e: any) => [e, ...args.slice(1)] };
    }
    return { emoji: undefined, channel: a0?.channel, intention: a0?.intention, shape: "other", rebuild: (e: any) => [{ ...(a0 ?? {}), emoji: e }, ...args.slice(1)] };
}

export function intentionAllowed(intention: any): boolean {
    if (intention === undefined || intention === null) return true; // unknown -> assume chat picker
    if (storage.anyIntention) return true;
    const allowed = [EmojiIntention?.CHAT ?? 3, EmojiIntention?.GUILD_STICKER_RELATED_EMOJI ?? 4];
    if (storage.autocomplete) allowed.push(EmojiIntention?.AUTO_SUGGESTION ?? 10);
    return allowed.includes(intention);
}

/** Should this picker call treat its emoji as usable? */
export function shouldUnlockArgs(args: any[]): boolean {
    if (!storage.showInPicker) return false;
    const ctx = readCtx(args);
    if (!intentionAllowed(ctx.intention)) return false;
    // getEmojiUnavailableReason always takes { emoji, channel, intention }
    const reasonArgs = ctx.shape === "object" ? args : [{ emoji: ctx.emoji, channel: ctx.channel, intention: ctx.intention }];
    return isBypassableReason(realUnavailableReason(...reasonArgs));
}

export function shouldUnlockEmoji(baseArgs: any[], emoji: any): boolean {
    return shouldUnlockArgs(readCtx(baseArgs).rebuild(emoji));
}

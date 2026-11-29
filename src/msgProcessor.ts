import { storage } from "@vendetta/plugin";
import { EmojiStore, canUseEmote } from "./common";

const emojiRegex = /<(a?):(\w+):(\d+)>/gi;

// Link formats for animated emojis. Which one animates in an embed depends on the client,
// so it's switchable at runtime: /freemoji action:anim <format>, compare with action:animtest
export const ANIM_FORMATS: Record<string, (id: string, size: number, name: string) => string> = {
    gif: (id, size, name) => `https://cdn.discordapp.com/emojis/${id}.gif?size=${size}&name=${name}`,
    gifnosize: (id, _s, name) => `https://cdn.discordapp.com/emojis/${id}.gif?name=${name}`,
    media: (id, size, name) => `https://media.discordapp.net/emojis/${id}.gif?size=${size}&name=${name}`,
    webp: (id, size, name) => `https://cdn.discordapp.com/emojis/${id}.webp?size=${size}&animated=true&name=${name}`,
};

export function emojiUrl(id: string, name: string, animated: boolean, format?: string) {
    const n = encodeURIComponent(name);
    if (animated) {
        const f = ANIM_FORMATS[format ?? storage.animFormat] ?? ANIM_FORMATS.gif;
        return f(id, storage.emojiSize, n);
    }
    return `https://cdn.discordapp.com/emojis/${id}.webp?size=${storage.emojiSize}&lossless=true&name=${n}`;
}

/** Rewrites every emoji you can't natively send into a link, Vencord-style. */
export function transformContent(content: string, channelId: string): string {
    if (!content || !content.includes("<")) return content;

    return content.replace(emojiRegex, (match, a: string, name: string, id: string, offset: number, whole: string) => {
        const emoji = EmojiStore.getCustomEmojiById(id);
        const animated = emoji?.animated ?? a === "a";
        if (canUseEmote(emoji, channelId, animated)) return match;

        const url = emojiUrl(id, emoji?.name ?? name, animated);
        const text = (storage.hyperLinkText || "{{NAME}}").replaceAll("{{NAME}}", emoji?.name ?? name);
        let link = storage.hyperlink ? `[${text}](${url})` : url;

        // Like Vencord: keep links separated from surrounding text so they don't glue together
        const before = whole[offset - 1];
        const after = whole[offset + match.length];
        if (before && !/\s/.test(before)) link = " " + link;
        if (after && !/\s/.test(after)) link = link + " ";
        return link;
    }).trim();
}

export default function modifyIfNeeded(msg: any, channelId: string) {
    if (!msg || typeof msg.content !== "string") return;
    if (!/<a?:\w+:\d+>/i.test(msg.content)) return;

    msg.content = transformContent(msg.content, channelId);

    // Stop Discord from blocking the send with a Nitro upsell
    msg.invalidEmojis = [];
}

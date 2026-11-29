import { registerCommand } from "@vendetta/commands";
import { findByProps } from "@vendetta/metro";
import { storage } from "@vendetta/plugin";
import {
    ChannelStore, EmojiStore, EmojiIntention, UnavailableReasons,
    canUseEmote, hasExternalEmojiPerms, hasNitro, realUnavailableReason, reasonName, shouldUnlockArgs,
} from "./common";
import { ANIM_FORMATS, emojiUrl, transformContent } from "./msgProcessor";
import { patched, probe, stats } from "./patches/picker";
import { forcePerm, learned } from "./common";

const { sendBotMessage } = findByProps("sendBotMessage");

const TOGGLES = ["showInPicker", "autocomplete", "anyIntention", "permBypass", "permBypassChat", "hyperlink", "transformEdits", "forceMoji"];
const HELP = `debug | probe | reset | size <n> | anim <${Object.keys(ANIM_FORMATS).join("|")}> | animtest (sends a real message) | toggle: ${TOGGLES.join(", ")}`;

function statsLines() {
    const keys = Object.keys(stats);
    if (!keys.length) return ["calls: none yet. Open the emoji picker in this channel, then run /freemoji again"];
    return keys.map(k => `- ${k}: ${stats[k].calls} calls, ${stats[k].unlocked} unlocked, intention=${stats[k].intention}\n  args: ${stats[k].sample}`);
}

function debugInfo(channelId: string, emojiArg?: string) {
    const ch = ChannelStore.getChannel(channelId);
    const lines = [
        "**Freemoji debug**",
        `Nitro: ${hasNitro()} | external emoji perm here: ${hasExternalEmojiPerms(channelId)} | guild: ${ch?.guild_id ?? "DM"}`,
        `reason enum: ${UnavailableReasons ? (Object.keys(UnavailableReasons).filter(k => isNaN(+k)).join(", ") || "found but unreadable (probing instead)") : "NOT FOUND (probing instead)"}`,
        `intention enum: ${EmojiIntention ? `CHAT=${EmojiIntention.CHAT} STICKER=${EmojiIntention.GUILD_STICKER_RELATED_EMOJI} AUTO=${EmojiIntention.AUTO_SUGGESTION}` : "NOT FOUND (using 3/4/10)"}`,
        `patched: ${patched.join(", ") || "nothing"}`,
        `external-block reason learned: ${[...learned.keys()].map(String).join(", ") || "not yet"}`,
        `permission probes: ${forcePerm.runs} runs, ${forcePerm.permHits} times Discord asked for the external-emoji permission during them`,
        `settings: ${TOGGLES.map(t => `${t}=${storage[t]}`).join(" ")} size=${storage.emojiSize} anim=${storage.animFormat}`,
        "**picker calls since load/reset:**",
        ...statsLines(),
    ];

    const m = emojiArg?.match(/<(a?):(\w+):(\d+)>/) ?? emojiArg?.match(/^(\d{15,})$/);
    if (m) {
        const id = m[3] ?? m[1];
        const emoji = EmojiStore.getCustomEmojiById(id);
        lines.push(`\n**Emoji ${id}**: ${emoji ? `${emoji.name} from guild ${emoji.guildId}, animated=${emoji.animated}, available=${emoji.available}` : "not in EmojiStore"}`);
        if (emoji) {
            const intents = EmojiIntention ?? { REACTION: 0, CHAT: 3, GUILD_STICKER_RELATED_EMOJI: 4, AUTO_SUGGESTION: 10 };
            for (const name of ["REACTION", "CHAT", "GUILD_STICKER_RELATED_EMOJI", "AUTO_SUGGESTION"]) {
                const args = [{ emoji, channel: ch, intention: intents[name] }];
                lines.push(`- ${name}: real reason=${reasonName(realUnavailableReason(...args))}, unlocked=${shouldUnlockArgs(args)}`);
            }
        }
        lines.push(`sent natively: ${canUseEmote(emoji, channelId, m[1] === "a")}`);
        lines.push(`would send as: ${transformContent(emojiArg!, channelId)}`);
    }
    return lines.join("\n");
}

export default () => registerCommand({
    name: "freemoji",
    displayName: "freemoji",
    description: "Freemoji diagnostics / toggle settings",
    displayDescription: "Freemoji diagnostics / toggle settings",
    options: [
        { name: "action", displayName: "action", description: HELP, displayDescription: HELP, type: 3, required: false },
        {
            name: "emoji", displayName: "emoji",
            description: "An emoji (or its ID) to test against this channel",
            displayDescription: "An emoji (or its ID) to test against this channel",
            type: 3, required: false,
        },
    ],
    execute(args: any[], ctx: any) {
        const opt = new Map(args.map(a => [a.name, a.value]));
        const action = String(opt.get("action") ?? "debug").trim();
        const channelId = ctx.channel.id;
        const say = (t: string) => sendBotMessage(channelId, t);

        if (TOGGLES.includes(action)) {
            storage[action] = !storage[action];
            return say(`Freemoji: ${action} = ${storage[action]}${action === "permBypass" ? " (reopen the picker)" : ""}`);
        }
        if (/^size\s*\d+$/.test(action)) {
            storage.emojiSize = parseInt(action.replace(/\D/g, ""));
            return say(`Freemoji: emojiSize = ${storage.emojiSize}`);
        }
        if (action === "reset") {
            for (const k of Object.keys(stats)) delete stats[k];
            forcePerm.runs = 0;
            forcePerm.permHits = 0;
            return say("Freemoji: call counters reset");
        }
        const anim = action.match(/^anim\s+(\w+)$/);
        if (anim) {
            if (!ANIM_FORMATS[anim[1]]) return say(`Freemoji: unknown format. Pick one of: ${Object.keys(ANIM_FORMATS).join(", ")}`);
            storage.animFormat = anim[1];
            return say(`Freemoji: animated emojis now sent as "${anim[1]}"`);
        }
        if (action === "animtest") {
            // Sent as a REAL message so Discord builds the embeds. Use it in a DM or test channel.
            const m = String(opt.get("emoji") ?? "").match(/<a?:(\w+):(\d+)>/) ?? String(opt.get("emoji") ?? "").match(/^()(\d{15,})$/);
            if (!m) return say("Freemoji: give an animated emoji in the emoji option, e.g. emoji:<a:name:123...>");
            const name = EmojiStore.getCustomEmojiById(m[2])?.name ?? (m[1] || "emoji");
            return { content: Object.keys(ANIM_FORMATS).map(f => `${f}: ${emojiUrl(m[2], name, true, f)}`).join("\n") };
        }
        if (action === "probe") {
            const hits = probe();
            return say(`**Emoji-related functions found (${hits.length} modules):**\n${hits.slice(0, 40).map(h => `- ${h}`).join("\n") || "none"}`.slice(0, 1900));
        }
        say(debugInfo(channelId, opt.get("emoji")).slice(0, 1990));
    },
    // @ts-ignore
    applicationId: "-1",
    inputType: 1,
    type: 1,
});

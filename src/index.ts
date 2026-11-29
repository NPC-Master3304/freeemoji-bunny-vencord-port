import { storage } from "@vendetta/plugin";
import nitroChecks from "./patches/nitroChecks";
import sendMessage from "./patches/sendMessage";
import picker from "./patches/picker";
import registerCommands from "./commands";

// Defaults
storage.emojiSize ??= 48;
storage.hyperlink ??= true;
storage.forceMoji ??= false;
storage.showInPicker ??= true;
storage.autocomplete ??= false;
storage.transformEdits ??= true;
// gifAnimated (v2) -> animFormat
if (storage.animFormat === undefined) storage.animFormat = storage.gifAnimated === false ? "webp" : "gif";
delete storage.gifAnimated;
storage.anyIntention ??= false;
storage.permBypass ??= false;
storage.permBypassChat ??= false;

// Migrations
if (typeof storage.emojiSize === "string") storage.emojiSize = parseInt(storage.emojiSize);
if (storage.hyperLinkText === undefined) {
    // old setting was plain text (empty = emoji name); new one supports {{NAME}} like Vencord
    storage.hyperLinkText = storage.customHyperLinkString || "{{NAME}}";
    delete storage.customHyperLinkString;
}
delete storage.haveNitro; // Nitro is now detected live

const unpatches = [...nitroChecks, ...sendMessage, ...picker, registerCommands()];

export const onUnload = () => unpatches.forEach(p => p());
export { default as settings } from "./Settings";

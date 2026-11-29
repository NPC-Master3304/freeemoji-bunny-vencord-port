import { findByProps } from "@vendetta/metro";
import { before } from "@vendetta/patcher";
import { storage } from "@vendetta/plugin";
import { SelectedChannelStore } from "../common";
import modifyIfNeeded from "../msgProcessor";

const messageModule = findByProps("sendMessage", "receiveMessage");
const editModule = messageModule?.editMessage ? messageModule : findByProps("editMessage", "deleteMessage");
const uploadModule = findByProps("uploadLocalFiles");

const patches: (() => void)[] = [];

// sendMessage(channelId, message, ...)
patches.push(before("sendMessage", messageModule, args => modifyIfNeeded(args[1], args[0])));

// editMessage(channelId, messageId, { content })
if (editModule) patches.push(before("editMessage", editModule, args => {
    if (storage.transformEdits) modifyIfNeeded(args[2], args[0]);
}));

// Older builds: uploadLocalFiles({ channelId, parsedMessage, ... })
if (uploadModule) patches.push(before("uploadLocalFiles", uploadModule, args => {
    const opts = args[0];
    modifyIfNeeded(opts?.parsedMessage, opts?.channelId ?? SelectedChannelStore.getChannelId());
}));

export default patches;

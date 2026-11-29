import { ReactNative as RN } from "@vendetta/metro/common";
import { Forms } from "@vendetta/ui/components";
import { useProxy } from "@vendetta/storage";
import { getAssetIDByName } from "@vendetta/ui/assets";
import { storage } from "@vendetta/plugin";

const { FormSection, FormRadioRow, FormSwitchRow, FormIcon, FormRow, FormInput } = Forms;

const sizeOptions = { Tiny: 16, Small: 32, Medium: 48, Big: 56, Large: 64, Huge: 96, Jumbo: 128 };
const previewUri = "https://cdn.discordapp.com/emojis/926602689213767680.webp";

function Toggle({ k, label, sub, icon }: { k: string; label: string; sub: string; icon: string }) {
    return <FormSwitchRow
        label={label}
        subLabel={sub}
        leading={<FormIcon source={getAssetIDByName(icon)} />}
        value={!!storage[k]}
        onValueChange={(v: boolean) => { storage[k] = v; }}
    />;
}

export default () => {
    useProxy(storage);

    return (
        <RN.ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 38 }}>
            <FormSection title="Emoji picker" titleStyleType="no_border">
                <Toggle k="showInPicker" icon="ic_emoji_24px" label="Show emojis in servers that block external emojis"
                    sub="Like Vencord: un-hides them in the chat emoji picker (not reactions/status). They're sent as links." />
                <Toggle k="autocomplete" icon="ic_search" label="Also in :autocomplete"
                    sub="Vencord doesn't do this; enable to also get them while typing :name" />
                <Toggle k="anyIntention" icon="ic_warning_24px" label="Unlock in every picker"
                    sub="Debug: ignore which picker is open (reactions included — those won't actually work)" />
                <Toggle k="permBypassChat" icon="ic_emoji_24px" label="Show other servers in the chat picker"
                    sub="Fakes the external-emoji permission for the chat picker only, so server categories appear" />
                <Toggle k="permBypass" icon="ic_warning_24px" label="Fallback: fake external-emoji permission"
                    sub="If the above doesn't un-hide them on your Discord build. Also affects reaction/status pickers." />
            </FormSection>
            <FormSection title="Sending">
                <Toggle k="hyperlink" icon="ic_link" label="Use hyperlinks"
                    sub="Send [name](link) instead of the raw link" />
                <FormRow label="Animated emoji link format" subLabel="If animated emojis show as still images, try another (or compare with /freemoji action:animtest)" />
                {["gif", "gifnosize", "media", "webp"].map(f => <FormRadioRow
                    key={f} label={f} selected={storage.animFormat === f}
                    onPress={() => { storage.animFormat = f; }} />)}
                <FormRow label="Hyperlink text" subLabel="{{NAME}} is replaced with the emoji's name"
                    leading={<FormIcon source={getAssetIDByName("ic_link")} />} />
                <FormInput
                    title=""
                    placeholder="{{NAME}}"
                    value={storage.hyperLinkText}
                    onChange={(x: string) => { storage.hyperLinkText = x; }}
                    style={{ marginTop: -25, marginHorizontal: 12 }}
                />
                <Toggle k="transformEdits" icon="ic_edit_24px" label="Also convert emojis when editing messages"
                    sub="Vencord does this too" />
                <Toggle k="forceMoji" icon="img_nitro_emojis" label="Force links for every custom emoji"
                    sub="Testing only: converts even emojis you can send natively" />
            </FormSection>
            <FormSection title="Emoji size">
                {Object.entries(sizeOptions).map(([name, size]) => <FormRadioRow
                    key={name}
                    label={name}
                    subLabel={size}
                    selected={storage.emojiSize === size}
                    onPress={() => { storage.emojiSize = size; }}
                />)}
            </FormSection>
            <FormSection title="Preview">
                <RN.Image source={{ uri: `${previewUri}?size=${storage.emojiSize}`, width: storage.emojiSize, height: storage.emojiSize }} />
            </FormSection>
        </RN.ScrollView>
    );
};

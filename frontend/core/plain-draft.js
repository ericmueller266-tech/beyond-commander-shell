// Picker inserts need not produce a trusted input event. This comparison
// never replaces the final check of the complete, unmodified message.
function emojiOnlyEdit(before, after) {
    const strip = text => text.replace(/\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*|\p{Regional_Indicator}{2}/gu, '');
    return before !== after && strip(before) === strip(after);
}
function plainDraft(text) {
    if (/\p{Script=Han}/u.test(text)) return null;
    const punctuation = {'。':'.','、':',','【':'[','】':']','《':'<','》':'>'};
    return text.replace(/[。、【】《》！-／：-＠［-｀｛-～]/gu, ch => punctuation[ch] ?? String.fromCharCode(ch.charCodeAt(0)-0xfee0));
}

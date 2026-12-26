// Picker inserts need not produce a trusted input event. This comparison
// never replaces the final check of the complete, unmodified message.
function emojiOnlyEdit(before, after) {
    const strip = text => text.replace(/\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3/gu, '');
    if (before === after) return false;
    if (strip(before) === strip(after)) return true;
    // 编辑器会裁掉末尾空格。追加表情后这个分隔符变成正文的一部分。
    if (!after.startsWith(before + ' ')) return false;
    const suffix = after.slice(before.length + 1);
    return !!suffix && strip(suffix) === '';
}
function plainDraft(text) {
    if (/\p{Script=Han}/u.test(text)) return null;
    const punctuation = {'。':'.','、':',','【':'[','】':']','《':'<','》':'>'};
    return text.replace(/[。、【】《》！-／：-＠［-｀｛-～]/gu, ch => punctuation[ch] ?? String.fromCharCode(ch.charCodeAt(0)-0xfee0));
}

function plainDraft(text) {
    if (/\p{Script=Han}/u.test(text)) return null;
    const punctuation = {'。':'.','、':',','【':'[','】':']','《':'<','》':'>'};
    return text.replace(/[。、【】《》！-／：-＠［-｀｛-～]/gu, ch => punctuation[ch] ?? String.fromCharCode(ch.charCodeAt(0)-0xfee0));
}

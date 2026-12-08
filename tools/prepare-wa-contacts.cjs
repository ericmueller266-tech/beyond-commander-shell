// Both copies of the document-start lock and the MAIN-world guard must agree.
const fs = require('node:fs');
const path = require('node:path');

function waContactControl(target) {
    if (location.hostname !== 'web.whatsapp.com' || !target?.closest) return false;
    const input = 'input:not([type]),input[type=text],input[type=tel],[role=textbox],[contenteditable=true]';
    const control = target.closest(input + ',button,[role=button],input[type=submit],form');
    if (!control || control.closest('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"],[data-message-id],.message-in,.message-out,[data-tr-owned]')) return false;
    const title = /^(new contact|add (?:a )?contact|edit contact|新联系人|新聯絡人|添加联系人|新增聯絡人|编辑联系人|編輯聯絡人)$/i;
    const identity = /^(first name|last name|given name|family name|username|phone(?: number)?|mobile number|名字|姓名|姓氏|用户名|用戶名稱|使用者名稱|电话号码|電話號碼|手机号码|手機號碼)$/i;
    function named(field, pattern) {
        const labels = [field.getAttribute('aria-label'), field.getAttribute('placeholder'), field.getAttribute('data-placeholder')];
        for (const id of (field.getAttribute('aria-labelledby') || '').split(/\s+/)) {
            if (id) labels.push(document.getElementById(id)?.textContent);
        }
        for (const label of field.labels || []) labels.push(label.textContent);
        for (let node = field, depth = 0; node?.parentElement && depth < 9; node = node.parentElement, depth++) {
            if (node.parentElement.querySelectorAll(input).length !== 1) break;
            for (const sibling of node.parentElement.children) {
                if (sibling !== node && !sibling.matches(input) && !sibling.querySelector(input)) labels.push(sibling.textContent);
            }
        }
        return labels.some(label => pattern.test((label || '').trim()));
    }
    const field = control.matches(input);
    if (field && !named(control, identity)) return false;
    if (!field && !control.matches('form') && !/^(save(?: contact)?|保存(?:联系人)?|儲存(?:聯絡人)?)$/i.test((control.getAttribute('aria-label') || control.textContent || control.value || '').trim())) return false;
    for (let panel = control, depth = 0; panel && depth < 16; panel = panel.parentElement, depth++) {
        if (panel.matches('#app,#side,#pane-side,body,html')) break;
        const heading = panel.querySelector('header,[role=heading],h1,h2,h3,[data-testid="drawer-title"]');
        const knownTitle = title.test((panel.getAttribute('aria-label') || '').trim()) ||
            heading && title.test(heading.textContent.trim());
        const plainHeading = !knownTitle && panel.querySelectorAll(input).length >= 2 && [...panel.querySelectorAll('span,div,label')].some(node =>
            node.childElementCount === 0 && !node.closest('[contenteditable],[role=textbox],.message-in,.message-out,[data-message-id]') &&
            title.test(node.textContent.trim()));
        if (!(knownTitle || plainHeading) || panel.querySelector('#main,#pane-side,footer:not(form footer),[data-testid*="compose"]')) continue;
        const fields = [...panel.querySelectorAll(input)].filter(el => !el.parentElement.closest(input));
        if (fields.length >= 2 && fields.some(el => el.type === 'tel' || named(el, /^(?:phone(?: number)?|mobile number|电话号码|電話號碼|手机号码|手機號碼)$/i))) {
            return field || fields.every(el => el.type === 'tel' || named(el, identity));
        }
    }
    return false;
}

function replaceOne(source, before, after, filename) {
    const at = source.indexOf(before);
    if (at < 0 || source.indexOf(before, at + before.length) !== -1)
        throw new Error('Unexpected guard layout in ' + filename + ' at ' + before);
    return source.slice(0, at) + after + source.slice(at + before.length);
}

const root = path.resolve(process.argv[2]);
for (const file of ['patch/contentscript/wbx-main-send-guard.js', 'patch/contentscript/wbx-input-lock.js', 'send-guard/wbx-input-lock.js']) {
    const filename = path.join(root, file);
    let source = fs.readFileSync(filename, 'utf8');
    if (file.includes('main-send')) {
        source = source.replaceAll('filter(el => form.contains(el))', 'filter(el => form.contains(el) && !waContactControl(el))')
            .replaceAll('filter(el => e.target.contains(el))', 'filter(el => e.target.contains(el) && !waContactControl(el))');
    }
    const existing = /function waContactControl\(target\) \{[\s\S]*?\r?\n\}/;
    if (existing.test(source)) {
        const updated = source.replace(existing, () => waContactControl.toString());
        fs.writeFileSync(filename, updated);
        continue;
    }
    const main = file.includes('main-send');
    const anchor = main ? 'function scAuthField(el) {' : 'function chatPage(target) {';
    source = replaceOne(source, anchor, waContactControl.toString() + '\n' + anchor, filename);
    if (main) {
        source = replaceOne(source, 'function scAuthField(el) {', 'function scAuthField(el) {\n    if (waContactControl(el)) return true;', filename);
    } else {
        source = replaceOne(source, 'if (!chatPage(target)) return;', 'if (!chatPage(target) || waContactControl(target)) return;', filename);
    }
    fs.writeFileSync(filename, source);
}

const translator = path.join(root, 'patch/contentscript/wbx-translate.js');
let translated = fs.readFileSync(translator, 'utf8');
if (!translated.includes('function waContactControl(')) {
    translated = replaceOne(translated, '    function protectWithoutMain(e) {', waContactControl.toString() + '\n    function protectWithoutMain(e) {\n        if (waContactControl(e.target)) return;', translator);
    translated = replaceOne(translated, 'const route = composerAdapter.route(node);', 'if (waContactControl(node)) return;\n        const route = composerAdapter.route(node);', translator);
    translated = replaceOne(translated, 'const submitted = e.submitter && composerAdapter.route(e.submitter);', 'if (waContactControl(e.target) && (!e.submitter || waContactControl(e.submitter))) return;\n        const submitted = e.submitter && composerAdapter.route(e.submitter);', translator);
    translated = replaceOne(translated, "if (e.key !== 'Enter' || own(e.target)) return;", "if (e.key !== 'Enter' || own(e.target) || waContactControl(e.target)) return;", translator);
    fs.writeFileSync(translator, translated);
}
'use strict';

function replace(source, from, to) {
    if (source.split(from).length !== 2) throw Error('Send guard anchor changed: '+from.slice(0,80));
    return source.replace(from, () => to);
}
function section(source, start, end, value) {
    const a=source.indexOf(start), b=source.indexOf(end,a+start.length);
    if (a<0 || b<0 || source.lastIndexOf(start)!==a) throw Error('Send guard section changed: '+start);
    return source.slice(0,a)+value+'\n'+source.slice(b);
}

module.exports = {replace,section};

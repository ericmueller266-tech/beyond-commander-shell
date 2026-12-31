'use strict';
const {parse} = require('acorn');

// Keep page scripts eligible for one-byte storage. Escape UTF-16 code units,
// not code points: a non-Unicode RegExp must still see both surrogate halves.
function escaped(text) {
  if (/\\[^\x00-\x7f]/.test(text)) return text; // identity escape or line continuation
  return text.replace(/[^\x00-\x7f]/g, c => '\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
}

// Compare both complete syntax trees, including directive prologues and
// implicit semicolons. Tags can observe the exact spelling of template text.
function signature(tree, tagged = new Set()) {
  return JSON.stringify(tree, (key,node) => {
    if (key==='start' || key==='end') return undefined;
    if (node?.type==='TaggedTemplateExpression')
      for (const part of node.quasi.quasis) tagged.add(part.start);
    if (node?.type==='TemplateElement' && !tagged.has(node.start))
      return {type:node.type,tail:node.tail,cooked:node.value.cooked};
    if (node?.type==='Literal' && node.regex)
      return {type:node.type,pattern:escaped(node.regex.pattern),flags:node.regex.flags};
    if (node?.type==='Literal' && typeof node.value==='string')
      return {type:node.type,value:node.value};
    return typeof node==='bigint' ? String(node) : node;
  });
}

function compactScript(source) {
  const tokens=[], tagged=new Set();
  const options={ecmaVersion:2024,allowReturnOutsideFunction:true};
  const tree=parse(source,{...options,onToken:tokens,onComment(block,text,start,end){
    // The host splits the early lock here. Keep attribution and debug directives.
    if (text===' end of early send lock ' || /^!|@license|@preserve|^# source(?:Mapping)?URL=/.test(text))
      tokens.push({type:{label:'comment'},start,end});
  }});
  const original=signature(tree,tagged);
  let end=0;
  const pieces=[];
  for (const token of tokens) {
    if (end<token.start) pieces.push(/[\r\n\u2028\u2029]/.test(source.slice(end,token.start)) ? '\n' : ' ');
    const raw=source.slice(token.start,token.end);
    const literal=['string','template','regexp'].includes(token.type.label);
    pieces.push(literal && !tagged.has(token.start) ? escaped(raw) : raw);
    end=token.end;
  }
  const result=pieces.join('').trim();
  if (signature(parse(result,options))!==original) throw Error('Compaction changed script semantics');
  return result;
}

module.exports = {compactScript};

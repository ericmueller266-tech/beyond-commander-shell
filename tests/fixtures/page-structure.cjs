'use strict';
const assert = require('node:assert/strict');

// Replay only a reviewed portal subtree from the format-1 navigation export.
// Rebase the root to -1, remove volatile site classes and keep text, icons,
// account IDs and event handlers in the synthetic fixture, outside the capture.
module.exports=function portalContents(capture,host) {
  const {nodes}=capture;
  assert(capture.format===1 && capture.host===host && capture.limited===false,'invalid page capture');
  assert(Array.isArray(nodes) && nodes.length>1 && nodes.length<=9000,'invalid capture size');
  const tags=new Set(['div','span','button','h2','header','svg','title','path','p','br']);
  const attrs={role:/^(dialog|row|button|textbox)$/,type:/^button$/,contenteditable:/^(true|false)$/};
  const kept=new Set(['copyable-area','copyable-text','selectable-text','line']);
  const stack=[];
  let html='';
  for(const [i,node] of nodes.entries()){
    const {tag,parent,classes=[]}=node;
    assert(tags.has(tag),'unexpected element');
    assert(Object.keys(node).every(k=>['tag','parent','classes','ariaHidden','hidden'].includes(k)||Object.hasOwn(attrs,k)),'unexpected attribute');
    assert(Array.isArray(classes)&&classes.every(c=>kept.has(c)),'unexpected class');
    if(!i){
      assert(parent===-1 && tag==='div' && node.role==='dialog' && !node.hidden && !node.ariaHidden,'missing visible dialog');
      stack.push(i);
      continue;
    }
    while(stack.length>1 && stack.at(-1)!==parent)html+='</'+nodes[stack.pop()].tag+'>';
    assert(stack.at(-1)===parent && stack.length<=65,'invalid nesting');
    html+='<'+tag;
    for(const [key,allowed] of Object.entries(attrs))if(Object.hasOwn(node,key)){
      assert(typeof node[key]==='string' && allowed.test(node[key]),'unexpected value');
      html+=' '+key+'="'+node[key]+'"';
    }
    if(classes.length)html+=' class="'+classes.join(' ')+'"';
    if(node.ariaHidden)html+=' aria-hidden="true"';
    if(node.hidden)html+=' hidden';
    html+='>';
    if(tag!=='br')stack.push(i);
  }
  while(stack.length>1)html+='</'+nodes[stack.pop()].tag+'>';
  return html;
};

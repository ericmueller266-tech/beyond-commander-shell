// Captioned and captionless submissions must observe the same media identity.
// A file input can acquire different contents without a DOM mutation or a
// filename change. Keep the File objects, never the mutable FileList.
const mediaInputs='input[type=file],[data-attachment-id],[data-media-id],[data-gif-id],[data-sticker-id]';
// Thumbnail buttons may carry only the selection state. Include the active
// control and its media, without treating every toolbar icon as an attachment.
const mediaChoice=':is([aria-selected],[aria-current]):has(img,video,audio,source,canvas)';
const mediaIdentitySelector='img,video,audio,source,canvas,'+mediaInputs+','+mediaChoice;
const identifiesMedia=n=>n.matches(mediaInputs) || !!n.closest(mediaChoice);
function bindMediaIdentity(nodes){
  // A gallery can keep all thumbnails mounted and move just its selection.
  const attributes=['data-attachment-id','data-media-id','data-gif-id','data-sticker-id','src','srcset','poster','aria-selected','aria-current'];
  const snapshot=nodes.map(n=>({
    n,values:attributes.map(k=>n.getAttribute(k)),source:n.currentSrc,stream:n.srcObject,files:Array.from(n.files||[])
  }));
  return current=>current.length===snapshot.length && snapshot.every(({n,values,source,stream,files},i)=>
    current[i]===n && attributes.every((k,j)=>n.getAttribute(k)===values[j]) &&
    (!source || n.currentSrc===source) && n.srcObject===stream &&
    (n.files?.length||0)===files.length && files.every((f,j)=>n.files[j]===f));
}

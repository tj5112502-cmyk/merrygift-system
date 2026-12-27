// 业务小窗和视频封面共用。缩放和重编码只在本地浏览器执行。
export const shrinkJS=String.raw`async function shrink(src){
  if(!src||!['image/png','image/jpeg','image/webp'].includes(src.type)||src.size>12*1024*1024)throw new Error();
  let bitmap,url;
  try{
    if(typeof createImageBitmap==='function')bitmap=await createImageBitmap(src);
    else {
      url=URL.createObjectURL(src);bitmap=new Image();
      await new Promise((resolve,reject)=>{bitmap.onload=resolve;bitmap.onerror=reject;bitmap.src=url;});
    }
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>48000000)throw new Error();
    const zoom=Math.min(1,2048/Math.max(bitmap.width,bitmap.height));
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(bitmap.width*zoom));c.height=Math.max(1,Math.round(bitmap.height*zoom));
    const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(bitmap,0,0,c.width,c.height);
    for(const quality of [.86,.71,.55]){
      const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',quality));
      if(blob&&blob.size<=3145728)return blob;
    }
    throw new Error();
  }finally{bitmap?.close?.();if(url)URL.revokeObjectURL(url);}
}
`;

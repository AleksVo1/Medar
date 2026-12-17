'use strict';
const {randomUUID}=require('node:crypto');

const bucket='medar-blog-covers';
const maxSize=1024*1024;
const maxEncoded=4*Math.ceil(maxSize/3);
const uuid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const pattern=new RegExp('^/api/medar-blog\\?cover=('+uuid+')\\.('+uuid+')\\.jpg$');
const coverURL=id=>'/api/medar-blog?cover='+id+'.'+randomUUID()+'.jpg';
function coverInfo(url) {
  const match=typeof url==='string' && pattern.exec(url);
  return match?{id:match[1],path:bucket+'/'+match[1]+'/'+match[2]+'.jpg'}:null;
}

// The picker decodes the chosen file and draws it on a fresh canvas. Only the
// resulting bounded JPEG goes over the wire. Inspect its marker stream again
// server-side, stripping APP/COM (including EXIF) and rejecting trailing bytes.
function jpeg(bytes) {
  if(bytes.length>maxSize||bytes.length<4||bytes.readUInt16BE(0)!==0xffd8) return null;
  const chunks=[bytes.subarray(0,2)];
  let pos=2, segments=0, frame=false, quant=false, huffman=false, scan=false;
  while(pos+1<bytes.length) {
    if(++segments>512)return null;
    const start=pos;
    if(bytes[pos++]!==0xff) return null;
    while(bytes[pos]===0xff) pos++;
    const marker=bytes[pos++];
    if(marker===0xd9) return scan&&pos===bytes.length?Buffer.concat([...chunks,bytes.subarray(start)]):null;
    if(pos+2>bytes.length) return null;
    const length=bytes.readUInt16BE(pos);
    const end=pos+length;
    if(length<2||end>bytes.length) return null;
    if((marker>=0xe0&&marker<=0xef)||marker===0xfe){pos=end;continue;}
    if([0xc0,0xc1,0xc2].includes(marker)) {
      if(frame||length<11||bytes[pos+2]!==8||![1,3].includes(bytes[pos+7])||length!==8+3*bytes[pos+7])return null;
      const height=bytes.readUInt16BE(pos+3), width=bytes.readUInt16BE(pos+5);
      if(!height||!width||height>1600||width>1600)return null;
      frame=true;
    } else if(marker===0xdb&&length>=67) quant=true;
    else if(marker===0xc4&&length>=19) huffman=true;
    else if(marker===0xda) {
      if(!frame||!quant||!huffman||length<8||length!==6+2*bytes[pos+2])return null;
      scan=true;
    } else if(marker!==0xdd||length!==4) return null;
    pos=end;
    if(marker===0xda) {
      while(pos<bytes.length) {
        if(bytes[pos]!==0xff){pos++; continue;}
        const next=bytes[pos+1];
        if(next===0||(next>=0xd0&&next<=0xd7)){pos+=2;continue;}
        break;
      }
      if(pos===end)return null;
    }
    chunks.push(bytes.subarray(start,pos));
  }
  return null;
}
function decodeCover(value) {
  if(typeof value!=='string'||!value.length||value.length>maxEncoded||value.length%4!==0)return null;
  const bytes=Buffer.from(value,'base64');
  return bytes.toString('base64')===value?jpeg(bytes):null;
}

function coverStore(origin,key,request) {
  async function call(path,method='GET',body,headers={}) {
    if(!origin||!key)throw Error('unconfigured');
    return request(origin+'/storage/v1/'+path,{method,redirect:'error',signal:AbortSignal.timeout(6500),
      headers:{apikey:key,...headers},body});
  }
  async function ensurePrivate() {
    let res=await call('bucket/'+bucket);
    if(!res.ok){
      const problem=await res.json().catch(()=>({}));
      const missing=problem?.code==='NoSuchBucket'||String(problem?.statusCode)==='404'||problem?.message==='Bucket not found';
      if(res.status!==404&&!(res.status===400&&missing))throw Error('bucket lookup');
      const created=await call('bucket','POST',JSON.stringify({id:bucket,name:bucket,public:false,
        file_size_limit:maxSize,allowed_mime_types:['image/jpeg']}),{'Content-Type':'application/json'});
      // A concurrent first upload may have created it. Never change a bucket's access.
      if(!created.ok&&![400,409].includes(created.status))throw Error('bucket create');
      res=await call('bucket/'+bucket);
    }
    const info=res.ok&&await res.json();
    if(info?.id!==bucket||info.public!==false)throw Error('private bucket required');
  }
  async function put(url,bytes) {
    await ensurePrivate();
    const response=await call('object/'+coverInfo(url).path,'POST',bytes,{'Content-Type':'image/jpeg','x-upsert':'false'});
    if(!response.ok)throw Error('cover upload');
  }
  async function get(url) {
    const response=await call('object/authenticated/'+coverInfo(url).path);
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='image/jpeg'||
        Number(response.headers.get('content-length'))>maxSize)throw Error('cover unavailable');
    const chunks=[];
    let size=0;
    for await(const chunk of response.body) {
      size+=chunk.length;
      if(size>maxSize)throw Error('cover size');
      chunks.push(chunk);
    }
    const image=jpeg(Buffer.concat(chunks));
    if(!image)throw Error('invalid cover');
    return image;
  }
  async function discard(id,url) {
    const info=coverInfo(url);
    if(info?.id!==id)return;
    // Only a fresh, rejected upload or a superseded image for this article.
    // Failed cleanup must never turn a committed revision into an apparent error.
    try {
      const response=await call('object/'+info.path,'DELETE');
      if(!response.ok)throw Error('storage');
    } catch {console.warn('Medar blog cover cleanup deferred',info.path);}
  }
  return {put,get,discard};
}
module.exports={maxEncoded,decodeCover,coverInfo,coverURL,coverStore};

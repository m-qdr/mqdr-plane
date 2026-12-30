// Generate the local-only catalog and copy known local build artifacts into a local-only directory.
// No release, hardware access, or build is performed by this helper.
import {readdir,readFile,writeFile,mkdir,lstat,copyFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve,join} from 'node:path'
const root=resolve(import.meta.dirname,'..')
const stage=join(root,'configurator','firmware')
const dev=join(root,'configurator','local-firmware')
const versionPattern=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const paths=async path=>{try{return await readdir(path,{withFileTypes:true})}catch(e){if(e.code==='ENOENT')return [];throw e}}
async function inspect(path,kind,version) {
 const stat=await lstat(path)
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<80||stat.size>0x100000)throw Error('invalid staged image '+path)
 const data=await readFile(path)
 const suffix=kind==='main'?'-bench':'-service-bench'
 const descriptor=data.subarray(48,80).toString('utf8').split('\0')[0]
 if(!descriptor.endsWith(suffix)||data[0]!==0xe9||data[12]!==13||data[13]!==0)throw Error('unrecognized image '+path)
 const actual=descriptor.slice(0,-suffix.length)
 if(!versionPattern.test(actual)||(version&&actual!==version))throw Error('version mismatch '+path)
 return {version:actual,kind,size:data.length,sha256:sha(data)}
}
const images=[]
for(const dir of await paths(stage)) {
 if(!dir.isDirectory()||!versionPattern.test(dir.name))continue
 for(const kind of ['main','service']) {
  const file=join(stage,dir.name,kind+'.bin')
  try{images.push(await inspect(file,kind,dir.name))}catch(e){if(e.code!=='ENOENT')throw e}
 }
}
await writeFile(join(stage,'local-catalog.json'),JSON.stringify({schema:1,images},null,2)+'\n')
const builds=[]
const used=new Set(images.map(x=>x.kind+':'+x.sha256))
await mkdir(dev,{recursive:true})
const candidates=[]
for(const d of await paths(root)){
 if(!d.isDirectory()||!/^build-[A-Za-z0-9._-]+$/.test(d.name))continue
 for(const [suffix,kind] of [['unified','main'],['service','service']]){
  if(d.name==='build-c6-'+suffix)candidates.push([join(root,d.name,'mqdr_crsf.bin'),kind])
  candidates.push([join(root,d.name,'esp32c6-'+suffix,'mqdr_crsf.bin'),kind])
  if(d.name==='build-release')candidates.push([join(root,d.name,'verified-c6','esp32c6-'+suffix,'mqdr_crsf.bin'),kind])
 }
}
for(const [file,kind] of candidates){
 try{
   const item=await inspect(file,kind)
   const key=kind+':'+item.sha256
   if(used.has(key))continue
   used.add(key)
   const filename=item.sha256+'.bin'
   await copyFile(file,join(dev,filename))
   builds.push({...item,build:item.sha256})
 }catch(e){if(e.code!=='ENOENT')console.warn('Skipped:',e.message)}
}
await writeFile(join(dev,'catalog.json'),JSON.stringify({schema:1,images:builds},null,2)+'\n')
console.log('Local catalog:',images.length,'staged;',builds.length,'additional local builds')

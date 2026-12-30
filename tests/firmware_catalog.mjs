import test from 'node:test'
import assert from 'node:assert/strict'
import '../configurator/firmware_catalog.js'
const C=globalThis.FirmwareCatalog
const hash='a'.repeat(64)
const asset=(version,kind='main')=>({name:'MQDR_Plane-v'+version+'-esp32c6-'+kind+'.bin',state:'uploaded',size:200,digest:'sha256:'+hash})
const row=(tag,assets,prerelease=true)=>({tag_name:tag,draft:false,prerelease,assets})
const released=[row('firmware-v1.2.0',[asset('1.2.0'),asset('1.2.0','service')]),row('configurator-v9.0.0',[asset('9.0.0')]),row('v1.0.0',[asset('1.0.0')])]
const locals={schema:1,images:[{version:'1.2.0',kind:'main',size:200,sha256:hash},{version:'1.3.0',kind:'service',size:300,sha256:hash}]}
const response=data=>({ok:true,json:async()=>data})
test('only independent firmware releases with exact asset digests',()=>{
 const entries=C.publicEntries(released)
 assert.equal(entries.length,2)
 assert.equal(entries[0].url,'https://raw.githubusercontent.com/m-qdr/mqdr-plane/firmware-v1.2.0/configurator/firmware/1.2.0/main.bin')
 assert.equal(entries[0].id,'github:1.2.0')
 assert.equal(entries[0].hash,hash)
 assert.equal(C.publicEntries([row('firmware-v1.0.0',[{...asset('1.0.0'),digest:null}])]).length,0)
 assert.equal(C.publicEntries([row('firmware-v1.0.0',[asset('1.0.0'),asset('1.0.0')])]).length,0)
 assert.equal(C.publicEntries([{...released[0],draft:true}]).length,0)
})
test('public site never requests local builds; localhost merges distinct sources',async()=>{
 const calls=[]
 const fetcher=async url=>{calls.push(url);return response(url.startsWith('https:')?released:url.includes('local-firmware')?{schema:1,images:[]}:locals)}
 const publicSite=await C.load('m-qdr.github.io',fetcher)
 assert.equal(publicSite.images.length,2)
 assert.equal(calls.length,1)
 const local=await C.load('127.0.0.1',fetcher)
 assert.equal(local.images.length,4)
 assert.deepEqual(local.images.map(x=>x.version),['1.3.0','1.2.0','1.2.0','1.2.0'])
 assert.ok(local.images.some(x=>x.id==='1.2.0'&&x.source==='local'))
 assert.ok(local.images.some(x=>x.id==='github:1.2.0'&&x.source==='github'))
})
test('GitHub offline local builds remain; public site fails closed',async()=>{
 const fetcher=async url=>{if(url.startsWith('https:'))throw Error('offline');return response(url.includes('local-firmware')?{schema:1,images:[]}:locals)}
 const publicSite=await C.load('m-qdr.github.io',fetcher)
 assert.equal(publicSite.images.length,0);assert.equal(publicSite.githubOK,false)
 const local=await C.load('localhost',fetcher)
 assert.equal(local.images.length,2);assert.equal(local.githubOK,false)
})
test('invalid local metadata rejected and duplicate keys excluded',()=>{
 assert.equal(C.localEntries({schema:2,images:locals.images}).length,0)
 assert.equal(C.localEntries({schema:1,images:[{...locals.images[0],version:'../x'}]}).length,0)
 assert.equal(C.merge(C.localEntries(locals),C.localEntries(locals)).length,0)
})

test('additional local build ID is separate from semver and never used publicly',async()=>{
 const manifest={schema:1,images:[{version:'1.2.0',kind:'service',size:200,sha256:hash,build:hash}]}
 assert.equal(C.devEntries(manifest)[0].url,'./local-firmware/'+hash+'.bin')
 assert.equal(C.devEntries(manifest)[0].id,'local:'+hash)
 assert.equal(C.devEntries({schema:1,images:[{...manifest.images[0],build:'../bad'}]}).length,0)
 const r=await C.load('localhost',async url=>response(url.startsWith('https:')?released:url.includes('local-firmware')?manifest:locals))
 assert.equal(r.images.length,5)
})

test('partial pagination keeps already validated entries',async()=>{
 const rows=Array.from({length:100},(_,i)=>row('firmware-v1.0.'+i,[asset('1.0.'+i)]))
 const result=await C.load('m-qdr.github.io',async url=>{
  if(url.endsWith('page=1'))return {ok:true,json:async()=>rows,headers:{get:()=>'<https://api.github.com/>; rel="next"'}}
  throw Error('rate limit')
 })
 assert.equal(result.images.length,100)
 assert.equal(result.githubOK,true);assert.equal(result.githubComplete,false)
})
